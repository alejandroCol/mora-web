import type { OrderEditRequest } from "@/commerce/orderEdit";
import { canManageBackorders } from "@/commerce/backorder";
import { isPrivilegedRole } from "@/commerce/roles";
import { jsonError, requirePermission } from "@/server/adminAuth";
import { editOrderItems } from "@/server/orderEdit";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Edita las piezas de una venta pagada: cambiar una pieza (la nueva sale del inventario,
 * la anterior vuelve) y añadir o quitar obsequios ($0, sí descuentan inventario).
 * También corrige cómo salió el envío (`shipFlow`: talla → medidor, o medidor → anillo).
 * Solo super admin.
 */
export async function POST(request: Request, ctx: Ctx) {
  try {
    const staff = await requirePermission(request, "sales");
    if (!isPrivilegedRole(staff.role)) {
      return Response.json(
        { ok: false, error: "Solo un super admin puede editar una venta." },
        { status: 403 },
      );
    }
    const { id } = await ctx.params;
    const body = (await request.json().catch(() => ({}))) as OrderEditRequest;
    const allowBackorder = body.allowBackorder === true;
    if (allowBackorder && !canManageBackorders(staff.role)) {
      return Response.json({ ok: false, error: "Solo el founder puede reservar una talla sin stock." }, { status: 403 });
    }
    const order = await editOrderItems({
      allowBackorder,
      orderId: id,
      actor: { uid: staff.uid, name: staff.name || staff.email },
      body: {
        swaps: Array.isArray(body.swaps) ? body.swaps : [],
        addBonus: Array.isArray(body.addBonus) ? body.addBonus : [],
        removeBonus: Array.isArray(body.removeBonus) ? body.removeBonus : [],
        ...(body.shipFlow && typeof body.shipFlow === "object" ? { shipFlow: body.shipFlow } : {}),
      },
    });
    return Response.json({ ok: true, order });
  } catch (error) {
    return jsonError(error);
  }
}
