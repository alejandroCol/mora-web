import { FieldValue } from "firebase-admin/firestore";
import { ridesWithParent } from "@/commerce/addonSale";
import { UNATTACHED_GUIDE_MARK } from "@/commerce/addressChange";
import { courtesyKind } from "@/commerce/courtesy";
import {
  canRetryExtraGuide,
  canShowToCustomer,
  extraGuideBlocker,
  extraGuideDestination,
  extraGuideKind,
  extraGuideRef,
} from "@/commerce/extraGuide";
import { isAccessoryLine } from "@/commerce/lines";
import { COLLECTIONS } from "@/commerce/paths";
import { orderNeedsSize } from "@/commerce/sizing";
import { declaredGoodsCop, packageItems } from "@/commerce/splitPackage";
import type {
  ExtraGuide,
  ExtraGuideDestination,
  MoraOrder,
  ShipmentKind,
  ShippingQuoteOption,
} from "@/commerce/types";
import { codigoDaneEnviaCiudad } from "@/lib/colombiaGeo";
import { adminDb } from "@/lib/firebaseAdmin";
import {
  createDropiOrder,
  dropiCarrierLabel,
  dropiConfigured,
  dropiRingProductId,
  dropiSizerProductId,
  dropiStatusLabel,
  generateDropiGuide,
  getDropiOrder,
  getDropiProduct,
  quoteDropi,
  resolveDropiCity,
} from "./dropiClient";
import {
  createHekaGuide,
  hekaGuideConfigured,
  hekaIsSandbox,
  hekaPreferredWarehouseId,
  hekaStatusLabel,
  listHekaWarehouses,
  processHekaGuide,
  quoteHeka,
  refreshHekaGuide,
} from "./hekaClient";
import { packageOf } from "./hekaDispatch";
import { getOrder, serializeOrder } from "./orders";
import { loadCommerceSettings } from "./quoteShipping";

/**
 * Guías extra a otra dirección. No cambian el pedido (estado, destino, tramos, inventario) ni le
 * escriben al cliente: por eso no pasan por el despacho normal. El flete lo paga Mora. Crear,
 * reintentar y descartar se llaman con la reserva de guía puesta (`withGuideLock`).
 */

/** type_payment de Heka: flete pagado por Mora. */
const HEKA_PAYMENT_PREPAID = 3;
/** Estados de Heka en los que la guía ya pasó a transporte. */
const HEKA_PROCESSED = ["progress", "finished", "in_office"];

type Actor = { uid: string; name?: string };

function fail(message: string, status = 409): never {
  throw Object.assign(new Error(message), { status });
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "error";
}

function orderRef(id: string) {
  return adminDb().collection(COLLECTIONS.orders).doc(id);
}

async function loadOrder(orderId: string) {
  const order = await getOrder(orderId);
  if (!order) fail("Pedido no encontrado.", 404);
  return order;
}

function guideOf(order: MoraOrder, guideId: string) {
  const guide = order.extraGuides?.find((row) => row.id === guideId);
  if (!guide) fail("No encontramos esa guía extra.", 404);
  return guide;
}

function assertNotCancelled(order: MoraOrder) {
  if (order.status === "cancelled") fail("Ese pedido está cancelado.");
}

/** Qué se envía y lo que va en la caja, o el porqué no se puede crear. */
function piecesOf(order: MoraOrder) {
  const items = packageItems(order);
  const blocker = extraGuideBlocker(order, {
    pieces: items.filter((item) => !isAccessoryLine(item)).length,
    rides: ridesWithParent(order),
  });
  if (blocker) fail(blocker);
  const kind = extraGuideKind(orderNeedsSize(items));
  return { kind, items: kind === "sizer" ? [] : items };
}

/** Las guías anotadas antes de guardar el tipo eran de anillos. */
function kindOf(guide: ExtraGuide): ShipmentKind {
  return guide.kind ?? "rings";
}

function destinationOf(raw: unknown) {
  const destination = extraGuideDestination(raw);
  const dane = codigoDaneEnviaCiudad(destination.departamento, destination.ciudad);
  if (!dane) fail("No encontramos el código de la ciudad de destino.", 400);
  return { destination, dane };
}

/** El anillo de una garantía siempre va por Heka; su medidor, como en una venta. */
function providerFor(order: MoraOrder, kind: ShipmentKind): ExtraGuide["provider"] {
  const warrantyRing = kind === "rings" && courtesyKind(order) === "warranty";
  return dropiConfigured() && !warrantyRing ? "dropi" : "heka";
}

