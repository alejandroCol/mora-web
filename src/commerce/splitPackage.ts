import type { MoraOrder, OrderItem, ShippingSnapshot, SplitUnit } from "./types";

/**
 * Guía parcial de un pedido con dos o más anillos: lo que no va en esta guía pasa a un «paquete
 * aparte», un pedido hermano (`meta.splitFrom`) en cero que queda por despachar con su propia guía.
 * El original no cambia sus `items` (factura, inventario, reembolso y estadísticas siguen igual):
 * solo anota en `meta.splitOut` qué unidades van aparte.
 *
 * Puro y sin importaciones de ejecución: lo prueba `node:test` y lo usan servidor y panel.
 */

/** Unidades de anillo que van en ESTA guía; `index` es la posición en `order.items`. */
export type PackageSelection = { index: number; qty: number };

function fail(message: string, status = 409): never {
  throw Object.assign(new Error(message), { status });
}

/** Anillo que se puede repartir: ni case, ni combo, ni obsequio (esos van en el primer paquete). */
export function isSplittableLine(item: Pick<OrderItem, "kind" | "modelId" | "bonus">) {
  return !item.bonus && !["case", "combo"].includes(item.kind ?? "") && !["case", "combo"].includes(item.modelId);
}

/** El pedido es un paquete aparte o tiene uno. */
export function isSplitPackage(order: Pick<MoraOrder, "meta">) {
  return Boolean(order.meta?.splitFrom || order.meta?.splitOut?.length);
}

/** Lo que va en la caja de este pedido: sus ítems menos lo que salió a paquetes aparte. */
export function packageItems(order: Pick<MoraOrder, "items" | "meta">): OrderItem[] {
  const out = new Map<number, number>();
  for (const part of order.meta?.splitOut ?? []) {
    for (const unit of part.units) {
      if ((order.items[unit.index]?.sku ?? null) !== unit.sku) {
        fail(`El paquete aparte ${part.childNumber} ya no coincide con las piezas del pedido. Revísalo.`);
      }
      out.set(unit.index, (out.get(unit.index) ?? 0) + unit.qty);
    }
  }
  if (!out.size) return order.items;
  return order.items.flatMap((item, index) => {
    const qty = item.qty - (out.get(index) ?? 0);
    if (qty < 0) fail("El paquete aparte tiene más unidades que el pedido. Revísalo.");
    return qty > 0 ? [{ ...item, qty }] : [];
  });
}

/** Unidades de anillo repartibles que quedan en esta caja, por posición en `order.items`. */
export function packageRingUnits(order: Pick<MoraOrder, "items" | "meta">): PackageSelection[] {
  const taken = new Map<number, number>();
  for (const part of order.meta?.splitOut ?? []) {
    for (const unit of part.units) taken.set(unit.index, (taken.get(unit.index) ?? 0) + unit.qty);
  }
  packageItems(order);
  return order.items.flatMap((item, index) => {
    const qty = Math.round(item.qty) - (taken.get(index) ?? 0);
    return qty > 0 && isSplittableLine(item) ? [{ index, qty }] : [];
  });
}

/** Valor de la mercancía que se declara: con división, lo que va en esta caja; sin ella, el subtotal. */
export function declaredGoodsCop(order: Pick<MoraOrder, "items" | "meta" | "totals">) {
  if (!isSplitPackage(order)) return order.totals.subtotal;
  return packageItems(order).reduce((sum, item) => sum + item.unitPrice * item.qty, 0);
}

function has(value: string | undefined) {
  return Boolean(value?.trim());
}

function legHasGuide(leg: Pick<ShippingSnapshot, "trackingNumber" | "hekaGuideId" | "dropiOrderId"> | undefined) {
  return has(leg?.trackingNumber) || has(leg?.hekaGuideId) || has(leg?.dropiOrderId);
}

