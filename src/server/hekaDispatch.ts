import { addonDeclaredCop, ridesWithParent } from "@/commerce/addonSale";
import { flagUncertain } from "@/commerce/guideFallback";
import { codigoDaneEnviaCiudad } from "@/lib/colombiaGeo";
import type { MoraOrder, ShipmentKind } from "@/commerce/types";
import { orderNeedsSize } from "@/commerce/sizing";
import { guideKindFor } from "@/commerce/shipments";
import { declaredGoodsCop, packageItems, projectPackage } from "@/commerce/splitPackage";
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
import {
  attachCreatedGuide,
  attachShippingGuide,
  getOrder,
  notifyGuideReadySoon,
  packageExtras,
  transitionOrder,
} from "./orders";
import { loadCommerceSettings } from "./quoteShipping";

/** type_payment de Heka: flete pagado por Mora (el de siempre) y contraentrega con flete incluido. */
const HEKA_PAYMENT_PREPAID = 3;
const HEKA_PAYMENT_COD = 1;

function phoneDigits(raw: string) {
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("57") && digits.length === 12) digits = digits.slice(2);
  return digits;
}

export function packageOf(order: MoraOrder, settings: Awaited<ReturnType<typeof loadCommerceSettings>>) {
  const piezas = Math.max(1, packageItems(order).reduce((sum, item) => sum + item.qty, 0));
  return {
    weightKg: Math.min(30, Math.max(0.1, settings.package.pesoKg * piezas)),
    heightCm: Math.min(80, Math.round(settings.package.altoCm + Math.max(0, piezas - 1) * 2)),
    longCm: Math.round(settings.package.largoCm),
    widthCm: Math.round(settings.package.anchoCm),
  };
}

/** Qué envío toca guiar y si el pedido tiene lo que la transportadora exige. */
export function guideTarget(order: MoraOrder) {
  if (order.status !== "paid" && order.status !== "sizer_transit" && order.status !== "in_transit") {
    throw new Error("Solo se guía un pedido pagado.");
  }
  if (ridesWithParent(order)) {
    throw new Error(`Va con el envío de ${order.meta?.addonOf?.orderNumber}: no lleva guía propia.`);
  }
  const kind = guideKindFor(order);
  if (!kind) {
    if (orderNeedsSize(order.items)) {
      throw new Error("Falta la talla. El cliente aún no la confirmó.");
    }
    throw new Error("Esta venta ya tiene la guía de este envío.");
  }

  const phone = phoneDigits(order.customer.phone);
  if (!/^\d{7,10}$/.test(phone)) {
    throw new Error("El teléfono del cliente debe tener entre 7 y 10 dígitos.");
  }
  if (!order.shipping.direccion.trim() || !order.shipping.ciudad.trim()) {
    throw new Error("El pedido no tiene dirección de entrega.");
  }

  const destinationDane = codigoDaneEnviaCiudad(order.shipping.departamento, order.shipping.ciudad);
  if (!destinationDane) {
    throw new Error("No encontramos el código de la ciudad de destino.");
  }
  return { kind, phone, destinationDane };
}

/** Bodega de salida, paquete y lo que cobra cada transportadora por este envío. */
async function quoteGuide(order: MoraOrder, kind: ShipmentKind) {
  const settings = await loadCommerceSettings();
  const warehouses = await listHekaWarehouses();
  const preferred = await hekaPreferredWarehouseId();
  const warehouse = warehouses.find((row) => row.id === preferred) ?? warehouses[0];
  if (!warehouse) {
    throw new Error(
      "En Heka no hay una bodega activa. Si ya la creaste, actívala en el panel: sigue deshabilitada.",
    );
  }

  const originDane =
    warehouse.dane || codigoDaneEnviaCiudad(settings.origin.departamento, settings.origin.ciudad);
  if (!originDane) {
    throw new Error("La bodega de Heka no tiene ciudad de origen.");
  }

  const pack = packageOf(order, settings);
  // Las piezas añadidas que van en la caja de los anillos también se declaran.
  const extrasCop = kind === "rings" ? addonDeclaredCop(await packageExtras(order)) : 0;
  const declared = kind === "sizer" ? 25000 : Math.max(25000, Math.round(declaredGoodsCop(order) + extrasCop));
  const opciones = await quoteHeka({
    originDepartamento: warehouse.departamento || settings.origin.departamento,
    originCiudad: warehouse.city || settings.origin.ciudad,
    cityOriginDane: originDane,
    departamento: order.shipping.departamento,
    ciudad: order.shipping.ciudad,
    declaredValue: declared,
    ...pack,
  });
  const wanted = (order.shipping.carrier || settings.favoriteCarrier || "").toLowerCase();
  const suggested =
    opciones.find((option) => option.carrier === wanted) ??
    opciones.slice().sort((a, b) => a.totalPriceCop - b.totalPriceCop)[0];
  return { warehouse, originDane, pack, declared, opciones, suggested };
}

