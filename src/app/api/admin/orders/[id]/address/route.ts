import type { AddressChangeRequest } from "@/commerce/addressChange";
import { isPrivilegedRole } from "@/commerce/roles";
import { jsonError, requirePermission } from "@/server/adminAuth";
import { changeOrderAddress } from "@/server/addressChange";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Cambia el destino de una venta y, si se pide, descarta su guía. Solo super admin. */
export async function POST(request: Request, ctx: Ctx) {
  try {
    const staff = await requirePermission(request, "sales");
    if (!isPrivilegedRole(staff.role)) {
      return Response.json(
        { ok: false, error: "Solo un super admin puede cambiar el destino de una venta." },
        { status: 403 },
      );
    }
    const { id } = await ctx.params;
    const body = (await request.json().catch(() => ({}))) as AddressChangeRequest;
    const { order, warnings } = await changeOrderAddress({ orderId: id, actor: staff, body });
    return Response.json({ ok: true, order, ...(warnings.length ? { warnings } : {}) });
  } catch (error) {
    return jsonError(error);
  }
}
