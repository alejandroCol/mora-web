import { jsonError, requirePermission } from "@/server/adminAuth";
import {
  createExtraGuide,
  discardExtraGuide,
  quoteExtraGuide,
  refreshExtraGuide,
  retryExtraGuide,
  showExtraGuideToCustomer,
} from "@/server/extraGuide";
import { getOrder, withGuideLock } from "@/server/orders";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Guías extra a otra dirección. `action`: quote | create | retry | refresh | discard |
 * show-to-customer (`guideId: null` vuelve a la original). Al fallar devuelve también `order`,
 * porque la entrada pudo quedar anotada.
 */
export async function POST(request: Request, ctx: Ctx) {
  try {
    const staff = await requirePermission(request, "sales");
    const { id } = await ctx.params;
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      destination?: unknown;
      carrier?: unknown;
      pickup?: unknown;
      guideId?: unknown;
    };
    const guideId = typeof body.guideId === "string" ? body.guideId : "";
    try {
      switch (body.action) {
        case "quote":
          return Response.json({ ok: true, quote: await quoteExtraGuide(id, body.destination) });
        case "create":
          return Response.json({
            ok: true,
            order: await withGuideLock(id, staff.uid, () => createExtraGuide(id, staff, body)),
          });
        case "retry":
          return Response.json({
            ok: true,
            order: await withGuideLock(id, staff.uid, () => retryExtraGuide(id, guideId, staff)),
          });
        case "discard":
          return Response.json({
            ok: true,
            order: await withGuideLock(id, staff.uid, () => discardExtraGuide(id, guideId, staff)),
          });
        case "refresh":
          return Response.json({ ok: true, order: await refreshExtraGuide(id, guideId, staff) });
        case "show-to-customer": {
          if (body.guideId !== null && !guideId) throw new Error("Elige la guía.");
          return Response.json({
            ok: true,
            order: await showExtraGuideToCustomer(id, body.guideId === null ? null : guideId, staff),
          });
        }
        default:
          throw new Error("Acción no válida.");
      }
    } catch (error) {
      const failed = jsonError(error);
      const order = await getOrder(id).catch(() => null);
      return Response.json(
        { ...(await failed.json()), ...(order ? { order } : {}) },
        { status: failed.status },
      );
    }
  } catch (error) {
    return jsonError(error);
  }
}
