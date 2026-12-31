import { canManageBackorders } from "@/commerce/backorder";
import { jsonError, requirePermission } from "@/server/adminAuth";
import { coverBackorders, listBackorders } from "@/server/backorders";
import { listInventory } from "@/server/inventory";

export const dynamic = "force-dynamic";

/** Cubre las tallas reservadas de un sku con el stock libre. Solo founder. Body: `{ sku }`. */
export async function POST(request: Request) {
  try {
    const staff = await requirePermission(request, "inventory");
    if (!canManageBackorders(staff.role)) {
      return Response.json({ ok: false, error: "Solo el founder puede cubrir reservas." }, { status: 403 });
    }
    const body = (await request.json().catch(() => ({}))) as { sku?: unknown };
    if (typeof body.sku !== "string" || !/^[\w-]+$/.test(body.sku)) {
      return Response.json({ ok: false, error: "Falta la referencia." }, { status: 400 });
    }
    const result = await coverBackorders({
      sku: body.sku,
      actor: { uid: staff.uid, name: staff.name || staff.email },
    });
    const inventory = await listInventory();
    return Response.json({ ok: true, ...result, inventory, backorders: await listBackorders(inventory) });
  } catch (error) {
    return jsonError(error);
  }
}
