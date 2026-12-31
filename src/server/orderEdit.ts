import { FieldValue } from "firebase-admin/firestore";
import { addonRollsBack, ridesWithParent } from "@/commerce/addonSale";
import {
  allocateStock,
  hasBackorder,
  NO_STOCK_CODE,
  stockedItems,
  withoutBackorder,
} from "@/commerce/backorder";
import { isAccessoryLine } from "@/commerce/lines";
import {
  BONUS_MAX_PER_LINE,
  bonusKey,
  orderEditBlocker,
  samePiece,
  type OrderEditRequest,
} from "@/commerce/orderEdit";
import { COLLECTIONS } from "@/commerce/paths";
import { planShipFlow } from "@/commerce/shipFlow";
import { voidSizerGuide, voidsSizerGuide } from "@/commerce/shipReclass";
import { canSwapToSizer, sizerSent } from "@/commerce/shipments";
import { commerceLineLabel, isSizePending, orderHasSizer } from "@/commerce/sizing";
import { isSplitPackage } from "@/commerce/splitPackage";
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
import { followParentShipment, serializeOrder, sizerVoidWrite } from "./orders";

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
  const sizerLegUsed =
    sizerSent(order) ||
    Boolean(order.shipments?.sizer?.hekaGuideId?.trim() || order.shipments?.sizer?.trackingNumber?.trim());
  let sized = false;
  /** Algún anillo con talla pasa a esperar el medidor. */
  let unsized = false;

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
    // Talla por medidor: si la pieza original ya la esperaba, o si todavía no sale nada.
    const toSizer = ring && isSizePending(line) && !isSizePending(current);
    if (toSizer && !canSwapToSizer(order, current)) {
      fail("Elige la talla. Pasar a medidor solo se puede si no ha salido ni tiene guía, y no aplica a obsequios.");
    }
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
    } else if (ring && current.sizedAt && !isSizePending(current) && !isSizePending(next)) {
      // Cambiar de talla o de pieza no borra cuándo se eligió: el pedido no baja en «Por despachar».
      next = { ...next, sizedAt: current.sizedAt };
    }
    if (ring && !next.sku && !isSizePending(next)) fail("Elige la talla del anillo nuevo.");
    if (samePiece(current, next)) continue;
    if (toSizer) unsized = true;
    const qty = Math.max(1, Math.round(current.qty));
    add(take, next.sku, qty);
    for (const stocked of stockedItems([current])) add(back, stocked.sku, qty);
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
    for (const stocked of stockedItems([current])) add(back, stocked.sku, Math.max(1, Math.round(stocked.qty)));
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

  return { items: kept, net, note: notes.join(" · "), sized, unsized };
}

/**
 * Guarda la edición y mueve el inventario en la misma transacción: o queda todo o nada.
 * El total cobrado, la factura y los pagos no cambian.
 */
