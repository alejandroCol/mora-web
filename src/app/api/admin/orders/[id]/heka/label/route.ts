import { ringsGuideId } from "@/commerce/shipments";
import { jsonError, requirePermission } from "@/server/adminAuth";
import { fetchDropiSticker } from "@/server/dropiClient";
import { fetchHekaSticker } from "@/server/hekaClient";
import { localLabelHtml, localLegOf } from "@/server/localDispatch";
import { getOrder } from "@/server/orders";

type Ctx = { params: Promise<{ id: string }> };

function pdfResponse(pdf: Buffer, name: string) {
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="guia-${name}.pdf"`,
    },
  });
}

export async function GET(request: Request, ctx: Ctx) {
  try {
    await requirePermission(request, "sales");
    const { id } = await ctx.params;
    const leg = new URL(request.url).searchParams.get("leg");
    const order = await getOrder(id);
    if (!order) {
      return Response.json({ ok: false, error: "Esta venta no tiene guía." }, { status: 404 });
    }
    const extraId = new URL(request.url).searchParams.get("extra");
    if (extraId) {
      const extra = order.extraGuides?.find((guide) => guide.id === extraId);
      if (!extra?.providerOrderId || !extra.number) {
        return Response.json({ ok: false, error: "Esa guía extra no tiene PDF." }, { status: 404 });
      }
      return pdfResponse(
        extra.provider === "dropi"
          ? await fetchDropiSticker(extra.providerOrderId)
          : await fetchHekaSticker(extra.providerOrderId),
        extra.number,
      );
    }
    const local = localLegOf(order, leg);
    if (local) {
      return new Response(await localLabelHtml(order, local), {
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
    const guideId =
      leg === "sizer"
        ? order.shipments?.sizer?.hekaGuideId?.trim()
        : leg === "rings"
          ? ringsGuideId(order)
          : ringsGuideId(order) || order.shipments?.sizer?.hekaGuideId?.trim();
    if (!guideId) {
      return Response.json({ ok: false, error: "Esta venta no tiene guía." }, { status: 404 });
    }
    const byDropi = [order.shipments?.rings, order.shipments?.sizer].some(
      (shipment) =>
        shipment?.guideProvider === "dropi" && shipment.hekaGuideId?.trim() === guideId,
    );
    const pdf = byDropi ? await fetchDropiSticker(guideId) : await fetchHekaSticker(guideId);
    return pdfResponse(pdf, order.shipping.trackingNumber || order.orderNumber);
  } catch (error) {
    return jsonError(error);
  }
}
