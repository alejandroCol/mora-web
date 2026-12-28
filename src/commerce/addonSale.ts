import type { CartLine, MoraOrder, OrderItem, OrderStatus, PaymentMethod } from "./types";

/**
 * Añadir a una venta artículos cobrados (anillos o cases): se crea una sola venta hija normal,
 * enlazada con `meta.addonOf`, con su propio total y su propia factura. La original no cambia.
 * Contrato entre el editor de la venta y `/api/admin/orders/[id]/addon`.
 */

/** Tope por referencia, ya fusionadas las líneas repetidas. */
export const ADDON_MAX_QTY = 5;
/** Referencias distintas en una misma venta añadida. */
export const ADDON_MAX_LINES = 10;
export const ADDON_MIN_CHARGE_COP = 1000;

/** Ventana en la que las mismas piezas por el mismo valor se toman como un doble registro. */
export const ADDON_DUPLICATE_WINDOW_MS = 15 * 60 * 1000;
export const ADDON_DUPLICATE_PREFIX = "Ya se añadió ese artículo";

/** `with_parent`: va en el paquete de la venta original. `separate`: envío aparte o en mano. */
export type AddonDelivery = "with_parent" | "separate";

export type AddonSaleRequest = {
  /** Generado en el navegador: repetir la petición devuelve la misma venta. */
  requestId: string;
  /** Las piezas, con su cantidad. */
  lines?: CartLine[];
  /** Contrato anterior, de una sola pieza. */
  line?: CartLine;
  /** Valor total cobrado por todas las piezas (lo que se factura). */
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

/** Las piezas pedidas: `lines`, o `line` en el contrato anterior. */
export function addonRequestLines(body: Pick<AddonSaleRequest, "lines" | "line">): CartLine[] {
  if (body.lines !== undefined) return Array.isArray(body.lines) ? body.lines : [];
  return body.line ? [body.line] : [];
}

/** Suma las líneas repetidas (misma `key`), en el orden en que aparecieron. */
export function mergeAddonLines<T extends Pick<CartLine, "key" | "qty">>(lines: T[]): T[] {
  const byKey = new Map<string, T>();
  for (const line of lines) {
    const found = byKey.get(line.key);
    byKey.set(line.key, found ? { ...found, qty: found.qty + line.qty } : line);
  }
  return [...byKey.values()];
}

/** Por qué no sirve la lista, ya fusionada, o null. */
export function addonLinesError(lines: Pick<CartLine, "qty">[]): string | null {
  if (lines.length === 0) return "Elige la pieza.";
  if (lines.length > ADDON_MAX_LINES) return `Máximo ${ADDON_MAX_LINES} referencias distintas por venta.`;
  if (lines.some((line) => !Number.isInteger(line.qty) || line.qty < 1 || line.qty > ADDON_MAX_QTY)) {
    return `La cantidad de cada pieza va de 1 a ${ADDON_MAX_QTY}.`;
  }
  return null;
}

/** Mismas referencias en las mismas cantidades, sin importar el orden ni cómo se partan las líneas. */
export function sameQuantities<T extends { qty: number }>(a: T[], b: T[], id: (row: T) => string) {
  const count = (rows: T[]) => {
    const map = new Map<string, number>();
    for (const row of rows) map.set(id(row), (map.get(id(row)) ?? 0) + row.qty);
    return map;
  };
  const left = count(a);
  const right = count(b);
  return left.size === right.size && [...left].every(([key, qty]) => right.get(key) === qty);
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
  if (chargedCop < ADDON_MIN_CHARGE_COP) return "El valor cobrado debe ser de al menos $1.000.";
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

/** La hija viva, creada hace poco, con las mismas referencias, cantidades y total. */
export function recentAddonDuplicate<
  T extends Pick<MoraOrder, "status" | "createdAt" | "items" | "totals">,
>(children: T[], items: Pick<OrderItem, "sku" | "qty">[], totalCop: number, now: number): T | undefined {
  return children.find(
    (child) =>
      child.status !== "cancelled" &&
      now - child.createdAt < ADDON_DUPLICATE_WINDOW_MS &&
      sameQuantities<Pick<OrderItem, "sku" | "qty">>(child.items, items, (row) => row.sku) &&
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
