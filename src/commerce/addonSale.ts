import type { CartLine, MoraOrder, OrderItem, OrderStatus, PaymentMethod } from "./types";

/**
 * Añadir a una venta un artículo cobrado (anillo o case): se crea una venta hija normal,
 * enlazada con `meta.addonOf`, con su propio total y su propia factura. La original no cambia.
 * Contrato entre el editor de la venta y `/api/admin/orders/[id]/addon`.
 */

export const ADDON_MAX_QTY = 5;

/** `with_parent`: va en el paquete de la venta original. `separate`: envío aparte o en mano. */
/** Ventana en la que la misma pieza por el mismo valor se toma como un doble registro. */
export const ADDON_DUPLICATE_WINDOW_MS = 15 * 60 * 1000;
export const ADDON_DUPLICATE_PREFIX = "Ya se añadió ese artículo";

export type AddonDelivery = "with_parent" | "separate";

export type AddonSaleRequest = {
  /** Generado en el navegador: repetir la petición devuelve la misma venta. */
  requestId: string;
  /** La pieza, con su cantidad. */
  line: CartLine;
  /** Valor total cobrado por el artículo (lo que se factura). */
  chargedCop: number;
  method: PaymentMethod;
  reference?: string;
  delivery: AddonDelivery;
  documentType?: string;
  documentNumber?: string;
  email?: string;
  /** El vendedor confirmó que es otra compra igual a una recién añadida. */
  confirmDuplicate?: boolean;
};

export function validAddonRequestId(id: unknown): id is string {
  return typeof id === "string" && /^[A-Za-z0-9-]{8,64}$/.test(id);
}

/** Id del pedido hijo: determinista para que un reintento no duplique nada. */
export function addonOrderId(parentId: string, requestId: string) {
  return `addon-${parentId}-${requestId}`;
}

/** La hija que viaja en el paquete de la original: sin guía propia. */
export function ridesWithParent(order: Pick<MoraOrder, "meta">) {
  return order.meta?.addonOf?.withShipment === true;
}

/** Solo se puede sumar al paquete si la original no ha salido ni tiene guía en ningún tramo. */
export function canShipWithParent(order: Pick<MoraOrder, "status" | "meta" | "shipping" | "shipments">) {
  if (order.status !== "paid" || ridesWithParent(order)) return false;
  return [order.shipping, order.shipments?.sizer, order.shipments?.rings].every(
    (leg) => !leg?.hekaGuideId?.trim() && !leg?.trackingNumber?.trim() && !leg?.dropiOrderId?.trim(),
  );
}

export function needsPaymentReference(method: PaymentMethod) {
  return method === "bold" || method === "addi" || method === "sistecredito";
}

/** Por qué no sirve el valor cobrado, o null. Menos que el catálogo queda como descuento. */
export function addonPriceError(chargedCop: number, catalogCop: number): string | null {
  if (!Number.isInteger(chargedCop) || chargedCop <= 0) return "Escribe el valor cobrado, en pesos sin decimales.";
  if (chargedCop > catalogCop) return "El valor cobrado no puede ser mayor al precio de catálogo.";
  return null;
}

/** La hija sigue a la original cuando el paquete sale o se entrega. */
export function addonFollows(
  child: Pick<MoraOrder, "status" | "meta">,
  parentId: string,
  to: OrderStatus,
) {
  if (!ridesWithParent(child) || child.meta?.addonOf?.orderId !== parentId) return false;
  if (to === "in_transit") return child.status === "paid";
  if (to === "delivered") return child.status === "paid" || child.status === "in_transit";
  return false;
}

/** Piezas de las hijas que van en la caja de la original. */
export function addonPackageItems(
  parentId: string,
  children: Pick<MoraOrder, "status" | "meta" | "items" | "orderNumber">[],
): { orderNumber: string; item: OrderItem }[] {
  return children
    .filter(
      (child) =>
        child.status !== "cancelled" && ridesWithParent(child) && child.meta?.addonOf?.orderId === parentId,
    )
    .flatMap((child) => child.items.map((item) => ({ orderNumber: child.orderNumber, item })));
}

/** La hija viva, creada hace poco, con la misma referencia, cantidad y total. */
export function recentAddonDuplicate<
  T extends Pick<MoraOrder, "status" | "createdAt" | "items" | "totals">,
>(children: T[], item: Pick<OrderItem, "sku" | "qty">, totalCop: number, now: number): T | undefined {
  return children.find(
    (child) =>
      child.status !== "cancelled" &&
      now - child.createdAt < ADDON_DUPLICATE_WINDOW_MS &&
      child.items[0]?.sku === item.sku &&
      child.items[0]?.qty === item.qty &&
      child.totals.total === totalCop,
  );
}

/** La original dejó de ir en camino: las hijas de su caja vuelven con ella. */
export function addonRollsBack(
  child: Pick<MoraOrder, "status" | "meta">,
  parentId: string,
  from: OrderStatus,
  to: OrderStatus,
) {
  if (!ridesWithParent(child) || child.meta?.addonOf?.orderId !== parentId) return false;
  return from === "in_transit" && (to === "paid" || to === "sizer_transit") && child.status === "in_transit";
}

/** Valor de las piezas añadidas que van en la caja: suma al valor declarado de la guía. */
export function addonDeclaredCop(rows: { item: Pick<OrderItem, "unitPrice" | "qty"> }[]) {
  return rows.reduce((sum, { item }) => sum + item.unitPrice * item.qty, 0);
}