/** Los anillos ya tienen guía u orden de envío. Con medidor, `shipping` puede traer la del medidor. */
export function hasRingsGuide(order: Pick<MoraOrder, "items" | "shipping" | "shipments">) {
  if (legHasGuide(order.shipments?.rings)) return true;
  const hasSizer = order.items.some((item) => (item.sizing ?? "self") === "kit");
  return !hasSizer && legHasGuide(order.shipping);
}

/**
 * Por qué no se puede repartir este pedido en dos guías, o null. Además, el tramo por guiar tiene
 * que ser el de los anillos (`guideKindFor(order) === "rings"`).
 */
export function splitBlocker(order: MoraOrder): string | null {
  if (order.meta?.splitFrom) return "Este ya es un paquete aparte: va completo.";
  if (order.meta?.warranty) return "Una garantía va en un solo paquete.";
  if (order.meta?.addonOf?.withShipment) return "Va con el envío de otra venta.";
  if (order.status !== "paid" && order.status !== "sizer_transit") return "Solo se reparte un pedido por despachar.";
  if (order.items.some((item) => (item.sizing ?? "self") === "kit" && !item.size)) return "Falta la talla.";
  if (hasRingsGuide(order)) return "Los anillos ya tienen guía.";
  if (packageRingUnits(order).reduce((sum, unit) => sum + unit.qty, 0) < 2) {
    return "Se necesitan al menos dos anillos para separar paquetes.";
  }
  return null;
}

/**
 * Valida la selección (lo que va en esta guía) y devuelve lo que queda aparte. Vacío = va todo,
 * no hay división.
 */
export function planSplit(order: MoraOrder, selection: unknown): SplitUnit[] {
  if (!Array.isArray(selection) || selection.length === 0) fail("Elige al menos un anillo para esta guía.", 400);
  const available = packageRingUnits(order);
  const picked = new Map<number, number>();
  for (const raw of selection as Partial<PackageSelection>[]) {
    const index = raw?.index;
    const qty = raw?.qty;
    if (!Number.isInteger(index) || !Number.isInteger(qty) || (qty as number) < 1) {
      fail("La selección de anillos no es válida.", 400);
    }
    if (picked.has(index as number)) fail("Hay un anillo repetido en la selección.", 400);
    const unit = available.find((row) => row.index === index);
    if (!unit) fail("Ese anillo no está en este paquete. Actualiza.");
    if ((qty as number) > unit.qty) fail("Hay más unidades de las que quedan en este paquete. Actualiza.");
    picked.set(index as number, qty as number);
  }
  const out = available.flatMap(({ index, qty }) => {
    const rest = qty - (picked.get(index) ?? 0);
    return rest > 0 ? [{ index, qty: rest, sku: order.items[index].sku }] : [];
  });
  if (out.length) {
    const blocker = splitBlocker(order);
    if (blocker) fail(blocker);
  }
  return out;
}

/** El pedido como quedaría con esa selección, solo en memoria: para cotizar. */
export function projectPackage(order: MoraOrder, selection: unknown): MoraOrder {
  const units = planSplit(order, selection);
  if (!units.length) return order;
  return {
    ...order,
    meta: { ...order.meta, splitOut: [...(order.meta?.splitOut ?? []), { childId: "", childNumber: "", units }] },
  };
}

/** `MORA-12` → `MORA-12-B`, `MORA-12-C`… Candidatos en orden. */
export function splitOrderNumbers(orderNumber: string) {
  return Array.from("BCDEFGHIJKLMNOPQRSTUVWXYZ", (letter) => `${orderNumber}-${letter}`);
}

/**
 * El pedido hermano. Lista blanca: nada de guías, tramos, correos, factura, historial, etiquetas,
 * seguimiento ni atribución del original.
 */
