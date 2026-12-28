import type { AddonSaleRequest } from "@/commerce/addonSale";
import { isPrivilegedRole } from "@/commerce/roles";
import { jsonError, requirePermission } from "@/server/adminAuth";
import { createAddonSale } from "@/server/addonSale";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Añade un artículo cobrado a una venta: crea la venta hija con su factura. Solo super admin. */
export async function POST(request: Request, ctx: Ctx) {
  try {
    const staff = await requirePermission(request, "sales");
    if (!isPrivilegedRole(staff.role)) {
      return Response.json(
        { ok: false, error: "Solo un super admin puede añadir artículos a una venta." },
        { status: 403 },
      );
    }
    const { id } = await ctx.params;
    const body = (await request.json().catch(() => ({}))) as AddonSaleRequest;
    const result = await createAddonSale({ orderId: id, staff, body });
    return Response.json({ ok: true, ...result });
  } catch (error) {
    return jsonError(error);
  }
}
