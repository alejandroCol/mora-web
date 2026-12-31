import { FieldValue } from "firebase-admin/firestore";
import {
  backorderCoverage,
  backorderRows,
  hasBackorder,
  planCover,
  withoutBackorder,
} from "@/commerce/backorder";
import { COLLECTIONS } from "@/commerce/paths";
import { availableUnits, inventoryLabel } from "@/commerce/sku";
import type { BackorderSummary, InventoryDoc, MoraOrder } from "@/commerce/types";
import { adminDb } from "@/lib/firebaseAdmin";
import { inventoryRef, listInventory, seedInventoryIfNeeded } from "./inventory";
import { serializeOrder } from "./orders";

type Actor = { uid: string; name?: string };

function withBackorder() {
  return adminDb().collection(COLLECTIONS.orders).where("meta.backorder", "==", true);
}

function freeBySku(inventory: InventoryDoc[]) {
  return new Map(inventory.map((row) => [row.sku, availableUnits(row.units ?? 0, row.reserved ?? 0)]));
}

/** Las reservas vivas y cuántas se pueden cubrir con el stock libre. */
export async function listBackorders(inventory?: InventoryDoc[]): Promise<BackorderSummary> {
  const [snap, stock] = await Promise.all([withBackorder().get(), inventory ?? listInventory()]);
  const rows = backorderRows(
    snap.docs.map((doc) => serializeOrder(doc.id, doc.data())),
    inventoryLabel,
  );
  return { rows, bySku: backorderCoverage(rows, freeBySku(stock)) };
}

/**
 * Cubre las reservas de un sku con el stock libre, de la más antigua a la más nueva y solo líneas
 * completas. Todo en una transacción: descuenta unidades, quita la marca y lo anota en la venta.
 */
export async function coverBackorders(input: { sku: string; actor: Actor }) {
  const db = adminDb();
  await seedInventoryIfNeeded(db);
  const orders = db.collection(COLLECTIONS.orders);
  const stockRef = inventoryRef(db, input.sku);

  return db.runTransaction(async (tx) => {
    const [snap, stockSnap] = await Promise.all([tx.get(withBackorder()), tx.get(stockRef)]);
    const live = snap.docs.map((doc) => serializeOrder(doc.id, doc.data()));
    const stock = stockSnap.data() as InventoryDoc | undefined;
    const fits = planCover(
      backorderRows(live, inventoryLabel),
      input.sku,
      availableUnits(stock?.units ?? 0, stock?.reserved ?? 0),
    );
    const covered = fits.reduce((sum, row) => sum + row.qty, 0);
    const byOrder = new Map<string, number[]>();
    for (const row of fits) byOrder.set(row.orderId, [...(byOrder.get(row.orderId) ?? []), row.itemIndex]);
    const targets = live.filter((order) => byOrder.has(order.id));

    // Lecturas antes de escribir: los paquetes aparte copian la marca solo para mostrarla.
    const children = await Promise.all(
      targets.flatMap((order) =>
        (order.meta?.splitOut ?? []).map(async (part) => ({
          parentId: order.id,
          part,
          snap: await tx.get(orders.doc(part.childId)),
        })),
      ),
    );

    const now = Date.now();
    for (const order of targets) {
      const indices = byOrder.get(order.id)!;
      const items = order.items.map((item, index) => (indices.includes(index) ? withoutBackorder(item) : item));
      const units = indices.reduce((sum, index) => sum + Math.max(1, Math.round(order.items[index].qty)), 0);
      const timeline: MoraOrder["timeline"] = [
        ...order.timeline,
        {
          status: order.status,
          at: now,
          by: input.actor.uid,
          note: `Talla reservada cubierta${input.actor.name ? ` por ${input.actor.name}` : ""}: ${units} × ${inventoryLabel(input.sku)}`,
        },
      ];
      tx.update(orders.doc(order.id), {
        items,
        timeline,
        updatedAt: now,
        "meta.backorder": hasBackorder(items) ? true : FieldValue.delete(),
      });
    }
    for (const { parentId, part, snap: childSnap } of children) {
      if (!childSnap.exists) continue;
      const child = serializeOrder(childSnap.id, childSnap.data()!);
      const indices = byOrder.get(parentId)!;
      // La línea i del hermano es `part.units[i]` del original.
      const items = child.items.map((item, i) => {
        const unit = part.units[i];
        return unit && unit.sku === input.sku && item.sku === input.sku && indices.includes(unit.index)
          ? withoutBackorder(item)
          : item;
      });
      if (items.some((item, i) => item !== child.items[i])) {
        tx.update(orders.doc(child.id), { items, updatedAt: now });
      }
    }
    if (covered) {
      tx.set(stockRef, { units: FieldValue.increment(-covered), updatedAt: now }, { merge: true });
    }
    return { covered, orderNumbers: [...new Set(fits.map((row) => row.orderNumber))] };
  });
}