export function buildSplitChild(
  order: MoraOrder,
  units: SplitUnit[],
  input: { id: string; orderNumber: string; by: string; now: number },
): MoraOrder {
  const { departamento, ciudad, direccion, referencia, fuente, deliveryEstimate } = order.shipping;
  const items = units.map(({ index, qty }) => {
    const item = { ...order.items[index], qty, sizing: "self" as const };
    delete item.sizedAt;
    return item;
  });
  // El regalo sigue rotulado como regalo; sigue sin ser venta, como todo paquete aparte.
  const gift = order.meta?.gift === true;
  return {
    id: input.id,
    orderNumber: input.orderNumber,
    status: "paid",
    channel: order.channel,
    payment: { method: order.payment.method, status: order.payment.status, ...(gift ? { reference: "Regalo" } : {}) },
    customer: { ...order.customer },
    shipping: {
      departamento,
      ciudad,
      direccion,
      envioCop: 0,
      fuente,
      ...(referencia ? { referencia } : {}),
      ...(deliveryEstimate ? { deliveryEstimate } : {}),
    },
    items,
    totals: { subtotal: 0, shipping: 0, discount: 0, total: 0 },
    ...(order.notes ? { notes: order.notes } : {}),
    ...(order.conversationId ? { conversationId: order.conversationId } : {}),
    timeline: [{ status: "paid", at: input.now, by: input.by, note: `Paquete aparte de ${order.orderNumber}` }],
    meta: { splitFrom: { orderId: order.id, orderNumber: order.orderNumber }, ...(gift ? { gift: true } : {}) },
    createdAt: input.now,
    updatedAt: input.now,
    paidAt: order.paidAt ?? input.now,
    createdBy: input.by,
  };
}

/**
 * Aviso para los correos del cliente. `siblings`: los paquetes aparte de `order`. No se nombran los
 * entregados ni los cancelados, y solo se promete aviso de los que todavía no salen.
 */
export function splitNotice(
  order: Pick<MoraOrder, "meta">,
  siblings: Pick<MoraOrder, "orderNumber" | "status">[] = [],
) {
  const from = order.meta?.splitFrom;
  if (from) return `Este paquete es parte de tu pedido ${from.orderNumber}.`;
  const rest = (statuses: MoraOrder["status"][]) =>
    siblings.filter((sibling) => statuses.includes(sibling.status)).map((sibling) => sibling.orderNumber);
  const sentence = (numbers: string[]) =>
    `El resto de tu pedido viaja en otro paquete (${numbers.join(", ")}).`;
  const waiting = rest(["paid", "sizer_transit"]);
  const departed = rest(["in_transit"]);
  return [
    ...(waiting.length ? [`${sentence(waiting)} Te avisamos cuando salga.`] : []),
    ...(departed.length ? [sentence(departed)] : []),
  ].join(" ");
}

/**
 * Por qué el paquete aparte ya no se puede volver a juntar, o null. `ownLock`: quien pregunta es
 * quien tiene la reserva de guía del original (deshacer tras un error).
 */
export function rejoinBlocker(
  parent: MoraOrder,
  child: MoraOrder,
  now: number,
  ownLock = false,
): string | null {
  if (child.meta?.splitFrom?.orderId !== parent.id) return "Ese paquete no es de este pedido.";
  if (child.status !== "paid") return `${child.orderNumber} ya salió o está cancelado.`;
  if ([child.shipping, child.shipments?.sizer, child.shipments?.rings].some(legHasGuide)) {
    return `${child.orderNumber} ya tiene guía.`;
  }
  if (child.extraGuides?.some((guide) => guide.state !== "discarded")) {
    return `${child.orderNumber} tiene guías extra: descártalas primero.`;
  }
  if ((child.guideLock?.until ?? 0) > now) return `Se está creando la guía de ${child.orderNumber}.`;
  if (parent.status !== "paid" && parent.status !== "sizer_transit") {
    return `${parent.orderNumber} ya salió o está cancelado.`;
  }
  if (hasRingsGuide(parent)) return `${parent.orderNumber} ya tiene guía para menos anillos.`;
  if (!ownLock && (parent.guideLock?.until ?? 0) > now) return `Se está creando la guía de ${parent.orderNumber}.`;
  return null;
}
