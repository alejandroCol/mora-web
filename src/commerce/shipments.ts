import { ridesWithParent } from "./addonSale";
import { ORDER_STATUS_LABEL } from "./labels";
import { isAccessoryLine } from "./lines";
import { isLocalDelivery } from "./localDelivery";
import type { MoraOrder, OrderItem, OrderStatus, ShipmentKind, ShipmentLeg } from "./types";
import { orderHasSizer, orderNeedsSize } from "./sizing";

export { isLocalDelivery, localCityName, placeKey } from "./localDelivery";

/** Envíos locales (Cali y Jamundí): los lleva un domiciliario de Mora con nuestro rótulo, sin transportadora. */
export const LOCAL_CARRIER = "mora_local";
export const LOCAL_CARRIER_LABEL = "Domiciliario Mora";

/** El tramo salió (o sale) con rótulo de Mora y domiciliario. */
export function isLocalLeg(leg: Pick<ShipmentLeg, "guideProvider"> | undefined) {
  return leg?.guideProvider === "mora";
}

/** Tramo que se rastrea: los anillos si ya tienen guía; si no, el medidor mientras va en camino. */
export function trackedKind(order: MoraOrder): ShipmentKind {
  if (order.shipments?.rings?.hekaGuideId) return "rings";
  return order.status === "sizer_transit" ? "sizer" : "rings";
}

export function sizerSent(order: MoraOrder) {
  const status = order.shipments?.sizer?.status;
  return status === "in_transit" || status === "delivered" || order.status === "sizer_transit" || order.status === "in_transit";
}

/** El tramo del medidor ya tiene guía: creada con Heka o escrita a mano. */
export function sizerHasGuide(order: MoraOrder) {
  const sizer = order.shipments?.sizer;
  return Boolean(sizer?.hekaGuideId?.trim() || sizer?.trackingNumber?.trim());
}

/**
 * Anillo vendido con talla que se puede pasar a «con medidor»: pedido pagado, nada ha salido
 * y no hay guía ni orden de envío en ningún tramo. Lo usan el editor de la venta y su API.
 */
export function canSwapToSizer(order: MoraOrder, item: OrderItem) {
  if (order.status !== "paid" || sizerSent(order) || ridesWithParent(order)) return false;
  if (item.bonus || isAccessoryLine(item) || !(item.size > 0)) return false;
  return [order.shipping, order.shipments?.sizer, order.shipments?.rings].every(
    (leg) => !leg?.hekaGuideId?.trim() && !leg?.trackingNumber?.trim() && !leg?.dropiOrderId?.trim(),
  );
}

/**
 * El medidor todavía cuenta: no ha salido y la talla sigue sin saberse (flujo normal).
 * También cuenta si la talla ya está puesta pero el envío se corrigió a «medidor por enviar»:
 * pedido pagado, tramo del medidor `corrected` con guía y sin salir. Esa guía es la del medidor.
 */
export function sizerPending(order: MoraOrder) {
  if (!orderHasSizer(order.items) || sizerSent(order)) return false;
  if (orderNeedsSize(order.items)) return true;
  return order.status === "paid" && Boolean(order.shipments?.sizer?.corrected) && sizerHasGuide(order);
}

/**
 * Le toca a Mora despachar: pagado sin salir, o el medidor ya viajó y la talla ya llegó
 * (faltan los anillos). El estado sigue siendo `sizer_transit`; esto solo decide la columna.
 */
export function awaitsDispatch(order: MoraOrder) {
  if (order.status === "paid") return true;
  // Medidor corregido que ya salió y todavía no llega: sigue el tramo del medidor, no los anillos.
  if (correctedMeterTraveling(order)) return false;
  return order.status === "sizer_transit" && !orderNeedsSize(order.items);
}

/**
 * Pedido pagado, talla ya puesta, guía todavía en el medidor y el medidor no ha salido.
 * Esa guía hay que pasarla a los anillos antes de despachar. No se crea otra.
 */
export function meterGuideHeld(order: MoraOrder) {
  if (order.status !== "paid" || !orderHasSizer(order.items) || orderNeedsSize(order.items)) return false;
  if (sizerSent(order) || !sizerHasGuide(order)) return false;
  return !ringsGuideId(order) && !order.shipments?.rings?.trackingNumber?.trim();
}

