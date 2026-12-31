import { addonDeclaredCop } from "@/commerce/addonSale";
import { flagUncertain } from "@/commerce/guideFallback";
import { isAccessoryLine } from "@/commerce/lines";
import { trackedKind } from "@/commerce/shipments";
import { orderHasSizer } from "@/commerce/sizing";
import { declaredGoodsCop, packageItems, projectPackage } from "@/commerce/splitPackage";
import type { MoraOrder } from "@/commerce/types";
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
  dropiWarrantyProductId,
  DROPI_COLLECTION_MARGIN,
  quoteDropi,
  resolveDropiCity,
} from "./dropiClient";
import { guideTarget } from "./hekaDispatch";
import {
  attachCreatedGuide,
  attachShippingGuide,
  getOrder,
  notifyGuideReadySoon,
  packageExtras,
  transitionOrder,
} from "./orders";

/** Con token, el medidor y los anillos salen por Dropi; cada tramo con su producto. */
export function orderGuideGoesByDropi(order: MoraOrder) {
  if (!dropiConfigured()) return false;
  try {
    guideTarget(order);
    return true;
  } catch {
    return false;
  }
}

export function orderTrackedByDropi(order: MoraOrder) {
  return order.shipments?.[trackedKind(order)]?.guideProvider === "dropi";
}

function requireDropi() {
  if (!dropiConfigured()) throw new Error("Falta el token de Dropi.");
}

function ringPieces(order: MoraOrder) {
  const rings = packageItems(order)
    .filter((item) => !isAccessoryLine(item))
    .reduce((sum, item) => sum + Math.max(1, Math.round(item.qty)), 0);
  return Math.max(1, rings);
}

/**
 * Dropi no acepta dos órdenes con la misma referencia de tienda. Los medidores viejos
 * salieron con el número de pedido a secas, así que los anillos de esos pedidos llevan sufijo.
 * Un medidor o unos anillos nuevos tras descartar otra guía van numerados.
 */
function shopOrderId(order: MoraOrder, kind: "sizer" | "rings") {
  const voided = order.meta?.sizerGuidesVoided ?? 0;
  if (kind === "sizer") return `${order.orderNumber}-MEDIDOR${voided ? `-${voided + 1}` : ""}`;
  const hadSizer = orderHasSizer(order.items) || order.shipments?.sizer?.dropiOrderId || voided;
  const base = hadSizer ? `${order.orderNumber}-ANILLOS` : order.orderNumber;
  const again = order.meta?.ringsGuidesVoided ?? 0;
  return again ? `${base}-${again + 1}` : base;
}

async function declaredValue(order: MoraOrder, kind: "sizer" | "rings") {
  if (kind === "sizer") return 25000;
  // Las piezas añadidas que van en la caja de los anillos también se declaran.
  const extrasCop = addonDeclaredCop(await packageExtras(order));
  return Math.max(25000, Math.round(declaredGoodsCop(order) + extrasCop));
}

/** Lo que el super admin ve antes de crear la guía: transportadoras y flete de Dropi. */
export async function quoteOrderWithDropi(
  orderId: string,
  opts: { freight?: "mora" | "customer"; units?: unknown } = {},
) {
  requireDropi();
  const current = await getOrder(orderId);
  if (!current) throw new Error("Pedido no encontrado.");
  const order = opts.units === undefined ? current : projectPackage(current, opts.units);
  const { kind, destinationDane } = guideTarget(order);
  const options = await quoteDropi({
    destinationDane,
    declaredValue: await declaredValue(order, kind),
    withCollection: opts.freight === "customer",
  });
  if (!options.length) {
    throw Object.assign(new Error("Dropi no tiene cobertura para esa ciudad."), { noPrice: true });
  }
  const wanted = (order.shipping.carrier || "").toLowerCase();
  const suggested = options.find((option) => option.carrier === wanted) ?? options[0];
  // Envío por cobrar: sobre el flete, el cliente paga el producto de Dropi y un margen mínimo.
  let collectExtraCop = 0;
  if (opts.freight === "customer" && kind === "rings") {
    const product = await getDropiProduct(dropiWarrantyProductId());
    collectExtraCop = Math.round(product.salePrice * ringPieces(order)) + DROPI_COLLECTION_MARGIN;
  }
  return {
    kind,
    options,
    suggested: suggested.carrier,
    origin: "",
    sandbox: false,
    provider: "dropi" as const,
    collectExtraCop,
  };
}

