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
  /** La original ya tiene guía: el vendedor confirmó que el paquete no ha salido. */
  packageNotShipped?: boolean;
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

/** Se puede sumar al paquete mientras la original siga pagada y sin salir, tenga o no guía. */
export function canShipWithParent(order: Pick<MoraOrder, "status" | "meta">) {
  return order.status === "paid" && !ridesWithParent(order);
}

/** La venta ya tiene guía (o número) en algún tramo: sumar al paquete pide confirmar que no ha salido. */
export function hasAnyGuide(order: Pick<MoraOrder, "shipping" | "shipments">) {
  return [order.shipping, order.shipments?.sizer, order.shipments?.rings].some((leg) =>
    Boolean(leg?.hekaGuideId?.trim() || leg?.trackingNumber?.trim() || leg?.dropiOrderId?.trim()),
  );
}

/** Observación con la que nace la venta añadida. */
export function addonAutoNote(parentNumber: string) {
  return `Añadido a ${parentNumber}`;
}

/** Las observaciones escritas en la añadidura, sin la automática. */
export function addonOwnNotes(child: Pick<MoraOrder, "meta" | "notes">) {
  const auto = addonAutoNote(child.meta?.addonOf?.orderNumber ?? "");
  return (child.notes ?? "")
    .split("\n")
    .filter((line) => line.trim() !== auto)
    .join("\n")
    .trim();
}

/** Cancelado y la plata todavía no vuelve al cliente. */
export function refundDue(order: Pick<MoraOrder, "status" | "refund">) {
  return order.status === "cancelled" && Boolean(order.refund && order.refund.amountCop > 0 && !order.refund.settledAt);
}

type AddonView = Pick<MoraOrder, "id" | "status" | "meta" | "refund">;

/** Va en la caja de la original, pero la original ya avanzó y ella se quedó atrás. */
export function addonLagsParent(child: AddonView, parent: AddonView | undefined) {
  if (!parent || !ridesWithParent(child) || child.meta?.addonOf?.orderId !== parent.id) return false;
  if (parent.status === "in_transit") return child.status === "paid";
  if (parent.status === "delivered") return child.status !== "delivered" && child.status !== "cancelled";
  return false;
}

/**
 * Cómo se lista una venta: `order`, venta normal; `inside`, añadidura que solo se ve dentro de la
 * principal; `addon`, añadidura con tarjeta propia porque todavía pide atención.
 */
export function addonCardVisibility(child: AddonView, parent: AddonView | undefined): "order" | "addon" | "inside" {
  const link = child.meta?.addonOf;
  if (!link) return "order";
  if (!parent || parent.id !== link.orderId || parent.status === "cancelled" || refundDue(child)) return "addon";
  if (ridesWithParent(child)) return addonLagsParent(child, parent) ? "addon" : "inside";
  return child.status === "delivered" || child.status === "cancelled" ? "inside" : "addon";
}

type AddonNode = Pick<MoraOrder, "id" | "orderNumber" | "meta">;

/**
 * La venta principal de una añadidura, subiendo también por las añadiduras de añadiduras: la más alta
 * que esté cargada. Sin principal cargada, o con un ciclo en los datos, es ella misma.
 */
export function addonRoot<T extends AddonNode>(order: T, byId: ReadonlyMap<string, T>): T {
  const seen = new Set([order.id]);
  let current = order;
  for (;;) {
    const parent = byId.get(current.meta?.addonOf?.orderId ?? "");
    if (!parent) return current;
    if (seen.has(parent.id)) return order;
    seen.add(parent.id);
    current = parent;
  }
}

/** Número de la venta principal, para nombrar la añadidura; `""` si no es añadidura. */
export function addonRootNumber<T extends AddonNode>(order: T, byId: ReadonlyMap<string, T>) {
  const link = order.meta?.addonOf;
  if (!link) return "";
  const root = addonRoot(order, byId);
  if (root.id === order.id) return link.orderNumber;
  return root.meta?.addonOf?.orderNumber ?? root.orderNumber;
}

/** Cada venta con todas sus descendientes: hijas, hijas de las hijas, etc. */
export function addonDescendants<T extends AddonNode>(orders: T[]): Map<string, T[]> {
  const byId = new Map(orders.map((order) => [order.id, order]));
  const map = new Map<string, T[]>();
  for (const order of orders) {
    const seen = new Set([order.id]);
    let parentId = order.meta?.addonOf?.orderId;
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      map.set(parentId, [...(map.get(parentId) ?? []), order]);
      parentId = byId.get(parentId)?.meta?.addonOf?.orderId;
    }
  }
  return map;
}

/**
 * `addonCardVisibility` contando la cadena completa: solo queda `inside` si hay una principal viva que
 * la muestre.
 */
export function addonListVisibility<T extends AddonNode & AddonView>(
  order: T,
  byId: ReadonlyMap<string, T>,
): "order" | "addon" | "inside" {
  const link = order.meta?.addonOf;
  if (!link) return "order";
  const root = addonRoot(order, byId);
  if (root.id === order.id || root.status === "cancelled") return "addon";
  return addonCardVisibility(order, byId.get(link.orderId));
}

/**
 * Dónde va una añadidura, para su bloque en la tarjeta de `holderId` (una ascendiente suya).
 * `parent` es su venta inmediata.
 */
export function addonPlaceLabel(child: AddonView, holderId: string, parent: AddonView | undefined) {
  if (child.status === "cancelled") return "Cancelada";
  if (child.status === "delivered") return "Ya entregada";
  const link = child.meta?.addonOf;
  if (ridesWithParent(child)) {
    if (addonLagsParent(child, parent)) return "Quedó atrás";
    return link?.orderId === holderId ? "Va en la caja" : `Va en la caja de ${link?.orderNumber}`;
  }
  // La original se canceló cuando ya iba en camino: la pieza salió en esa caja.
  return link?.released && child.status === "in_transit" ? "Va en esa caja" : "Envío aparte";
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
