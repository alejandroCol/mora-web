import { isAccessoryLine } from "./lines";
import { bonusKey } from "./orderEdit";
import { isLocalLeg, sizerHasGuide } from "./shipments";
import { orderHasSizer, orderNeedsSize } from "./sizing";
import { cartLineKey } from "./sku";
import type { MoraOrder, OrderItem, ShippingSnapshot } from "./types";
import type { FinishId, ModelId } from "@/lib/catalog";

/**
 * Cuando el equipo pone la talla a un pedido que iba con medidor, que aún no salió pero ya tenía
 * guía de medidor, esa guía se descarta: hay que anularla y crear la de los anillos.
 * Lo usan `editOrderItems` (cambio de pieza) y `confirmOrderSizes` (talla puesta desde el admin).
 *
 * Puro. `nextItems` son los ítems después de la edición; `sizedNow` dice que en ESA edición algún
 * anillo pasó de talla pendiente a talla puesta (un cambio de color con la talla ya puesta no cuenta).
 *
 * True solo si:
 * - el pedido guardado llevaba medidor,
 * - después de la edición ya no falta ninguna talla,
 * - hay guía u orden de medidor (Heka, Dropi o escrita a mano) y los anillos aún no tienen la suya,
 * - el pedido está `paid` y el tramo del medidor no va en camino ni está entregado,
 * - y en esta edición algún anillo pasó de talla pendiente a talla puesta.
 */
export function voidsSizerGuide(order: MoraOrder, nextItems: OrderItem[], sizedNow: boolean) {
  if (!sizedNow) return false;
  if (order.status !== "paid") return false;
  if (!orderHasSizer(order.items)) return false;
  if (orderNeedsSize(nextItems)) return false;
  const sizer = order.shipments?.sizer;
  if (!sizerHasGuide(order) && !sizer?.dropiOrderId?.trim()) return false;
  if (sizer?.status === "in_transit" || sizer?.status === "delivered") return false;
  // Si los anillos ya tienen su propia guía, la del medidor no estorba.
  const rings = order.shipments?.rings;
  if (rings?.hekaGuideId?.trim() || rings?.trackingNumber?.trim()) return false;
  return true;
}

/** Lo que el super admin lee antes de guardar una talla que descarta la guía del medidor. */
export function voidSizerGuideAdvice(order: MoraOrder) {
  return isLocalLeg(order.shipments?.sizer)
    ? "el rótulo del medidor se descarta: crea el de los anillos"
    : "la guía del medidor se descarta: anúlala en la transportadora y crea la de los anillos";
}

/** Campos de `order.shipping` que eran de la guía del medidor. La transportadora se conserva. */
const SIZER_SHIPPING_FIELDS = [
  "trackingNumber",
  "hekaGuideId",
  "hekaStatus",
  "hekaStatusLabel",
  "guideProvider",
  "dropiOrderId",
] as const satisfies readonly (keyof ShippingSnapshot)[];

function sizerVoidNote(order: MoraOrder) {
  const leg = order.shipments?.sizer;
  const dropi = leg?.guideProvider === "dropi";
  // En Dropi `hekaGuideId` es el id de la orden, no un número de guía.
  const number = leg?.trackingNumber?.trim() || (dropi ? "" : leg?.hekaGuideId?.trim());
  if (isLocalLeg(leg)) return `Rótulo del medidor ${number ?? ""} descartado: ya hay talla y no salió`;
  // Las guías viejas de Heka no guardaban `guideProvider`: se reconocen por el id de su guía.
  const provider = dropi ? "Dropi" : leg?.hekaGuideId?.trim() ? "Heka" : "la transportadora";
  const carrier = leg?.carrierLabel?.trim();
  const orderId = leg?.dropiOrderId?.trim();
  const refs = [number && `guía ${number}`, orderId && `orden ${orderId}`].filter(Boolean).join(", ");
  return `Guía del medidor descartada: ya hay talla y no salió. Anúlala en ${provider}${
    carrier ? ` (${carrier})` : ""
  }: ${refs}`;
}

/** Cómo queda el pedido sin el medidor. Puro: el que lo llama escribe el resultado. */
export function voidSizerGuide(order: MoraOrder, nextItems: OrderItem[]) {
  const items = nextItems.map((item): OrderItem => {
    if (isAccessoryLine(item) || !item.size) return item;
    const key = cartLineKey(item.modelId as ModelId, item.finishId as FinishId, item.size, "self");
    return { ...item, sizing: "self", key: item.bonus ? bonusKey(key) : key };
  });
  const rings = order.shipments?.rings;
  return {
    items,
    shipments: rings ? { rings } : undefined,
    shippingFields: SIZER_SHIPPING_FIELDS,
    note: sizerVoidNote(order),
  };
}
