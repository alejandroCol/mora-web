import { randomBytes } from "node:crypto";
import { giftReceiptRings, type GiftReceiptRing } from "@/commerce/giftReceipt";
import { COLLECTIONS } from "@/commerce/paths";
import type { MoraOrder } from "@/commerce/types";
import { adminDb } from "@/lib/firebaseAdmin";

/** 24 bytes al azar en base64url: 32 caracteres, no se adivina. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;

function unavailable() {
  return Object.assign(new Error("Este regalo no está disponible."), { status: 404 });
}

/**
 * Token del comprobante de regalo de un pedido; lo crea la primera vez. No toca `updatedAt`:
 * pedir el enlace no es un cambio en la venta.
 */
export async function ensureGiftReceiptToken(orderId: string) {
  const db = adminDb();
  const orderDoc = db.collection(COLLECTIONS.orders).doc(orderId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(orderDoc);
    const order = snap.data() as MoraOrder | undefined;
    if (!order || giftReceiptRings(order).length === 0) throw unavailable();
    if (order.giftToken) return order.giftToken;
    const token = randomBytes(24).toString("base64url");
    tx.update(orderDoc, { giftToken: token });
    tx.create(db.collection(COLLECTIONS.giftLinks).doc(token), { orderId, createdAt: Date.now() });
    return token;
  });
}

/** Lo único que sale a la página pública: qué anillo es y si ya se entregó. */
export async function resolveGiftReceipt(
  token: string,
  index: number,
): Promise<(GiftReceiptRing & { delivered: boolean }) | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const db = adminDb();
  const link = await db.collection(COLLECTIONS.giftLinks).doc(token).get();
  const orderId = (link.data() as { orderId?: string } | undefined)?.orderId;
  if (!orderId) return null;
  const snap = await db.collection(COLLECTIONS.orders).doc(orderId).get();
  const order = snap.data() as MoraOrder | undefined;
  if (!order || order.giftToken !== token) return null;
  const rings = giftReceiptRings(order);
  const ring = rings[index] ?? rings[0];
  if (!ring) return null;
  return { modelId: ring.modelId, finishId: ring.finishId, delivered: order.status === "delivered" };
}
