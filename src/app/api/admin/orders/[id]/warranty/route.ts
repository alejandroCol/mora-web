import { isPrivilegedRole } from "@/commerce/roles";
import { jsonError, requirePermission } from "@/server/adminAuth";
import { createFactoryWarranty } from "@/server/orders";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Garantía de fábrica sobre una venta entregada: solo super admin. Abre el pedido hijo. */
export async function POST(request: Request, ctx: Ctx) {
  try {
    const staff = await requirePermission(request, "sales");
    if (!isPrivilegedRole(staff.role)) {
      throw Object.assign(new Error("Solo un super admin puede crear una garantía."), { status: 403 });
    }
    const { id } = await ctx.params;
    const raw = (await request.json().catch(() => ({}))) as {
      lines?: { index: number; qty: number }[];
      reason?: string;
      size?: number;
      sizer?: boolean;
    } | null;
    const body = raw && typeof raw === "object" ? raw : {};
    const { order, parent } = await createFactoryWarranty({
      orderId: id,
      actor: { uid: staff.uid, name: staff.name || staff.email },
      lines: Array.isArray(body.lines) ? body.lines : undefined,
      reason: body.reason === "size" ? "size" : "defect",
      size: typeof body.size === "number" ? body.size : undefined,
      sizer: body.sizer === true,
    });
    return Response.json({ ok: true, order, parent });
  } catch (error) {
    return jsonError(error);
  }
}
