import { FieldValue } from "firebase-admin/firestore";
import { isAccessoryLine } from "@/commerce/lines";
import {
  BONUS_MAX_PER_LINE,
  bonusKey,
  orderEditBlocker,
  type OrderEditRequest,
} from "@/commerce/orderEdit";
import { COLLECTIONS } from "@/commerce/paths";
import { sizerSent } from "@/commerce/shipments";
import { commerceLineLabel, isSizePending } from "@/commerce/sizing";
import {
  availableUnits,
  cartLineKey,
  cartLinesError,
  inventoryLabel,
  lineToOrderItem,
  normalizeCartLine,
} from "@/commerce/sku";
import type { CartLine, InventoryDoc, MoraOrder, OrderItem } from "@/commerce/types";
import type { FinishId, ModelId } from "@/lib/catalog";
import { adminDb } from "@/lib/firebaseAdmin";
import { inventoryRef, seedInventoryIfNeeded } from "./inventory";
import { ensurePricing } from "./pricing";
import { serializeOrder } from "./orders";

type Actor = { uid: string; name?: string };

function fail(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}

function add(map: Map<string, number>, sku: string, qty: number) {
  if (!sku || qty <= 0) return;
  map.set(sku, (map.get(sku) ?? 0) + qty);
}

function cleanLine(raw: CartLine | undefined): CartLine {
  if (!raw || typeof raw !== "object") fail("Elige la pieza.");
  // Solo los campos de la línea: nada más del cliente llega al pedido.
  const line = normalizeCartLine({
    key: "",
    kind: raw.kind,
    modelId: raw.modelId,
    finishId: String(raw.finishId ?? ""),
    size: Math.round(Number(raw.size) || 0),
    sizing: raw.sizing === "kit" ? "kit" : "self",
    qty: 1,
  });
  const invalid = cartLinesError([line]);
  if (invalid) fail(invalid);
  return line;
}

/**
 * Arma los ítems nuevos y lo que se mueve del inventario. Puro: no lee ni escribe.
 * `take` sale del inventario, `back` vuelve.
 */
export function planOrderEdit(order: MoraOrder, body: OrderEditRequest) {
  const blocker = orderEditBlocker(order);
  if (blocker) fail(blocker, 409);

  const take = new Map<string, number>();
  const back = new Map<string, number>();
  const notes: string[] = [];
  const items: OrderItem[] = order.items.map((item) => ({ ...item }));
  // El medidor ya tuvo guía o viajó: los anillos son un tramo aparte y la pieza sigue «con medidor».
  const sizerLegUsed = sizerSent(order) || Boolean(order.shipments?.sizer?.hekaGuideId?.trim());
  let sized = false;

  // 1 · Cambios de pieza: misma cantidad y mismo precio cobrado.
  const swapped = new Set<number>();
  for (const swap of body.swaps ?? []) {
    const index = Number(swap?.index);
    const current = items[index];
    if (!Number.isInteger(index) || !current) fail("Esa pieza ya no está en el pedido.");
    if (swapped.has(index)) fail("Cambia cada pieza una sola vez.");
    swapped.add(index);
    const line = cleanLine(swap.line);
    const ring = !isAccessoryLine(line);
    // Talla por medidor solo si la pieza original también la esperaba.
    if (ring && isSizePending(line) && !isSizePending(current)) fail("Elige la talla del anillo nuevo.");
    let next: OrderItem = lineToOrderItem({ ...line, qty: current.qty });
    // Anillo que venía con medidor: igual que poner la talla desde el admin. Si el medidor ya
    // salió, la pieza sigue «con medidor» (talla puesta) para que toque crear la guía de anillos.
    if (ring && (current.sizing ?? "self") === "kit" && next.sizing !== "kit" && sizerLegUsed) {
      next = {
        ...next,
        sizing: "kit",
        key: cartLineKey(next.modelId as ModelId, next.finishId as FinishId, next.size, "kit"),
      };
    }
    if (ring && next.size && isSizePending(current)) {
      next = { ...next, sizedAt: Date.now() };
      sized = true;
    }
    if (ring && !next.sku && !isSizePending(next)) fail("Elige la talla del anillo nuevo.");
    const same = next.sku
      ? next.sku === current.sku
      : !current.sku && next.modelId === current.modelId && next.finishId === current.finishId;
    if (same) continue;
    const qty = Math.max(1, Math.round(current.qty));
    add(take, next.sku, qty);
    add(back, current.sku, qty);
    items[index] = {
      ...next,
      qty,
      unitPrice: current.unitPrice,
      ...(current.bonus ? { bonus: true, key: bonusKey(next.key) } : {}),
    };
    notes.push(`${commerceLineLabel({ ...current, qty: 1 })} → ${commerceLineLabel({ ...next, qty: 1 })}`);
  }

  // 2 · Obsequios que se quitan: vuelven al inventario.
  const removing = new Set<number>();
  for (const raw of body.removeBonus ?? []) {
    const index = Number(raw);
    const current = items[index];
    if (!Number.isInteger(index) || !current) fail("Ese obsequio ya no está en el pedido.");
    if (!current.bonus) fail("Solo se pueden quitar obsequios. Para la pieza vendida usa «Cambiar».");
    if (swapped.has(index)) fail("No cambies y quites el mismo obsequio a la vez.");
    removing.add(index);
    add(back, current.sku, Math.max(1, Math.round(current.qty)));
    notes.push(`sin obsequio ${commerceLineLabel(current)}`);
  }
  const kept = items.filter((_, index) => !removing.has(index));

  // 3 · Obsequios nuevos: salen del inventario, valor $0.
  for (const raw of body.addBonus ?? []) {
    const qty = Math.round(Number(raw?.qty) || 0);
    if (qty < 1) continue;
    if (qty > BONUS_MAX_PER_LINE) fail(`Máximo ${BONUS_MAX_PER_LINE} unidades por obsequio.`);
    const line = cleanLine(raw);
    const base = lineToOrderItem({ ...line, qty });
    if (!base.sku) fail("Elige la talla del anillo de obsequio.");
    const key = bonusKey(base.key);
    const same = kept.find((item) => item.key === key);
    if (same) {
      same.qty += qty;
      if (same.qty > BONUS_MAX_PER_LINE) fail(`Máximo ${BONUS_MAX_PER_LINE} unidades por obsequio.`);
    } else {
      kept.push({ ...base, key, qty, unitPrice: 0, bonus: true });
    }
    add(take, base.sku, qty);
    notes.push(`obsequio ${commerceLineLabel(base)}`);
  }

  if (notes.length === 0) fail("No hay cambios para guardar.");
  if (kept.length === 0) fail("El pedido no puede quedar sin piezas.");

  // Neto por referencia: lo que sale menos lo que vuelve.
  const net = new Map<string, number>();
  for (const [sku, qty] of take) net.set(sku, (net.get(sku) ?? 0) + qty);
  for (const [sku, qty] of back) net.set(sku, (net.get(sku) ?? 0) - qty);
  for (const [sku, qty] of net) if (qty === 0) net.delete(sku);

  return { items: kept, net, note: notes.join(" · "), sized };
}