export async function editOrderItems(input: {
  orderId: string;
  actor: Actor;
  body: OrderEditRequest;
  /** La ruta solo lo pasa para el founder. */
  allowBackorder?: boolean;
}): Promise<MoraOrder> {
  await ensurePricing();
  const db = adminDb();
  await seedInventoryIfNeeded(db);
  const ref = db.collection(COLLECTIONS.orders).doc(input.orderId);

  const saved = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) fail("Pedido no encontrado.", 404);
    const order = serializeOrder(snap.id, snap.data()!);
    if (isSplitPackage(order)) {
      fail(
        "Este pedido se repartió en dos paquetes: no se cambian piezas ni el envío. Si ninguno tiene guía, vuelve a juntarlos.",
        409,
      );
    }
    const body = input.body;
    const shipFlow = body.shipFlow;
    if (shipFlow && ridesWithParent(order)) {
      fail(`Va con el envío de ${order.meta?.addonOf?.orderNumber}: corrige el envío desde esa venta.`, 409);
    }
    const hasEdits =
      (body.swaps?.length ?? 0) > 0 || (body.addBonus?.length ?? 0) > 0 || (body.removeBonus?.length ?? 0) > 0;
    const now = Date.now();

    // Con `shipFlow`, primero los cambios de pieza (si hay) y luego el envío sobre esos ítems.
    // Sin cambios de pieza no se llama a `planOrderEdit` (exige al menos una nota).
    let items = order.items;
    let net = new Map<string, number>();
    let notes: string[] = [];
    let sized = false;
    let unsized = false;
    let removed: number[] = [];
    if (hasEdits || !shipFlow) {
      const edit = planOrderEdit(order, body);
      items = edit.items;
      net = edit.net;
      notes = [edit.note];
      sized = edit.sized;
      unsized = edit.unsized;
      removed = (body.removeBonus ?? []).map(Number);
    } else {
      const blocker = orderEditBlocker(order);
      if (blocker) fail(blocker, 409);
    }

    // Sin `shipFlow` explícito: si la talla llega a un pedido con guía de medidor que aún no salió,
    // esa guía se descarta. Si viene `shipFlow`, manda ese.
    const voided = !shipFlow && voidsSizerGuide(order, items, sized) ? voidSizerGuide(order, items) : null;
    if (voided) {
      items = voided.items;
      notes.push(voided.note);
    }
    const flow = shipFlow
      ? planShipFlow(
          { ...order, items },
          {
            ...shipFlow,
            // `index` llega según el pedido guardado; al quitar obsequios las posiciones corren.
            sizes: (Array.isArray(shipFlow.sizes) ? shipFlow.sizes : [])
              .filter((entry) => entry && !removed.includes(Number(entry.index)))
              .map((entry) => ({
                ...entry,
                index: Number(entry.index) - removed.filter((gone) => gone < Number(entry.index)).length,
              })),
          },
          now,
          orderHasSizer(order.items),
        )
      : null;
    if (flow) {
      items = flow.items;
      notes.push(flow.note);
      sized = sized || flow.sized;
      for (const [sku, qty] of flow.net) net.set(sku, (net.get(sku) ?? 0) + qty);
      for (const [sku, qty] of net) if (qty === 0) net.delete(sku);
    }
    const plan = { items, net, note: notes.join(" · "), sized };

    // Hijas que van en esta caja: si el pedido deja de ir en camino, vuelven con él.
    const childSnaps =
      flow && order.status === "in_transit"
        ? await Promise.all(
            (order.meta?.addonOrderIds ?? []).map((id) => tx.get(db.collection(COLLECTIONS.orders).doc(id))),
          )
        : [];
    const rollingBack = childSnaps.flatMap((doc) => {
      if (!flow || !doc.exists) return [];
      const child = serializeOrder(doc.id, doc.data()!);
      return addonRollsBack(child, order.id, order.status, flow.status) ? [{ ref: doc.ref, child }] : [];
    });

    const refs = [...plan.net.keys()].map((sku) => inventoryRef(db, sku));
    const stock = await Promise.all(refs.map((item) => tx.get(item)));
    const free = new Map(
      stock.map((doc, index) => {
        const data = doc.data() as InventoryDoc | undefined;
        return [refs[index].id, availableUnits(data?.units ?? 0, data?.reserved ?? 0)] as const;
      }),
    );
    // Líneas que estrenan referencia y se pueden reservar. Las que sobreviven conservan su orden.
    const originals = order.items.filter((_, index) => !removed.includes(index));
    const candidates = plan.items.flatMap((item, index) =>
      index < originals.length && !item.bonus && !isAccessoryLine(item) && item.sku && item.sku !== originals[index].sku
        ? [index]
        : [],
    );
    const allocation = allocateStock(plan.items, candidates, plan.net, free);
    if (allocation.short) {
      // Solo pedidos pagados que siguen por despachar.
      const paid = (status: MoraOrder["status"]) => status === "paid" || status === "sizer_transit";
      const reservable = allocation.resolvable && paid(order.status) && paid(flow?.status ?? order.status);
      if (!reservable || !input.allowBackorder) {
        throw Object.assign(new Error(`Sin stock suficiente para ${inventoryLabel(allocation.short)}.`), {
          status: 409,
          ...(reservable ? { code: NO_STOCK_CODE } : {}),
        });
      }
    }
    // Cambiar de referencia quita la marca vieja; la que no cupo estrena la suya.
    const changed = new Set(candidates);
    plan.items = plan.items.map((item, index) => {
      if (!changed.has(index)) return item;
      return allocation.reserved.includes(index)
        ? { ...item, backorder: { at: now, by: input.actor.uid } }
        : withoutBackorder(item);
    });
    plan.net = allocation.net;
    if (allocation.reserved.length) plan.note += " · talla reservada (sin stock)";
    const backorder = hasBackorder(plan.items);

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
        status: flow?.status ?? order.status,
        at: now,
        by: input.actor.uid,
        note: `Venta editada${input.actor.name ? ` por ${input.actor.name}` : ""}: ${plan.note}`.slice(0, 600),
      },
    ];
    // Antes de despachar, lo alistado ya no es lo que va en la caja.
    const beforeDispatch = order.status === "paid" || order.status === "sizer_transit";
    // Cambiar piezas u obsequios cambia la caja. Corregir solo el envío no, salvo talla → medidor:
    // ahí el paquete que sale es otro (el medidor), así que se alista desde cero aunque ya fuera en camino.
    const dropMarks = flow
      ? shipFlow?.to === "sizer" || (hasEdits && beforeDispatch)
      : beforeDispatch;
    // Sin corrección de envío, el en curso solo se borra al poner la talla por primera vez
    // o al pasar un anillo a medidor.
    const dropEnCurso = flow ? dropMarks : beforeDispatch && (plan.sized || unsized);
    const del = FieldValue.delete();
    // `update` (no `set` con merge): `shipments` se reemplaza entero y el tramo viejo desaparece.
    const patch: Record<string, unknown> = {
      items: plan.items,
      timeline,
      updatedAt: now,
      ...(backorder ? { "meta.backorder": true } : order.meta?.backorder ? { "meta.backorder": del } : {}),
      ...(dropMarks && order.alistar ? { alistar: del } : {}),
      ...(dropEnCurso && order.enCurso ? { enCurso: del } : {}),
    };
    if (flow) {
      patch.status = flow.status;
      patch.shipments = flow.shipments;
      // Solo los campos que el plan trae: lo que no viene (p. ej. la transportadora) se conserva.
      for (const [field, value] of Object.entries(flow.shipping)) {
        if (value !== undefined) patch[`shipping.${field}`] = value;
      }
      if (flow.shipCorrected) patch["meta.shipCorrected"] = true;
      patch.dispatchedAt = flow.dispatchedAt === null ? del : flow.dispatchedAt;
      patch.deliveredAt = flow.deliveredAt === null ? del : flow.deliveredAt;
      for (const key of flow.clearEmails) patch[`emails.${key}`] = del;
    }
    const voidWrite = voided ? sizerVoidWrite(order, voided) : null;
    tx.update(ref, { ...patch, ...voidWrite?.patch });
    for (const { ref: childRef, child } of rollingBack) {
      tx.update(childRef, {
        status: "paid",
        updatedAt: now,
        dispatchedAt: del,
        "emails.dispatchedSentAt": del,
        timeline: [
          ...child.timeline,
          {
            status: "paid",
            at: now,
            by: input.actor.uid,
            note: `${order.orderNumber} ya no va en camino: esta pieza vuelve con ese envío`,
          },
        ],
      });
    }

    const next: MoraOrder = { ...order, ...voidWrite?.next, items: plan.items, timeline, updatedAt: now };
    if (dropMarks) delete next.alistar;
    if (dropEnCurso) delete next.enCurso;
    const nextMeta = () => {
      const meta = { ...next.meta };
      if (backorder) meta.backorder = true;
      else delete meta.backorder;
      return meta;
    };
    if (flow) {
      next.status = flow.status;
      next.shipments = flow.shipments;
      next.shipping = { ...order.shipping };
      for (const [field, value] of Object.entries(flow.shipping)) {
        if (value !== undefined) (next.shipping as Record<string, unknown>)[field] = value;
      }
      if (flow.shipCorrected) next.meta = { ...next.meta, shipCorrected: true };
      if (flow.dispatchedAt === null) delete next.dispatchedAt;
      else next.dispatchedAt = flow.dispatchedAt;
      if (flow.deliveredAt === null) delete next.deliveredAt;
      else next.deliveredAt = flow.deliveredAt;
      if (order.emails) {
        next.emails = { ...order.emails };
        for (const key of flow.clearEmails) delete next.emails[key];
      }
    }
    if (backorder || order.meta?.backorder) next.meta = nextMeta();
    return next;
  });
  // Corregir el envío puede dejar el pedido en camino o entregado: las hijas van con él.
  if (input.body.shipFlow) await followParentShipment(saved, saved.status, input.actor.uid);
  return saved;
}
