import { giftReceiptPath, giftReceiptRings } from "@/commerce/giftReceipt";
import { ensureGiftReceiptToken } from "@/server/giftReceipt";
import { getOrderByNumber } from "@/server/orders";

const UNAVAILABLE = "Este regalo no está disponible.";

/** Enlace del comprobante de regalo, desde «Tu pedido». El token se crea al pedirlo. */
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { orderNumber?: string; a?: number };
    const orderNumber = body.orderNumber?.trim().toUpperCase() ?? "";
    const order = orderNumber ? await getOrderByNumber(orderNumber) : null;
    if (!order || giftReceiptRings(order).length === 0) {
      return Response.json({ ok: false, error: UNAVAILABLE }, { status: 404 });
    }
    const index = Number.isInteger(body.a) ? Number(body.a) : 0;
    const token = await ensureGiftReceiptToken(order.id);
    return Response.json({ ok: true, path: giftReceiptPath(token, index) });
  } catch (error) {
    console.error("[gift receipt]", error);
    return Response.json(
      { ok: false, error: "No pudimos abrir el comprobante. Inténtalo otra vez." },
      { status: 500 },
    );
  }
}