async function requireHeka() {
  if (!(await hekaGuideConfigured())) {
    throw new Error("Faltan las credenciales de Heka para este entorno.");
  }
}

/** Lo que el super admin ve antes de crear la guía: transportadoras, precio y días. */
export async function quoteOrderWithHeka(orderId: string, opts: { units?: unknown } = {}) {
  await requireHeka();
  const current = await getOrder(orderId);
  if (!current) throw new Error("Pedido no encontrado.");
  const order = opts.units === undefined ? current : projectPackage(current, opts.units);
  const { kind } = guideTarget(order);
  const quote = await quoteGuide(order, kind);
  if (!quote.opciones.length) throw new Error("Heka no tiene cobertura para esa ciudad.");
  return {
    kind,
    options: quote.opciones,
    suggested: quote.suggested?.carrier ?? "",
    origin: quote.warehouse.city,
    sandbox: await hekaIsSandbox(),
  };
}

export async function dispatchOrderWithHeka(
  orderId: string,
  by: string,
  choice: { carrier?: string; pickup?: boolean; freight?: "mora" | "customer"; onProviderCall?: () => void } = {},
) {
  await requireHeka();
  const order = await getOrder(orderId);
  if (!order) throw new Error("Pedido no encontrado.");
  const { kind, phone, destinationDane } = guideTarget(order);

  const leg = kind === "sizer" ? order.shipments?.sizer : order.shipments?.rings;
  let guideId = leg?.hekaGuideId?.trim() ?? "";
  let guideNumber = leg?.trackingNumber?.trim() ?? "";
  let status = leg?.hekaStatus?.trim() ?? "";

  if (!guideId) {
    const { warehouse, originDane, pack, declared, opciones, suggested } = await quoteGuide(order, kind);
    const picked = choice.carrier?.trim().toLowerCase();
    const chosen = picked ? opciones.find((option) => option.carrier === picked) : suggested;
    if (!chosen) {
      throw new Error(
        picked
          ? "Esa transportadora no cubre este envío. Elige otra."
          : "Heka no tiene cobertura para esa ciudad.",
      );
    }
    const pickup = choice.pickup ?? chosen.carrier === "tcc";
    // Envío por cobrar: contraentrega con el flete incluido. El cliente paga el flete al recibir.
    const byCustomer = choice.freight === "customer";
    if (byCustomer && kind === "sizer") {
      throw new Error("El envío por cobrar es solo para el anillo de la garantía.");
    }

    const added = kind === "rings" ? await packageExtras(order) : [];
    const extra = [...packageItems(order), ...added.map((row) => row.item)]
      .map((item) => `${item.finishTitle}${item.size ? ` talla ${item.size}` : ""}`)
      .join(", ");
    const email = order.customer.email.trim();
    choice.onProviderCall?.();
    const guide = await createHekaGuide({
      type: 1,
      city_origin: originDane,
      city_destination: destinationDane,
      type_payment: byCustomer ? HEKA_PAYMENT_COD : HEKA_PAYMENT_PREPAID,
      declared_value: declared,
      weight: pack.weightKg,
      height: pack.heightCm,
      long: pack.longCm,
      width: pack.widthCm,
      withshipping_cost: byCustomer,
      collection_value: byCustomer ? chosen.totalPriceCop : 0,
      distributor_id: chosen.carrier,
      quantity: 1,
      note: kind === "sizer" ? `${order.orderNumber} medidor` : order.orderNumber,
      product: kind === "sizer" ? "Medidor de tallas" : "Anillo Mora",
      extra_info_product: kind === "sizer" ? "Medidor Mora" : extra || "Anillo",
      warehouse: warehouse.id,
      version: "1",
      in_order_form: false,
      collection_request: pickup,
      client: {
        name: `${order.customer.firstName} ${order.customer.lastName}`.trim(),
        address: order.shipping.direccion.trim(),
        phone: Number(phone),
        neighborhood: "Centro",
        locality: "",
        ...(email.includes("@") ? { email } : {}),
        ...(order.shipping.referencia?.trim()
          ? { note_destination: order.shipping.referencia.trim() }
          : {}),
      },
    }).catch((error: unknown) => flagUncertain(error, "heka", kind));
    guideId = guide.id;
    guideNumber = guide.number;
    status = guide.status || "generated";
    await attachCreatedGuide({
      orderId,
      by,
      shipping: {
        trackingNumber: guideNumber,
        hekaGuideId: guideId,
        hekaStatus: status,
        hekaStatusLabel: hekaStatusLabel(status),
        carrier: chosen.carrier,
        carrierLabel: chosen.carrierLabel,
        fuente: "heka",
        // El anillo puede salir por Heka tras un medidor por Dropi: que no herede "dropi".
        guideProvider: "heka",
      },
      note: `Guía ${kind === "sizer" ? "del medidor" : "de los anillos"} ${guideNumber} · ${chosen.carrierLabel}${pickup ? " · con recogida" : ""}${byCustomer ? ` · envío por cobrar al cliente (${chosen.totalPriceCop})` : ""}`,
      kind,
    }, { status: order.status, ref: `La guía ${guideNumber} de Heka` });
    await notifyGuideReadySoon(orderId, kind);
  }

  if (guideId && status !== "progress" && status !== "finished" && status !== "in_office") {
    await processHekaGuide(guideId);
    status = "progress";
    await attachShippingGuide({
      orderId,
      by,
      kind,
      shipping: { hekaStatus: status, hekaStatusLabel: hekaStatusLabel(status) },
      note: "Heka pasó la guía a transporte",
    });
  }

  return (await getOrder(orderId)) ?? order;
}

