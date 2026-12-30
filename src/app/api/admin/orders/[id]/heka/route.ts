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
import { rejoinOrderPackage, splitOrderPackage } from "@/server/splitPackage";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Guías de una venta. Cali y Jamundí salen con rótulo de Mora y domiciliario; el resto, medidor y
 * anillos por Dropi si hay token y si no por Heka. El anillo de una garantía siempre va por Heka.
 *
 * `units` (`[{ index, qty }]`, anillos que van en esta guía) al cotizar solo proyecta; al crear,
 * lo que quede por fuera pasa a un paquete aparte (`child` en la respuesta).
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
      units?: unknown;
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

      const units = body.units;
      /** Separa el paquete (si toca) y crea la guía; si falla antes de llamar a nadie, se deshace. */
      const create = async (dispatch: (onProviderCall: () => void) => Promise<unknown>) => {
        const child = units === undefined ? null : await splitOrderPackage(id, units, staff.uid);
        let providerCalled = false;
        try {
          const order = await dispatch(() => {
            providerCalled = true;
          });
          return Response.json({ ok: true, order, ...(child ? { child } : {}) });
        } catch (error) {
          if (!child) throw error;
          if (!providerCalled) {
            const undone = await rejoinOrderPackage({ childId: child.id, by: staff.uid, auto: true }).then(
              () => true,
              (failure) => {
                console.error("[paquete aparte] no se pudo deshacer", child.id, failure);
                return false;
              },
            );
            if (undone) throw error;
          }
          const message = error instanceof Error ? error.message : "No se pudo crear la guía.";
          throw Object.assign(
            new Error(`${message} El paquete aparte ${child.orderNumber} quedó separado: actualiza y revisa.`),
            { status: (error as { status?: number }).status },
          );
        }
      };

      if (orderGuideGoesLocal(current)) {
        if (body.action === "quote") {
          return Response.json({ ok: true, quote: await quoteOrderLocal(id, { units }) });
        }
        return await create((onProviderCall) => dispatchOrderLocal(id, staff.uid, { onProviderCall }));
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
          ? await quoteOrderWithDropi(id, { freight, units })
          : { ...(await quoteOrderWithHeka(id, { units })), provider: "heka" as const };
        return Response.json({ ok: true, quote });
      }
      return await create((onProviderCall) =>
        dropi
          ? dispatchOrderWithDropi(id, staff.uid, { carrier, freight, onProviderCall })
          : dispatchOrderWithHeka(id, staff.uid, {
              carrier,
              pickup: typeof body.pickup === "boolean" ? body.pickup : undefined,
              freight,
              onProviderCall,
            }),
      );
    };
    // Crear guía reserva la venta; el pedido se lee ya con la reserva puesta.
    const creating = body.action !== "quote" && body.action !== "refresh";
    return await (creating ? withGuideLock(id, staff.uid, run) : run());
  } catch (error) {
    return jsonError(error);
  }
}
