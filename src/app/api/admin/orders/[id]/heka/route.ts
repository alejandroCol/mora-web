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
import { hekaFallbackBlock, UNCERTAIN_GUIDE_MARK, type UncertainCreate } from "@/commerce/guideFallback";
import { hekaGuideConfigured, hekaIsSandbox } from "@/server/hekaClient";
import { getOrder, markGuideUncertain, withGuideLock } from "@/server/orders";
import { rejoinOrderPackage, splitOrderPackage } from "@/server/splitPackage";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Guías de una venta. Cali y Jamundí salen con rótulo de Mora y domiciliario; el resto, medidor y
 * anillos por Dropi si hay token y si no por Heka. El anillo de una garantía con envío por cobrar
 * va por Heka, salvo que ya tenga orden en Dropi.
 * Si Dropi responde sin precio, se cotiza en Heka (`fallbackReason`) y se crea con `provider: "heka"`.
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
      provider?: unknown;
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
          }).catch(async (error: unknown) => {
            const uncertain = (error as { uncertain?: UncertainCreate }).uncertain;
            if (!uncertain) throw error;
            await markGuideUncertain(id, staff.uid, current.status, uncertain).catch((failure) =>
              console.error("[guía sin confirmar]", id, uncertain, failure),
            );
            const name = uncertain.provider === "dropi" ? "Dropi" : "Heka";
            const reason = error instanceof Error ? error.message : "sin respuesta";
            throw new Error(`${UNCERTAIN_GUIDE_MARK} en ${name}. Revísala allá antes de crear otra. (${reason})`);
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

      // Una garantía que paga Mora va como una venta (Dropi si hay token). Su anillo con envío por
      // cobrar va por Heka, que le cobra al cliente solo el flete; si ya hay orden en Dropi se sigue
      // allá para no crear una segunda guía.
      const byCustomer = body.freight === "customer";
      const freight = byCustomer ? ("customer" as const) : ("mora" as const);
      const kind = guideKindFor(current);
      const collectedByHeka =
        byCustomer &&
        courtesyKind(current) === "warranty" &&
        kind === "rings" &&
        !current.shipments?.rings?.dropiOrderId?.trim();
      const dropi = orderGuideGoesByDropi(current) && !collectedByHeka;
      if (body.provider !== undefined && body.provider !== "heka") {
        throw Object.assign(new Error("Proveedor de guía no válido."), { status: 400 });
      }
      // Respaldo: tocaba Dropi y quien crea la guía eligió una opción de Heka.
      const fallback = body.action !== "quote" && dropi && body.provider === "heka";
      const provider = dropi && !fallback ? "dropi" : "heka";
      const block = () => hekaFallbackBlock(current, kind);
      /** Transportadora de una guía de este tramo que no se sabe si quedó creada. */
      const doubt = kind ? current.meta?.guideUncertain?.[kind]?.provider : undefined;
      const doubtName = doubt === "dropi" ? "Dropi" : doubt === "heka" ? "Heka" : "Dropi o Heka";
      const uncertainText = `Puede que ya haya una guía de este envío en ${doubtName}. Revísalo allá: si está, escribe su número en el pedido; si no está, créala allá mismo y escribe el número.`;
      const conflict = (message: string) => Object.assign(new Error(message), { status: 409 });

      if (body.action === "quote") {
        // Aviso antes de elegir: con una guía en duda, crear otra puede cobrarse dos veces.
        const warn = doubt ? { unconfirmed: doubtName } : {};
        const quoteHekaGuide = async () => ({
          ...(await quoteOrderWithHeka(id, { units })),
          provider: "heka" as const,
        });
        if (provider === "heka") return Response.json({ ok: true, quote: { ...(await quoteHekaGuide()), ...warn } });
        try {
          const quote = await quoteOrderWithDropi(id, { freight, units });
          return Response.json({ ok: true, quote: { ...quote, ...warn } });
        } catch (error) {
          if (!(error as { noPrice?: boolean }).noPrice || byCustomer) throw error;
          const reason = (error as Error).message;
          const blocked = block();
          if (blocked === "uncertain") throw conflict(`${reason} ${uncertainText}`);
          if (blocked) throw error;
          if (await hekaIsSandbox()) throw new Error(`${reason} Heka está en modo demo: cámbialo a producción en Ventas para cotizar ahí.`);
          if (!(await hekaGuideConfigured())) throw error;
          const quote = await quoteHekaGuide().catch((failure: unknown) => {
            const detail = failure instanceof Error ? failure.message : "no se pudo cotizar.";
            throw new Error(`${reason.replace(/\.?$/, ".")} En Heka tampoco se pudo: ${detail}`);
          });
          return Response.json({ ok: true, quote: { ...quote, fallbackReason: reason } });
        }
      }
      if (fallback) {
        if (byCustomer) throw conflict("El envío por cobrar no se puede crear por Heka para este pedido.");
        const blocked = block();
        if (blocked === "uncertain") throw conflict(uncertainText);
        if (blocked) throw conflict("Este envío ya tiene guía u orden creada: no se crea otra por Heka.");
        if (await hekaIsSandbox()) throw conflict("Heka está en modo demo.");
      }
      return await create((onProviderCall) =>
        provider === "dropi"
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