function ringCount(items: MoraOrder["items"]) {
  const rings = items
    .filter((item) => !isAccessoryLine(item))
    .reduce((sum, item) => sum + Math.max(1, Math.round(item.qty)), 0);
  return Math.max(1, rings);
}

function declaredFor(order: MoraOrder, kind: ShipmentKind) {
  if (kind === "sizer") return 25000;
  return Math.max(25000, Math.round(declaredGoodsCop(order)));
}

function detailOf(items: MoraOrder["items"]) {
  return items.map((item) => `${item.finishTitle}${item.size ? ` talla ${item.size}` : ""}`).join(", ");
}

async function dropiOptions(order: MoraOrder, kind: ShipmentKind, dane: string) {
  const options = await quoteDropi({
    destinationDane: dane,
    declaredValue: declaredFor(order, kind),
    withCollection: false,
  });
  if (!options.length) fail("Dropi no tiene cobertura para esa ciudad.");
  return { options, suggested: options[0] };
}

async function hekaOptions(order: MoraOrder, kind: ShipmentKind, destination: ExtraGuideDestination) {
  if (!(await hekaGuideConfigured())) fail("Faltan las credenciales de Heka para este entorno.");
  const settings = await loadCommerceSettings();
  const warehouses = await listHekaWarehouses();
  const preferred = await hekaPreferredWarehouseId();
  const warehouse = warehouses.find((row) => row.id === preferred) ?? warehouses[0];
  if (!warehouse) fail("En Heka no hay una bodega activa.");
  const originDane =
    warehouse.dane || codigoDaneEnviaCiudad(settings.origin.departamento, settings.origin.ciudad);
  if (!originDane) fail("La bodega de Heka no tiene ciudad de origen.");
  // El medidor es una sola pieza, sean cuantos sean los anillos.
  const boxed =
    kind === "sizer" ? { ...order, meta: undefined, items: [{ ...order.items[0], qty: 1 }] } : order;
  const pack = packageOf(boxed, settings);
  const declared = declaredFor(order, kind);
  const options = await quoteHeka({
    originDepartamento: warehouse.departamento || settings.origin.departamento,
    originCiudad: warehouse.city || settings.origin.ciudad,
    cityOriginDane: originDane,
    departamento: destination.departamento,
    ciudad: destination.ciudad,
    declaredValue: declared,
    ...pack,
  });
  if (!options.length) fail("Heka no tiene cobertura para esa ciudad.");
  const favorite = (settings.favoriteCarrier || "").toLowerCase();
  const suggested =
    options.find((option) => option.carrier === favorite) ??
    options.slice().sort((a, b) => a.totalPriceCop - b.totalPriceCop)[0];
  return { options, suggested, warehouse, originDane, pack, declared };
}

function pickOption(options: ShippingQuoteOption[], suggested: ShippingQuoteOption, raw: unknown) {
  const picked = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  const chosen = picked ? options.find((option) => option.carrier === picked) : suggested;
  if (!chosen) fail("Esa transportadora no cubre este envío. Elige otra.");
  return chosen;
}

export async function quoteExtraGuide(orderId: string, rawDestination: unknown) {
  const order = await loadOrder(orderId);
  const { kind } = piecesOf(order);
  const { destination, dane } = destinationOf(rawDestination);
  if (providerFor(order, kind) === "dropi") {
    const { options, suggested } = await dropiOptions(order, kind, dane);
    return { kind, provider: "dropi" as const, options, suggested: suggested.carrier, sandbox: false };
  }
  const { options, suggested } = await hekaOptions(order, kind, destination);
  return {
    kind,
    provider: "heka" as const,
    options,
    suggested: suggested.carrier,
    sandbox: await hekaIsSandbox(),
  };
}

