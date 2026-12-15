import { jsonError, requirePermission } from "@/server/adminAuth";
import { addiLines, deletePayout } from "@/server/income";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, ctx: Ctx) {
  try {
    await requirePermission(request, "budget");
    const { id } = await ctx.params;
    const lines = await addiLines(id);
    return Response.json({ ok: true, lines });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request, ctx: Ctx) {
  try {
    await requirePermission(request, "budget");
    const { id } = await ctx.params;
    await deletePayout(id);
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