export async function dispatchOrderWithDropi(
  orderId: string,
  by: string,
  choice: { carrier?: string; freight?: "mora" | "customer"; onProviderCall?: () => void } = {},
) {
  requireDropi();
  const order = await getOrder(orderId);
  if (!order) throw new Error("Pedido no encontrado.");
  const { kind, phone, destinationDane } = guideTarget(order);
  const isSizer = kind === "sizer";
  const declared = await declaredValue(order, kind);
  // Envío por cobrar (garantía): la orden va con recaudo y lo recaudado es el flete.
  const byCustomer = choice.freight === "customer";
  if (byCustomer && isSizer) throw new Error("El envío por cobrar es solo para el anillo de la garantía.");

  let dropiOrderId = order.shipments?.[kind]?.dropiOrderId?.trim() ?? "";
  let carrierLabel = order.shipments?.[kind]?.carrierLabel ?? "";

  // La orden se cobra al crearla: si ya existe, no se crea otra aunque falle la guía.
  if (!dropiOrderId) {
    const options = await quoteDropi({ destinationDane, declaredValue: declared, withCollection: byCustomer });
    const picked = choice.carrier?.trim().toLowerCase();
    const chosen = picked ? options.find((option) => option.carrier === picked) : options[0];
    if (!chosen) {
      throw new Error(
        picked
          ? "Esa transportadora no cubre este envío. Elige otra."
          : "Dropi no tiene cobertura para esa ciudad.",
      );
    }
    const [place, product] = await Promise.all([
      resolveDropiCity({
        destinationDane,
        departamento: order.shipping.departamento,
        ciudad: order.shipping.ciudad,
      }),
      getDropiProduct(isSizer ? dropiSizerProductId() : byCustomer ? dropiWarrantyProductId() : dropiRingProductId()),
    ]);

    const pieces = isSizer ? 1 : ringPieces(order);
    // Dropi rechaza la orden si el total no cubre precio del producto + flete («monto a ganar ≤ 0»).
    const floor = product.salePrice * pieces + chosen.totalPriceCop + 1000;
    const unitPrice = byCustomer
      ? Math.max(1, Math.ceil((product.salePrice * pieces + chosen.totalPriceCop + DROPI_COLLECTION_MARGIN) / pieces))
      : Math.max(1, Math.ceil(Math.max(declared, floor) / pieces));
    const detail = isSizer
      ? "Medidor de tallas"
      : [...packageItems(order), ...(await packageExtras(order)).map((row) => row.item)]
          .map((item) => `${item.finishTitle}${item.size ? ` talla ${item.size}` : ""}`)
          .join(", ");
    const email = order.customer.email.trim();
    const referencia = order.shipping.referencia?.trim();

    choice.onProviderCall?.();
    const created = await createDropiOrder({
      calculate_costs_and_shiping: true,
      state: place.state,
      city: place.city,
      name: order.customer.firstName.trim(),
      surname: order.customer.lastName.trim() || ".",
      dir: [order.shipping.direccion.trim(), referencia].filter(Boolean).join(" · "),
      phone,
      client_email: email.includes("@") ? email : "",
      notes: [order.orderNumber, detail].filter(Boolean).join(" · "),
      text_to_show_order_rotulo: `${isSizer ? "Medidor Mora" : "Anillo Mora"} · ${order.orderNumber}`,
      payment_method_id: 1,
      rate_type: byCustomer ? "CON RECAUDO" : "SIN RECAUDO",
      type: "FINAL_ORDER",
      status: "PENDIENTE",
      total_order: unitPrice * pieces,
      supplier_id: product.supplierId,
      shop_order_id: shopOrderId(order, kind),
      distributionCompany: { id: Number(chosen.service) },
      products: [{ id: product.id, price: unitPrice, quantity: pieces, variation_id: null }],
    }).catch((error: unknown) => flagUncertain(error, "dropi", kind));
    dropiOrderId = created.id;
    carrierLabel = chosen.carrierLabel;
    await attachCreatedGuide({
      orderId,
      by,
      kind,
      shipping: {
        dropiOrderId,
        guideProvider: "dropi",
        carrier: chosen.carrier,
        carrierLabel: chosen.carrierLabel,
      },
      note: `Orden ${dropiOrderId} creada en Dropi · ${chosen.carrierLabel}${
        created.shippingAmount ? ` · flete ${Math.round(created.shippingAmount)}` : ""
      }${byCustomer ? ` · envío por cobrar al cliente (${Math.round(chosen.totalPriceCop)})` : ""}`,
    }, { status: order.status, ref: `La orden ${dropiOrderId} de Dropi` });
  }

  let guided = await generateDropiGuide(dropiOrderId).catch(async (error: unknown) => {
    // Si la orden ya estaba en GUIA_GENERADA, Dropi rechaza el cambio pero la guía existe.
    const current = await getDropiOrder(dropiOrderId).catch(() => null);
    if (current?.guide) return current;
    throw new Error(
      `La orden ${dropiOrderId} ya quedó creada en Dropi, pero la guía no salió: ${
        error instanceof Error ? error.message : "error"
      } Vuelve a pulsar Crear guía; no se cobra otra vez.`,
    );
  });
  if (!guided.guide) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    guided = await getDropiOrder(dropiOrderId);
  }
  if (!guided.guide) {
    throw new Error(
      `La orden ${dropiOrderId} ya quedó creada en Dropi y la guía se está generando. Vuelve a pulsar Crear guía en un momento; no se cobra otra vez.`,
    );
  }

  const carrier = guided.carrier.toLowerCase();
  await attachCreatedGuide({
    orderId,
    by,
    kind,
    shipping: {
      trackingNumber: guided.guide,
      hekaGuideId: dropiOrderId,
      hekaStatus: guided.status,
      hekaStatusLabel: dropiStatusLabel(guided.status),
      guideProvider: "dropi",
      dropiOrderId,
      ...(carrier ? { carrier, carrierLabel: dropiCarrierLabel(carrier) } : {}),
    },
    note: `Guía ${isSizer ? "del medidor" : "de los anillos"} ${guided.guide} · ${
      carrier ? dropiCarrierLabel(carrier) : carrierLabel || "Dropi"
    } · Dropi`,
  }, { status: order.status, ref: `La guía ${guided.guide} de Dropi` });
  await notifyGuideReadySoon(orderId, kind);

  return (await getOrder(orderId)) ?? order;
}

