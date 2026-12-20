import { sizerHasGuide } from "./shipments";
import { orderHasSizer, orderNeedsSize } from "./sizing";
import type { MoraOrder, OrderItem } from "./types";

/**
 * Cuando la talla llega a un pedido que iba con medidor, que aún no salió pero ya tenía guía
 * de medidor, esa guía pasa a ser la de los anillos: el paquete que sale es el anillo.
 * Lo usan `editOrderItems` (cambio de pieza) y `confirmOrderSizes` (talla puesta desde el admin).
 *
 * Puro. `nextItems` son los ítems después de la edición; `sizedNow` dice que en ESA edición algún
 * anillo pasó de talla pendiente a talla puesta (un cambio de color con la talla ya puesta no cuenta).
 *
 * True solo si:
 * - el pedido guardado llevaba medidor,
 * - después de la edición ya no falta ninguna talla,
 * - hay guía de medidor (Heka o escrita a mano) y los anillos aún no tienen la suya,
 * - el pedido está `paid` y el tramo del medidor no va en camino ni está entregado,
 * - y en esta edición algún anillo pasó de talla pendiente a talla puesta.
 */
export function reclassifiesToRings(order: MoraOrder, nextItems: OrderItem[], sizedNow: boolean) {
  if (!sizedNow) return false;
  if (order.status !== "paid") return false;
  if (!orderHasSizer(order.items)) return false;
  if (orderNeedsSize(nextItems)) return false;
  if (!sizerHasGuide(order)) return false;
  const status = order.shipments?.sizer?.status;
  if (status === "in_transit" || status === "delivered") return false;
  // Si los anillos ya tienen su propia guía no hay nada que mover (y planShipFlow lo rechazaría).
  const rings = order.shipments?.rings;
  if (rings?.hekaGuideId?.trim() || rings?.trackingNumber?.trim()) return false;
  return true;
}

export const RECLASS_TO_RINGS_NOTE = "La guía del medidor pasa a los anillos: ya hay talla y el medidor no salió";
