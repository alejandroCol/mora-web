import { jsonError, requirePermission } from "@/server/adminAuth";
import { deleteInflow, updateInflow, type InflowInput } from "@/server/income";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, ctx: Ctx) {
  try {
    await requirePermission(request, "budget");
    const { id } = await ctx.params;
    const body = (await request.json()) as InflowInput;
    const inflow = await updateInflow(id, body);
    return Response.json({ ok: true, inflow });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(_request: Request, ctx: Ctx) {
  try {
    await requirePermission(_request, "budget");
    const { id } = await ctx.params;
    await deleteInflow(id);
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