/** Cambia en transacción solo la guía `guideId`, releyendo el pedido. */
async function patchGuide(
  orderId: string,
  guideId: string,
  by: string,
  change: (guide: ExtraGuide, order: MoraOrder) => Partial<ExtraGuide>,
  note?: string,
) {
  const db = adminDb();
  const ref = orderRef(orderId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) fail("Pedido no encontrado.", 404);
    const order = serializeOrder(snap.id, snap.data()!);
    const current = guideOf(order, guideId);
    const next: ExtraGuide = { ...current, ...change(current, order) };
    if (next.state === "ready" || next.state === "pending") delete next.error;
    for (const [key, value] of Object.entries(next)) {
      if (value === undefined) delete next[key as keyof ExtraGuide];
    }
    const now = Date.now();
    tx.update(ref, {
      extraGuides: order.extraGuides!.map((row) => (row.id === guideId ? next : row)),
      updatedAt: now,
      ...(next.state === "discarded" && order.customerGuideId === guideId
        ? { customerGuideId: FieldValue.delete() }
        : {}),
      ...(note
        ? { timeline: [...order.timeline, { status: order.status, at: now, by, note, extraGuide: true }] }
        : {}),
    });
    return next;
  });
}

/** Para lo que la transportadora ya creó: si no se puede guardar, queda el número en el historial. */
async function saveCreated(
  orderId: string,
  guideId: string,
  by: string,
  change: Partial<ExtraGuide>,
  note: string,
  orphan: { status: MoraOrder["status"]; ref: string },
) {
  try {
    return await patchGuide(orderId, guideId, by, () => change, note);
  } catch (error) {
    await orderRef(orderId)
      .update({
        updatedAt: Date.now(),
        timeline: FieldValue.arrayUnion({
          status: orphan.status,
          at: Date.now(),
          by,
          note: `${orphan.ref} ${UNATTACHED_GUIDE_MARK}: revísala antes de crear otra.`,
          extraGuide: true,
        }),
      })
      .catch((failure) => console.error("[guía extra sin adjuntar]", orderId, orphan.ref, failure));
    console.error("[guía extra sin adjuntar]", orderId, orphan.ref, error);
    fail(`${orphan.ref} ${UNATTACHED_GUIDE_MARK}. Revísala antes de crear otra.`);
  }
}

/** Anota la entrada `creating` con su consecutivo definitivo, antes de llamar a la transportadora. */
async function reserveGuide(
  orderId: string,
  actor: Actor,
  input: Pick<ExtraGuide, "destination" | "provider" | "carrier" | "carrierLabel"> & { kind: ShipmentKind },
) {
  const db = adminDb();
  const ref = orderRef(orderId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) fail("Pedido no encontrado.", 404);
    const order = serializeOrder(snap.id, snap.data()!);
    const { kind, items } = piecesOf(order);
    // Se cotizó y preparó para un tipo: si la talla cambió entretanto, hay que volver a cotizar.
    if (kind !== input.kind) fail("La venta cambió: vuelve a cotizar.");
    const n = (order.extraGuideSeq ?? 0) + 1;
    const now = Date.now();
    const guide: ExtraGuide = {
      id: `extra-${n}`,
      n,
      ref: `${order.orderNumber}-EXTRA-${n}`,
      createdAt: now,
      by: actor.uid,
      ...(actor.name ? { byName: actor.name } : {}),
      state: "creating",
      // Copia exacta de lo que va en la caja.
      items: JSON.parse(JSON.stringify(items)) as MoraOrder["items"],
      ...input,
    };
    tx.update(ref, {
      extraGuides: [...(order.extraGuides ?? []), guide],
      extraGuideSeq: n,
      updatedAt: now,
    });
    return { guide, order };
  });
}

/** Todo lo que Dropi pide antes de crear (solo consultas). */
async function dropiPrepare(kind: ShipmentKind, destination: ExtraGuideDestination, dane: string) {
  const [place, product] = await Promise.all([
    resolveDropiCity({ destinationDane: dane, departamento: destination.departamento, ciudad: destination.ciudad }),
    getDropiProduct(kind === "sizer" ? dropiSizerProductId() : dropiRingProductId()),
  ]);
  return { place, product };
}