/**
 * Guarda la edición y mueve el inventario en la misma transacción: o queda todo o nada.
 * El total cobrado, la factura y los pagos no cambian.
 */
export async function editOrderItems(input: {
  orderId: string;
  actor: Actor;
  body: OrderEditRequest;
}): Promise<MoraOrder> {
  await ensurePricing();
  const db = adminDb();
  await seedInventoryIfNeeded(db);
  const ref = db.collection(COLLECTIONS.orders).doc(input.orderId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) fail("Pedido no encontrado.", 404);
    const order = serializeOrder(snap.id, snap.data()!);
    const plan = planOrderEdit(order, input.body);

    const refs = [...plan.net.keys()].map((sku) => inventoryRef(db, sku));
    const stock = await Promise.all(refs.map((item) => tx.get(item)));
    stock.forEach((doc, index) => {
      const sku = refs[index].id;
      const need = plan.net.get(sku) ?? 0;
      if (need <= 0) return;
      const data = doc.data() as InventoryDoc | undefined;
      if (availableUnits(data?.units ?? 0, data?.reserved ?? 0) < need) {
        fail(`Sin stock suficiente para ${inventoryLabel(sku)}.`, 409);
      }
    });

    const now = Date.now();
    for (const [sku, qty] of plan.net) {
      tx.set(
        inventoryRef(db, sku),
        { sku, units: FieldValue.increment(-qty), updatedAt: now },
        { merge: true },
      );
    }

    const timeline = [
      ...order.timeline,
      {
        status: order.status,
        at: now,
        by: input.actor.uid,
        note: `Venta editada${input.actor.name ? ` por ${input.actor.name}` : ""}: ${plan.note}`.slice(0, 600),
      },
    ];
    // Antes de despachar, lo alistado ya no es lo que va en la caja.
    const beforeDispatch = order.status === "paid" || order.status === "sizer_transit";
    tx.set(
      ref,
      {
        items: plan.items,
        timeline,
        updatedAt: now,
        ...(beforeDispatch && order.alistar ? { alistar: FieldValue.delete() } : {}),
        // Con la talla nueva, los anillos se alistan desde cero (como al poner la talla).
        ...(beforeDispatch && plan.sized && order.enCurso ? { enCurso: FieldValue.delete() } : {}),
      },
      { merge: true },
    );
    const next: MoraOrder = { ...order, items: plan.items, timeline, updatedAt: now };
    if (beforeDispatch) {
      delete next.alistar;
      if (plan.sized) delete next.enCurso;
    }
    return next;
  });
}
