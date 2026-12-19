import { ORDER_NOTES_MAX } from "@/commerce/orderNotes";
import { jsonError, requirePermission } from "@/server/adminAuth";
import { updateOrderNotes } from "@/server/orders";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Observación interna de la venta. Body: `{ notes: string | null }`. Vacía o null la borra. */
export async function PATCH(request: Request, ctx: Ctx) {
  try {
    await requirePermission(request, "sales");
    const { id } = await ctx.params;
    const parsed = (await request.json().catch(() => ({}))) as { notes?: unknown } | null;
    const body = parsed && typeof parsed === "object" ? parsed : {};
    // Sin el campo (o JSON roto) es error: no se borra una observación por accidente.
    const raw = body.notes;
    if (raw !== null && typeof raw !== "string") {
      return Response.json({ ok: false, error: "La observación tiene que ser texto." }, { status: 400 });
    }
    const notes = (raw ?? "").trim();
    if (notes.length > ORDER_NOTES_MAX) {
      return Response.json(
        { ok: false, error: `La observación puede tener hasta ${ORDER_NOTES_MAX} caracteres.` },
        { status: 400 },
      );
    }
    return Response.json({ ok: true, order: await updateOrderNotes(id, notes) });
  } catch (error) {
    return jsonError(error);
  }
}