function dropiBody(
  order: MoraOrder,
  guide: ExtraGuide,
  chosen: ShippingQuoteOption,
  { place, product }: Awaited<ReturnType<typeof dropiPrepare>>,
) {
  const { nombre, telefono, direccion, referencia } = guide.destination;
  const [name, ...rest] = nombre.split(" ");
  const kind = kindOf(guide);
  const isSizer = kind === "sizer";
  const pieces = isSizer ? 1 : ringCount(guide.items);
  // Dropi rechaza la orden si el total no cubre precio del producto + flete.
  const floor = product.salePrice * pieces + chosen.totalPriceCop + 1000;
  const unitPrice = Math.max(1, Math.ceil(Math.max(declaredFor(order, kind), floor) / pieces));
  return {
    calculate_costs_and_shiping: true,
    state: place.state,
    city: place.city,
    name,
    surname: rest.join(" ") || ".",
    dir: [direccion, referencia].filter(Boolean).join(" · "),
    phone: telefono,
    client_email: "",
    notes: [order.orderNumber, isSizer ? "Medidor de tallas" : detailOf(guide.items)].filter(Boolean).join(" · "),
    text_to_show_order_rotulo: `${isSizer ? "Medidor Mora" : "Anillo Mora"} · ${order.orderNumber}`,
    payment_method_id: 1,
    rate_type: "SIN RECAUDO",
    type: "FINAL_ORDER",
    status: "PENDIENTE",
    total_order: unitPrice * pieces,
    supplier_id: product.supplierId,
    shop_order_id: guide.ref,
    distributionCompany: { id: Number(chosen.service) },
    products: [{ id: product.id, price: unitPrice, quantity: pieces, variation_id: null }],
  };
}

async function markNotCreated(orderId: string, guideId: string, by: string, error: unknown, state: "failed" | "unverified") {
  await patchGuide(orderId, guideId, by, () => ({ state, error: messageOf(error).slice(0, 280) })).catch(
    (failure) => console.error("[guía extra] no se pudo marcar", orderId, guideId, failure),
  );
}

/** Crea la orden (ya cotizada) en Dropi y la deja guardada antes de generar la guía. */
async function createDropiExtraOrder(
  orderId: string,
  by: string,
  order: MoraOrder,
  guide: ExtraGuide,
  chosen: ShippingQuoteOption,
  prepared: Awaited<ReturnType<typeof dropiPrepare>>,
  onError: (error: unknown) => Promise<never>,
) {
  const created = await createDropiOrder(dropiBody(order, guide, chosen, prepared)).catch(onError);
  return saveCreated(
    orderId,
    guide.id,
    by,
    { state: "pending", providerOrderId: created.id, carrier: chosen.carrier, carrierLabel: chosen.carrierLabel },
    `Guía extra a ${guide.destination.ciudad}: orden ${created.id} creada en Dropi · ${chosen.carrierLabel}`,
    { status: order.status, ref: `La orden ${created.id} de Dropi` },
  );
}

async function finishDropi(orderId: string, by: string, guide: ExtraGuide, status: MoraOrder["status"]) {
  const dropiId = guide.providerOrderId!;
  let guided = await generateDropiGuide(dropiId).catch(async (error: unknown) => {
    // Si la orden ya estaba en GUIA_GENERADA, Dropi rechaza el cambio pero la guía existe.
    const current = await getDropiOrder(dropiId).catch(() => null);
    if (current?.guide) return current;
    fail(
      `La orden ${dropiId} ya quedó creada en Dropi, pero la guía no salió: ${messageOf(error)} Pulsa Reintentar; no se cobra otra vez.`,
    );
  });
  if (!guided.guide) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    guided = await getDropiOrder(dropiId);
  }
  if (!guided.guide) {
    fail(
      `La orden ${dropiId} ya quedó creada en Dropi y la guía se está generando. Pulsa Reintentar en un momento; no se cobra otra vez.`,
    );
  }
  const carrier = guided.carrier.toLowerCase();
  await saveCreated(
    orderId,
    guide.id,
    by,
    {
      state: "ready",
      number: guided.guide,
      status: guided.status,
      statusLabel: dropiStatusLabel(guided.status),
      ...(carrier ? { carrier, carrierLabel: dropiCarrierLabel(carrier) } : {}),
    },
    `Guía extra ${guided.guide} a ${guide.destination.ciudad} · ${carrier ? dropiCarrierLabel(carrier) : guide.carrierLabel} · Dropi`,
    { status, ref: `La guía ${guided.guide} de Dropi` },
  );
}

async function finishHeka(orderId: string, by: string, guide: ExtraGuide) {
  await processHekaGuide(guide.providerOrderId!).catch((error) => {
    fail(`La guía ${guide.number} ya quedó creada en Heka, pero no pasó a transporte: ${messageOf(error)} Pulsa Reintentar; no se crea otra.`);
  });
  await patchGuide(orderId, guide.id, by, () => ({
    state: "ready",
    status: "progress",
    statusLabel: hekaStatusLabel("progress"),
  }));
}

