import { giftReceiptPath } from "@/commerce/giftReceipt";
import { jsonError, requirePermission } from "@/server/adminAuth";
import { ensureGiftReceiptToken } from "@/server/giftReceipt";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Enlace del comprobante de regalo de la venta, para copiarlo o abrirlo. */
export async function POST(request: Request, ctx: Ctx) {
  try {
    await requirePermission(request, "sales");
    const { id } = await ctx.params;
    const token = await ensureGiftReceiptToken(id);
    return Response.json({ ok: true, path: giftReceiptPath(token) });
  } catch (error) {
    return jsonError(error);
  }
}