/** El envío se corrigió a medidor, ya va en camino y el medidor aún no figura entregado. */
export function correctedMeterTraveling(order: MoraOrder) {
  const sizer = order.shipments?.sizer;
  return (
    order.status === "sizer_transit" &&
    Boolean(sizer?.corrected) &&
    sizer?.status !== "delivered" &&
    !orderNeedsSize(order.items)
  );
}

/** Estado como lo lee el equipo: si el medidor ya viajó y la talla llegó, «Medidor en camino» ya no lo describe. */
export function orderStatusLabel(order: MoraOrder) {
  if (correctedMeterTraveling(order)) return "Medidor en camino";
  if (order.status === "sizer_transit" && !orderNeedsSize(order.items)) return "Talla elegida";
  return ORDER_STATUS_LABEL[order.status];
}

/** El medidor ya tuvo guía o viaje: `order.shipping` puede traer su transportadora. */
function sizerLegUsed(order: MoraOrder) {
  const sizer = order.shipments?.sizer;
  return Boolean(
    sizerSent(order) || sizer?.hekaGuideId?.trim() || sizer?.trackingNumber?.trim() || sizer?.carrierLabel?.trim(),
  );
}

/** La talla llegó después del pago (cliente en /talla o el equipo desde el admin). */
function sizedAfterPaying(order: MoraOrder) {
  return order.items.some((item) => item.sizedAt && item.sizedAt > (order.paidAt ?? 0));
}

/**
 * Transportadora del tramo que toca despachar (medidor o anillos). Manda la de su guía;
 * sin guía todavía, la que eligió el cliente al comprar.
 * Flujo normal: con la talla puesta después de pagar tocan los anillos desde cero, y la
 * transportadora del medidor (ni la de la compra) se arrastra: no hay etiqueta hasta que los
 * anillos tengan su guía. Solo la corrección de envío (medidor ↔ talla, `corrected` en el tramo
 * o `meta.shipCorrected`) la conserva, mientras los anillos no tengan guía.
 * Vacío si el pedido no está por despachar o nadie ha elegido transportadora.
 */
export function dispatchCarrierLabel(order: MoraOrder) {
  if (!awaitsDispatch(order) || ridesWithParent(order)) return "";
  const fromOrder = isLocalDelivery(order) ? LOCAL_CARRIER_LABEL : order.shipping.carrierLabel?.trim() || "";
  if (sizerPending(order)) return order.shipments?.sizer?.carrierLabel?.trim() || fromOrder;
  const rings = order.shipments?.rings;
  const sizer = order.shipments?.sizer;
  const ringsCarrier = rings?.carrierLabel?.trim();
  if (ringsCarrier) return ringsCarrier;
  const noRingsGuide = !(ringsGuideId(order) || ringsTrackingNumber(order));
  if (noRingsGuide) {
    const corrected = Boolean(rings?.corrected || sizer?.corrected || order.meta?.shipCorrected);
    if (corrected) return sizer?.carrierLabel?.trim() || fromOrder;
  }
  const stale = sizerLegUsed(order) || sizedAfterPaying(order);
  return stale && !isLocalDelivery(order) ? "" : fromOrder;
}

/**
 * Transportadora del tramo que ya va en camino (medidor o anillos).
 * En «por despachar» manda `dispatchCarrierLabel`.
 */
export function movingCarrierLabel(order: MoraOrder) {
  if (order.status === "in_transit") {
    const leg = order.shipments?.rings;
    if (isLocalLeg(leg)) return LOCAL_CARRIER_LABEL;
    const own = leg?.carrierLabel?.trim();
    if (own) return own;
    if (!orderHasSizer(order.items)) {
      // Con número de guía y sin ser rótulo de Mora, salió con transportadora aunque el destino sea local.
      return isLocalDelivery(order) && !ringsTrackingNumber(order)
        ? LOCAL_CARRIER_LABEL
        : order.shipping.carrierLabel?.trim() || "";
    }
    return "";
  }
  if (order.status === "sizer_transit" && !awaitsDispatch(order)) {
    const leg = order.shipments?.sizer;
    if (isLocalLeg(leg)) return LOCAL_CARRIER_LABEL;
    return (
      leg?.carrierLabel?.trim() ||
      order.shipping.carrierLabel?.trim() ||
      (isLocalDelivery(order) && !(leg?.trackingNumber?.trim() || order.shipping.trackingNumber?.trim())
        ? LOCAL_CARRIER_LABEL
        : "")
    );
  }
  return "";
}