export async function createExtraGuide(
  orderId: string,
  actor: Actor,
  input: { destination?: unknown; carrier?: unknown; pickup?: unknown; kind?: unknown },
) {
  const order = await loadOrder(orderId);
  const { kind } = piecesOf(order);
  // `input.kind`: lo que se le mostró a quien cotizó.
  if (input.kind !== undefined && input.kind !== kind) fail("La venta cambió: vuelve a cotizar.");
  const { destination, dane } = destinationOf(input.destination);

  if (providerFor(order, kind) === "dropi") {
    const { options, suggested } = await dropiOptions(order, kind, dane);
    const chosen = pickOption(options, suggested, input.carrier);
    const prepared = await dropiPrepare(kind, destination, dane);
    const reserved = await reserveGuide(orderId, actor, {
      kind,
      destination,
      provider: "dropi",
      carrier: chosen.carrier,
      carrierLabel: chosen.carrierLabel,
    });
    const saved = await createDropiExtraOrder(
      orderId,
      actor.uid,
      reserved.order,
      reserved.guide,
      chosen,
      prepared,
      async (error) => {
        const rejected = (error as { rejected?: boolean }).rejected === true;
        await markNotCreated(orderId, reserved.guide.id, actor.uid, error, rejected ? "failed" : "unverified");
        fail(
          rejected
            ? `Dropi no creó la orden: ${messageOf(error)}`
            : `No sabemos si Dropi creó la orden ${reserved.guide.ref}: ${messageOf(error)} Revisa en Dropi y pulsa Reintentar o descártala.`,
        );
      },
    );
    await finishDropi(orderId, actor.uid, saved, reserved.order.status);
    return loadOrder(orderId);
  }

  const heka = await hekaOptions(order, kind, destination);
  const chosen = pickOption(heka.options, heka.suggested, input.carrier);
  const pickup = typeof input.pickup === "boolean" ? input.pickup : chosen.carrier === "tcc";
  const reserved = await reserveGuide(orderId, actor, {
    kind,
    destination,
    provider: "heka",
    carrier: chosen.carrier,
    carrierLabel: chosen.carrierLabel,
  });
  const created = await createHekaGuide({
    type: 1,
    city_origin: heka.originDane,
    city_destination: dane,
    type_payment: HEKA_PAYMENT_PREPAID,
    declared_value: heka.declared,
    weight: heka.pack.weightKg,
    height: heka.pack.heightCm,
    long: heka.pack.longCm,
    width: heka.pack.widthCm,
    withshipping_cost: false,
    collection_value: 0,
    distributor_id: chosen.carrier,
    quantity: 1,
    note: `${order.orderNumber} extra ${reserved.guide.n}`,
    product: kind === "sizer" ? "Medidor de tallas" : "Anillo Mora",
    extra_info_product: kind === "sizer" ? "Medidor Mora" : detailOf(reserved.guide.items) || "Anillo",
    warehouse: heka.warehouse.id,
    version: "1",
    in_order_form: false,
    collection_request: pickup,
    client: {
      name: destination.nombre,
      address: destination.direccion,
      phone: Number(destination.telefono),
      neighborhood: "Centro",
      locality: "",
      ...(destination.referencia ? { note_destination: destination.referencia } : {}),
    },
  }).catch(async (error: unknown) => {
    const rejected = (error as { rejected?: boolean }).rejected === true;
    await markNotCreated(orderId, reserved.guide.id, actor.uid, error, rejected ? "failed" : "unverified");
    fail(
      rejected
        ? `Heka no creó la guía: ${messageOf(error)}`
        : `No sabemos si Heka creó la guía: ${messageOf(error)} Revísalo en Heka (${order.orderNumber} extra ${reserved.guide.n}), anúlala si existe y descártala aquí.`,
    );
  });

  const status = created.status || "generated";
  const processed = !created.id || HEKA_PROCESSED.includes(status);
  const saved = await saveCreated(
    orderId,
    reserved.guide.id,
    actor.uid,
    {
      state: processed ? "ready" : "pending",
      ...(created.id ? { providerOrderId: created.id } : {}),
      number: created.number,
      status,
      statusLabel: hekaStatusLabel(status),
    },
    `Guía extra ${created.number} a ${destination.ciudad} · ${chosen.carrierLabel} · Heka${pickup ? " · con recogida" : ""}`,
    { status: order.status, ref: `La guía ${created.number} de Heka` },
  );
  if (!processed) await finishHeka(orderId, actor.uid, saved);
  return loadOrder(orderId);
}

