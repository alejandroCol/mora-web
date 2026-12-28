import { ridesWithParent } from "./addonSale";
import { dispatchCarrierLabel, isLocalDelivery, LOCAL_CARRIER_LABEL, movingCarrierLabel } from "./shipments";
import { orderGuides } from "./tracking";
import type { MoraOrder } from "./types";

/**
 * Transportadora de una venta, la misma para el filtro y las etiquetas. Por despachar o en camino
 * manda el tramo activo, sin respaldo; cerrada o sin pagar, la de la última guía, el domiciliario
 * si es local y no hubo guía, o la elegida al comprar.
 * La hija que viaja en el paquete de la original hereda la de esa venta.
 */
export function orderCarrierLabel(order: MoraOrder, parent?: MoraOrder): string {
  if (ridesWithParent(order)) return parent ? orderCarrierLabel(parent) : "";
  const active = dispatchCarrierLabel(order) || movingCarrierLabel(order);
  if (active) return active;
  if (!["delivered", "cancelled", "awaiting_payment"].includes(order.status)) return "";
  const guides = orderGuides(order);
  return (
    guides.at(-1)?.carrierLabel?.trim() ||
    (guides.length === 0 && isLocalDelivery(order) ? LOCAL_CARRIER_LABEL : "") ||
    order.shipping.carrierLabel?.trim() ||
    ""
  );
}
