import { FieldValue } from "firebase-admin/firestore";
import { UNATTACHED_GUIDE_MARK } from "@/commerce/addressChange";
import { extraGuideRef } from "@/commerce/extraGuide";
import { COLLECTIONS } from "@/commerce/paths";
import { guideKindFor } from "@/commerce/shipments";
import { buildSplitChild, hasRingsGuide, planSplit, rejoinBlocker, splitOrderNumbers } from "@/commerce/splitPackage";
import type { MoraOrder } from "@/commerce/types";
import { adminDb } from "@/lib/firebaseAdmin";
import { serializeOrder } from "./orders";

function fail(message: string, status = 409): never {
  throw Object.assign(new Error(message), { status });
}

/**
 * Separa lo que no va en esta guía a un pedido hermano. Devuelve null si no hay nada que separar
 * (va todo) o si los anillos ya tienen guía u orden (reintento: no se divide otra vez).
 * Se llama con la reserva de guía puesta (`withGuideLock`).
 */
export async function splitOrderPackage(orderId: string, selection: unknown, by: string): Promise<MoraOrder | null> {
  const db = adminDb();
  const orders = db.collection(COLLECTIONS.orders);
  const numbers = db.collection(COLLECTIONS.orderNumbers);
  const ref = orders.doc(orderId);
  const childRef = orders.doc();

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) fail("Pedido no encontrado.", 404);
    const order = serializeOrder(snap.id, snap.data()!);
    if (hasRingsGuide(order)) return null;
    const units = planSplit(order, selection);
    if (!units.length) return null;
    if (guideKindFor(order) !== "rings") fail("Los paquetes se separan al crear la guía de los anillos.");

    let orderNumber = "";
    for (const candidate of splitOrderNumbers(order.orderNumber)) {
      if ((await tx.get(numbers.doc(candidate))).exists) continue;
      orderNumber = candidate;
      break;
    }
    if (!orderNumber) fail("Este pedido ya no admite más paquetes aparte.");

    const now = Date.now();
    const child = buildSplitChild(order, units, { id: childRef.id, orderNumber, by, now });
    tx.create(childRef, child);
    tx.create(numbers.doc(orderNumber), { orderId: childRef.id, createdAt: now });
    tx.update(ref, {
      "meta.splitOut": [...(order.meta?.splitOut ?? []), { childId: childRef.id, childNumber: orderNumber, units }],
      // Cambia la caja: hay que alistarla otra vez.
      alistar: FieldValue.delete(),
      updatedAt: now,
      timeline: [
        ...order.timeline,
        { status: order.status, at: now, by, note: `Paquete aparte ${orderNumber}: queda por despachar` },
      ],
    });
    return child;
  });
}

/**
 * Vuelve a juntar un paquete aparte con su pedido y borra el hermano. Solo si ninguno de los dos
 * tiene guía ni ha salido. `auto`: deshacer tras un error antes de llamar a la transportadora.
 */
export async function rejoinOrderPackage(input: { childId: string; by: string; auto?: boolean }): Promise<MoraOrder> {
  const db = adminDb();
  const orders = db.collection(COLLECTIONS.orders);
  const childRef = orders.doc(input.childId);

  return db.runTransaction(async (tx) => {
    const childSnap = await tx.get(childRef);
    if (!childSnap.exists) fail("Paquete no encontrado.", 404);
    const child = serializeOrder(childSnap.id, childSnap.data()!);
    const parentId = child.meta?.splitFrom?.orderId;
    if (!parentId) fail("Ese pedido no es un paquete aparte.");
    const parentRef = orders.doc(parentId);
    const parentSnap = await tx.get(parentRef);
    if (!parentSnap.exists) fail("Pedido no encontrado.", 404);
    const parent = serializeOrder(parentSnap.id, parentSnap.data()!);
    const now = Date.now();
    const blocker = rejoinBlocker(parent, child, now, input.auto);
    if (blocker) fail(blocker);

    const splitOut = (parent.meta?.splitOut ?? []).filter((part) => part.childId !== child.id);
    // Lo que haya que anular a mano no se puede perder con el hermano.
    const discarded = child.discardedGuides ?? [];
    const orphans = child.timeline.filter((event) => event.note?.includes(UNATTACHED_GUIDE_MARK));
    // Las guías extra ya descartadas también quedan anotadas en la venta.
    const voided = (child.extraGuides ?? [])
      .filter((guide) => guide.providerOrderId || guide.number)
      .map((guide) => ({
        status: parent.status,
        at: now,
        by: input.by,
        note: `${child.orderNumber}: guía extra ${extraGuideRef(guide)} descartada, confirma que quedó anulada`,
      }));
    const timeline = [
      ...parent.timeline,
      ...orphans,
      ...voided,
      {
        status: parent.status,
        at: now,
        by: input.by,
        note: `${child.orderNumber} se volvió a juntar con este envío`,
      },
    ];
    const discardedGuides = [...(parent.discardedGuides ?? []), ...discarded];

    tx.delete(childRef);
    // A mano el número queda quemado (Dropi no repite referencias): la próxima división toma la
    // letra siguiente. Solo el deshacer automático, antes de llamar a nadie, lo libera.
    if (input.auto && !discarded.length && !orphans.length && !child.extraGuides?.length) {
      tx.delete(db.collection(COLLECTIONS.orderNumbers).doc(child.orderNumber));
    }
    tx.update(parentRef, {
      "meta.splitOut": splitOut.length ? splitOut : FieldValue.delete(),
      alistar: FieldValue.delete(),
      ...(discarded.length ? { discardedGuides } : {}),
      timeline,
      updatedAt: now,
    });

    const meta: NonNullable<MoraOrder["meta"]> = { ...parent.meta, splitOut };
    const next: MoraOrder = {
      ...parent,
      meta,
      ...(discarded.length ? { discardedGuides } : {}),
      timeline,
      updatedAt: now,
    };
    if (!splitOut.length) delete meta.splitOut;
    delete next.alistar;
    return next;
  });
}