/** Termina una guía extra a medias sin cobrar dos veces. */
export async function retryExtraGuide(orderId: string, guideId: string, actor: Actor) {
  const order = await loadOrder(orderId);
  assertNotCancelled(order);
  let guide = guideOf(order, guideId);
  if (!canRetryExtraGuide(guide)) {
    fail("Esa guía no se puede reintentar. Revisa en la transportadora y descártala.");
  }

  if (guide.provider === "heka") {
    await finishHeka(orderId, actor.uid, guide);
    return loadOrder(orderId);
  }

  if (!guide.providerOrderId) {
    const { dane } = destinationOf(guide.destination);
    const { options, suggested } = await dropiOptions(order, kindOf(guide), dane);
    const chosen = pickOption(options, suggested, guide.carrier);
    const prepared = await dropiPrepare(kindOf(guide), guide.destination, dane);
    // Misma referencia: si la orden ya existe, Dropi no crea otra. Cualquier error deja la duda.
    guide = await createDropiExtraOrder(orderId, actor.uid, order, guide, chosen, prepared, async (error) => {
      await markNotCreated(orderId, guideId, actor.uid, error, "unverified");
      fail(
        `Dropi no creó la orden ${guide.ref}: ${messageOf(error)} Si ya existe en Dropi, anúlala y descarta esta guía.`,
      );
    });
  }
  await finishDropi(orderId, actor.uid, guide, order.status);
  return loadOrder(orderId);
}

export async function refreshExtraGuide(orderId: string, guideId: string, actor: Actor) {
  const order = await loadOrder(orderId);
  const guide = guideOf(order, guideId);
  let change: Partial<ExtraGuide>;
  if (guide.provider === "dropi") {
    if (!guide.providerOrderId) fail("Esa guía no tiene orden en Dropi.");
    const current = await getDropiOrder(guide.providerOrderId);
    const status = current.status || guide.status || "";
    change = {
      status,
      statusLabel: dropiStatusLabel(status),
      ...(current.guide ? { number: current.guide } : {}),
    };
  } else {
    if (!guide.number) fail("Esa guía todavía no tiene número.");
    const current = await refreshHekaGuide(guide.number);
    const status = current.status || guide.status || "";
    change = { status, statusLabel: hekaStatusLabel(status), number: current.number || guide.number };
  }
  await patchGuide(orderId, guideId, actor.uid, (live) => {
    const done = guide.provider === "dropi" ? Boolean(change.number) : HEKA_PROCESSED.includes(change.status ?? "");
    return { ...change, ...(live.state === "pending" && done ? { state: "ready" as const } : {}) };
  });
  return loadOrder(orderId);
}

/** Saca la guía de la venta. En la transportadora se anula a mano. */
export async function discardExtraGuide(orderId: string, guideId: string, actor: Actor) {
  const order = await loadOrder(orderId);
  const guide = guideOf(order, guideId);
  if (guide.state === "discarded") return order;
  const provider = guide.provider === "dropi" ? "Dropi" : "Heka";
  await patchGuide(
    orderId,
    guideId,
    actor.uid,
    () => ({ state: "discarded", discardedAt: Date.now(), discardedBy: actor.uid }),
    guide.state === "failed"
      ? `Guía extra rechazada ${guide.ref} descartada`
      : `Guía extra ${extraGuideRef(guide)} descartada: anúlala en ${provider}`,
  );
  return loadOrder(orderId);
}

/** Qué guía ve la clienta en su pedido; `null` vuelve a la original. */
export async function showExtraGuideToCustomer(orderId: string, guideId: string | null, actor: Actor) {
  const db = adminDb();
  const ref = orderRef(orderId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) fail("Pedido no encontrado.", 404);
    const order = serializeOrder(snap.id, snap.data()!);
    let note = "La clienta vuelve a ver la guía original";
    if (guideId !== null) {
      assertNotCancelled(order);
      const guide = guideOf(order, guideId);
      if (!canShowToCustomer(guide)) fail("Esa guía todavía no tiene número o está descartada.");
      note = `La clienta ve la guía extra ${guide.number}`;
    }
    const now = Date.now();
    tx.update(ref, {
      customerGuideId: guideId ?? FieldValue.delete(),
      updatedAt: now,
      timeline: [...order.timeline, { status: order.status, at: now, by: actor.uid, note, extraGuide: true }],
    });
  });
  return loadOrder(orderId);
}