export async function refreshOrderHeka(orderId: string, by: string) {
  if (!(await hekaGuideConfigured())) {
    throw new Error("Faltan las credenciales de Heka para este entorno.");
  }
  const order = await getOrder(orderId);
  if (!order) throw new Error("Pedido no encontrado.");
  const sizerNumber = order.shipments?.sizer?.trackingNumber?.trim();
  const ringsNumber = order.shipments?.rings?.trackingNumber?.trim();
  // Con guía de los anillos, esa es la que importa aunque el medidor siga en camino.
  const number = (
    order.status === "sizer_transit" && !order.shipments?.rings?.hekaGuideId
      ? sizerNumber || ringsNumber || order.shipping.trackingNumber
      : ringsNumber || sizerNumber || order.shipping.trackingNumber
  )?.trim();
  if (!number) throw new Error("Este pedido todavía no tiene guía.");
  const kind =
    sizerNumber === number && ringsNumber !== number
      ? "sizer"
      : ringsNumber === number
        ? "rings"
        : undefined;

  const guide = await refreshHekaGuide(number);
  const status = guide.status || order.shipping.hekaStatus || "";
  const changed = status !== (order.shipping.hekaStatus ?? "");
  let next = await attachShippingGuide({
    orderId,
    by,
    kind,
    expectGuide: number,
    shipping: {
      hekaGuideId: guide.id || order.shipping.hekaGuideId,
      hekaStatus: status,
      hekaStatusLabel: hekaStatusLabel(status),
      trackingNumber: guide.number || number,
    },
    note: changed ? `Heka · ${hekaStatusLabel(status)}` : undefined,
  });

  if (status === "finished" && next.status === "in_transit" && kind !== "sizer") {
    next = await transitionOrder({
      orderId,
      to: "delivered",
      by,
      note: "Heka marcó la guía como entregada",
    });
  }
  return next;
}
