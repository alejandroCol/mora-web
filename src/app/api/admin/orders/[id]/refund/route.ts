import { isPrivilegedRole } from "@/commerce/roles";
import { jsonError, requirePermission } from "@/server/adminAuth";
import { cancelPaidOrder, markRefundSettled, refundPreview, retryCreditNote } from "@/server/orderRefund";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Devolver plata es del super admin: el vendedor solo cancela pedidos sin pagar. */
async function requireRefunder(request: Request) {
  const staff = await requirePermission(request, "sales");
  if (!isPrivilegedRole(staff.role)) {
    throw Object.assign(new Error("Solo un super admin puede cancelar un pedido pagado."), { status: 403 });
  }
  return staff;
}

/** Lo que va a pasar antes de confirmar: total, comisión estimada y la factura. */
export async function GET(request: Request, ctx: Ctx) {
  try {
    await requireRefunder(request);
    const { id } = await ctx.params;
    return Response.json({ ok: true, preview: await refundPreview(id) });
  } catch (error) {
    return jsonError(error);
  }
}

/**
 * Body:
 * - `{ action: "cancel", restock, feeCop, shippingCop, reason?, notify }`
 * - `{ action: "credit_note" }` reintenta la nota crédito.
 * - `{ action: "settled" }` la plata ya volvió al cliente.
 */
export async function POST(request: Request, ctx: Ctx) {
  try {
    const staff = await requireRefunder(request);
    const { id } = await ctx.params;
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      restock?: boolean;
      feeCop?: number;
      shippingCop?: number;
      reason?: string;
      notify?: boolean;
    };
    const actor = { uid: staff.uid, name: staff.name || staff.email };
    if (body.action === "credit_note") {
      return Response.json({ ok: true, order: await retryCreditNote(id) });
    }
    if (body.action === "settled") {
      return Response.json({ ok: true, order: await markRefundSettled(id, actor) });
    }
    if (body.action !== "cancel") {
      return Response.json({ ok: false, error: "Acción no válida." }, { status: 400 });
    }
    const order = await cancelPaidOrder({
      orderId: id,
      actor,
      reason: typeof body.reason === "string" ? body.reason : undefined,
      restock: body.restock !== false,
      feeCop: Number(body.feeCop) || 0,
      shippingCop: Number(body.shippingCop) || 0,
      notify: body.notify === true,
    });
    return Response.json({ ok: true, order });
  } catch (error) {
    return jsonError(error);
  }
}
