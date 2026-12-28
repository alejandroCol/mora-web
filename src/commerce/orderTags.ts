import { ridesWithParent } from "./addonSale";
import { awaitsDispatch, correctedMeterTraveling, ringsGuideId, sizerHasGuide, sizerPending } from "./shipments";
import { orderHasSizer, orderNeedsSize } from "./sizing";
import { orderGuides } from "./tracking";
import type { MoraOrder } from "./types";

/** Pagado y sin salir: el anillo (o el medidor) está por empacar. */
export function canAlistar(order: MoraOrder) {
  return !ridesWithParent(order) && (order.status === "paid" || order.status === "sizer_transit");
}

/** Hay guía creada en la transportadora o escrita a mano, de cualquier tramo. */
export function hasGuide(order: MoraOrder) {
  return Boolean(
    order.shipments?.sizer?.hekaGuideId || ringsGuideId(order) || orderGuides(order).length > 0,
  );
}

/**
 * Etiqueta interna «Guía creada». Con la talla ya puesta en un pedido con medidor, toca el
 * tramo de los anillos desde cero: la guía del medidor ya no cuenta, solo la de los anillos.
 */
export function showsGuideTag(order: MoraOrder) {
  // Medidor por enviar o corregido y en camino (aunque la talla ya esté puesta): cuenta la guía del medidor.
  if (correctedMeterTraveling(order)) return sizerHasGuide(order) || hasGuide(order);
  if (sizerPending(order)) return sizerHasGuide(order) || hasGuide(order);
  if (orderHasSizer(order.items) && !orderNeedsSize(order.items)) {
    return Boolean(ringsGuideId(order) || order.shipments?.rings?.trackingNumber?.trim());
  }
  return hasGuide(order);
}

/** Ya va con la transportadora (anillos, o el medidor esperando la talla). */
export function canMarkEnCurso(order: MoraOrder) {
  return order.status === "in_transit" || (order.status === "sizer_transit" && !awaitsDispatch(order));
}

/** Días de calendario (hora local) entre `at` y ahora: 0 hoy, 1 ayer. */
export function daysSince(at: number, now = Date.now()) {
  const day = (time: number) => {
    const date = new Date(time);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
  };
  return Math.max(0, Math.round(day(now) - day(at)));
}
