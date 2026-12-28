import { jsonError, requirePermission } from "@/server/adminAuth";
import {
  dispatchOrderWithDropi,
  orderGuideGoesByDropi,
  orderTrackedByDropi,
  quoteOrderWithDropi,
  refreshOrderDropi,
} from "@/server/dropiDispatch";
import { dispatchOrderWithHeka, quoteOrderWithHeka, refreshOrderHeka } from "@/server/hekaDispatch";
import {
  dispatchOrderLocal,
  orderGuideGoesLocal,
  orderTrackedLocally,
  quoteOrderLocal,
} from "@/server/localDispatch";
import { courtesyKind } from "@/commerce/courtesy";
import { guideKindFor } from "@/commerce/shipments";
import { getOrder, withGuideLock } from "@/server/orders";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Guías de una venta. Cali y Jamundí salen con rótulo de Mora y domiciliario; el resto, medidor y
 * anillos por Dropi si hay token y si no por Heka. El anillo de una garantía siempre va por Heka.
 */
export async function POST(request: Request, ctx: Ctx) {
  try {
    const staff = await requirePermission(request, "sales");
    const { id } = await ctx.params;
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      carrier?: string;
      pickup?: boolean;
      freight?: string;
    };
    const run = async () => {
      const current = await getOrder(id);
      if (!current) throw new Error("Pedido no encontrado.");
      const carrier = typeof body.carrier === "string" ? body.carrier : undefined;

      if (body.action === "refresh") {
        if (orderTrackedLocally(current)) {
          throw new Error("Va con domiciliario de Mora: no hay rastreo. Márcalo entregado cuando lo entregue.");
        }
        const order = orderTrackedByDropi(current)
          ? await refreshOrderDropi(id, staff.uid)
          : await refreshOrderHeka(id, staff.uid);
        return Response.json({ ok: true, order });
      }

      if (orderGuideGoesLocal(current)) {
        if (body.action === "quote") return Response.json({ ok: true, quote: await quoteOrderLocal(id) });
        return Response.json({ ok: true, order: await dispatchOrderLocal(id, staff.uid) });
      }

      // El medidor de una garantía va como el de una venta (Dropi si hay token); su anillo, siempre por
      // Heka. Con envío por cobrar, Heka le cobra el flete al cliente al entregar.
      const byCustomer = body.freight === "customer";
      const freight = byCustomer ? ("customer" as const) : ("mora" as const);
      const dropi =
        orderGuideGoesByDropi(current) &&
        !(courtesyKind(current) === "warranty" && guideKindFor(current) === "rings");
      if (body.action === "quote") {
        const quote = dropi
          ? await quoteOrderWithDropi(id, { freight })
          : { ...(await quoteOrderWithHeka(id)), provider: "heka" as const };
        return Response.json({ ok: true, quote });
      }
      const order = dropi
        ? await dispatchOrderWithDropi(id, staff.uid, { carrier, freight })
        : await dispatchOrderWithHeka(id, staff.uid, {
            carrier,
            pickup: typeof body.pickup === "boolean" ? body.pickup : undefined,
            freight,
          });
      return Response.json({ ok: true, order });
    };
    // Crear guía reserva la venta; el pedido se lee ya con la reserva puesta.
    const creating = body.action !== "quote" && body.action !== "refresh";
    return await (creating ? withGuideLock(id, staff.uid, run) : run());
  } catch (error) {
    return jsonError(error);
  }
}