/**
 * Con medidor, `order.shipping` arrastra la guía del medidor: la de los anillos
 * solo vale si está en su propio tramo.
 */
function shippingBelongsToRings(order: MoraOrder) {
  if (orderHasSizer(order.items)) return false;
  return Boolean(order.shipping.hekaGuideId?.trim() || order.shipping.trackingNumber?.trim());
}

export function ringsGuideId(order: MoraOrder) {
  return (
    order.shipments?.rings?.hekaGuideId?.trim() ||
    (shippingBelongsToRings(order) ? order.shipping.hekaGuideId?.trim() : "") ||
    ""
  );
}

export function ringsTrackingNumber(order: MoraOrder) {
  return (
    order.shipments?.rings?.trackingNumber?.trim() ||
    (shippingBelongsToRings(order) ? order.shipping.trackingNumber?.trim() : "") ||
    ""
  );
}

export function guideKindFor(order: MoraOrder): ShipmentKind | null {
  if (
    ridesWithParent(order) ||
    order.status === "cancelled" ||
    order.status === "delivered" ||
    order.status === "awaiting_payment" ||
    order.status === "in_transit"
  ) {
    return null;
  }
  // Medidor corregido que va en camino: no toca guía de anillos hasta que llegue.
  if (correctedMeterTraveling(order)) return null;
  // Si ese medidor ya tiene guía (Heka o escrita a mano), no se ofrece crear otra.
  if (sizerPending(order)) return sizerHasGuide(order) ? null : "sizer";
  if (orderNeedsSize(order.items)) return null;
  // Talla puesta, pero la guía sigue en el medidor y ese paquete no ha salido: no crear otra guía.
  if (meterGuideHeld(order)) return null;
  if (!ringsGuideId(order)) return "rings";
  return null;
}

/** Tramo que toca marcar en camino. La guía (creada o escrita a mano) se exige al marcar. */
export function enCaminoTarget(order: MoraOrder): {
  to: OrderStatus;
  kind: ShipmentKind;
  label: string;
} | null {
  if (order.status === "cancelled" || order.status === "delivered" || order.status === "awaiting_payment") {
    return null;
  }
  if (order.status === "in_transit" || ridesWithParent(order)) return null;
  // Medidor corregido que va en camino: no se ofrece «Anillos en camino» hasta que llegue.
  if (correctedMeterTraveling(order)) return null;
  if (sizerPending(order)) {
    return { to: "sizer_transit", kind: "sizer", label: "Medidor en camino" };
  }
  if (orderNeedsSize(order.items)) return null;
  if (meterGuideHeld(order)) return null;
  if (order.status === "paid" || order.status === "sizer_transit") {
    return {
      to: "in_transit",
      kind: "rings",
      label: orderHasSizer(order.items) ? "Anillos en camino" : "En camino",
    };
  }
  return null;
}

/** El tramo que toca marcar ya tiene guía creada con Heka o Dropi. */
export function enCaminoHasGuide(order: MoraOrder) {
  const target = enCaminoTarget(order);
  if (!target) return false;
  return target.kind === "sizer" ? sizerHasGuide(order) : Boolean(ringsGuideId(order));
}

export function legFromShipping(order: MoraOrder, kind: ShipmentKind, status: ShipmentLeg["status"]): ShipmentLeg {
  const current = order.shipments?.[kind];
  const shippingBelongs = kind === "rings" ? shippingBelongsToRings(order) : !order.shipments?.rings?.hekaGuideId;
  return {
    ...current,
    kind,
    status,
    trackingNumber: current?.trackingNumber || (shippingBelongs ? order.shipping.trackingNumber : undefined),
    hekaGuideId: current?.hekaGuideId || (shippingBelongs ? order.shipping.hekaGuideId : undefined),
    hekaStatus: current?.hekaStatus || (shippingBelongs ? order.shipping.hekaStatus : undefined),
    hekaStatusLabel: current?.hekaStatusLabel || (shippingBelongs ? order.shipping.hekaStatusLabel : undefined),
    carrier: current?.carrier || (shippingBelongs ? order.shipping.carrier : undefined),
    carrierLabel: current?.carrierLabel || (shippingBelongs ? order.shipping.carrierLabel : undefined),
    dispatchedAt: current?.dispatchedAt,
    deliveredAt: current?.deliveredAt,
  };
}