export async function refreshOrderDropi(orderId: string, by: string) {
  requireDropi();
  const order = await getOrder(orderId);
  if (!order) throw new Error("Pedido no encontrado.");
  const kind = trackedKind(order);
  const leg = order.shipments?.[kind];
  const dropiOrderId = leg?.dropiOrderId?.trim() || leg?.hekaGuideId?.trim() || "";
  if (!dropiOrderId) throw new Error("Este pedido todavía no tiene guía.");

  const current = await getDropiOrder(dropiOrderId);
  const status = current.status || leg?.hekaStatus || "";
  const changed = status !== (leg?.hekaStatus ?? "");
  let next = await attachShippingGuide({
    orderId,
    by,
    kind,
    expectGuide: dropiOrderId,
    shipping: {
      hekaStatus: status,
      hekaStatusLabel: dropiStatusLabel(status),
      ...(current.guide ? { trackingNumber: current.guide } : {}),
    },
    note: changed ? `Dropi · ${dropiStatusLabel(status)}` : undefined,
  });

  if (/^ENTREGAD[OA]$/.test(status.trim().toUpperCase()) && next.status === "in_transit") {
    next = await transitionOrder({
      orderId,
      to: "delivered",
      by,
      note: "Dropi marcó la guía como entregada",
    });
  }
  return next;
}
