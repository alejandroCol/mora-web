import { jsonError, requirePermission } from "@/server/adminAuth";
import { rejoinOrderPackage } from "@/server/splitPackage";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Vuelve a juntar un paquete aparte (`id`) con su pedido, si ninguno tiene guía ni ha salido. */
export async function POST(request: Request, ctx: Ctx) {
  try {
    const staff = await requirePermission(request, "sales");
    const { id } = await ctx.params;
    const order = await rejoinOrderPackage({ childId: id, by: staff.uid });
    return Response.json({ ok: true, order, removedId: id });
  } catch (error) {
    return jsonError(error);
  }
}
