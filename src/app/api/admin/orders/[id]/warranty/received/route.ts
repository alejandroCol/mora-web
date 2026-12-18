import { isPrivilegedRole } from "@/commerce/roles";
import { jsonError, requirePermission } from "@/server/adminAuth";
import { markWarrantyRingReceived } from "@/server/orders";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Marca recibido el anillo dañado. Vale desde la venta original o desde la garantía. */
export async function POST(request: Request, ctx: Ctx) {
  try {
    const staff = await requirePermission(request, "sales");
    if (!isPrivilegedRole(staff.role)) {
      throw Object.assign(new Error("Solo un super admin puede marcar el anillo dañado."), { status: 403 });
    }
    const { id } = await ctx.params;
    const { order, child, parent } = await markWarrantyRingReceived({
      orderId: id,
      actor: { uid: staff.uid, name: staff.name || staff.email },
    });
    return Response.json({ ok: true, order, child, parent });
  } catch (error) {
    return jsonError(error);
  }
}
