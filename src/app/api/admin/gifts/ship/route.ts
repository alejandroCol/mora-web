import type { GiftShipRequest } from "@/commerce/gifts";
import { jsonError, requirePermission } from "@/server/adminAuth";
import { createGiftShipment } from "@/server/orders";

export const dynamic = "force-dynamic";

/** Regalo con envío: un pedido en cero marcado como regalo. La guía se crea después, en Ventas. */
export async function POST(request: Request) {
  try {
    const staff = await requirePermission(request, "sales_manual");
    const body = (await request.json().catch(() => null)) as GiftShipRequest | null;
    if (!body || typeof body !== "object") {
      throw Object.assign(new Error("Pedido inválido."), { status: 400 });
    }
    const order = await createGiftShipment({
      items: body.items,
      customer: body.customer ?? {},
      shipping: body.shipping ?? {},
      conversationId: body.conversationId,
      notes: body.notes,
      createdBy: staff.uid,
      notifyEmail: body.notifyEmail === true,
    });
    return Response.json({ ok: true, order });
  } catch (error) {
    return jsonError(error);
  }
}
