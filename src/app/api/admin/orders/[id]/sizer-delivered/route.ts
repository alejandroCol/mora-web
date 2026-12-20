import { jsonError, requirePermission } from "@/server/adminAuth";
import { markSizerDelivered } from "@/server/orders";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** El medidor corregido ya llegó. El pedido sigue abierto para enviar el anillo. */
export async function POST(request: Request, ctx: Ctx) {
  try {
    const staff = await requirePermission(request, "sales");
    const { id } = await ctx.params;
    return Response.json({ ok: true, order: await markSizerDelivered({ orderId: id, by: staff.uid }) });
  } catch (error) {
    return jsonError(error);
  }
}
