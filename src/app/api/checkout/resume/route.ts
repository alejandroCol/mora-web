import {
  addiSessionRetry,
  boldSessionReuse,
  boldSessionRetry,
  sistecreditoSessionRetry,
} from "@/server/checkoutSession";
import {
  addiIsConfigured,
  boldIsConfigured,
  requestOrigin,
  resolveAddiEnvironment,
  resolveBoldEnvironment,
  sistecreditoAvailable,
  type CheckoutPayMethod,
} from "@/payments";
import { requestClient } from "@/server/metaCapi";
import { getOrderByNumber, holdOrderStock, setOrderPaymentReference } from "@/server/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { orderNumber?: string; method?: CheckoutPayMethod };
    const orderNumber = body.orderNumber?.trim().toUpperCase() ?? "";
    if (!orderNumber) {
      return Response.json({ ok: false, error: "Falta el número de pedido." }, { status: 400 });
    }

    const order = await getOrderByNumber(orderNumber);
    if (!order) {
      return Response.json({ ok: false, error: "Pedido no encontrado." }, { status: 404 });
    }
    if (order.status !== "awaiting_payment") {
      return Response.json({ ok: false, error: "Ese pedido ya no espera pago." }, { status: 409 });
    }
    if (order.expiresAt && order.expiresAt <= Date.now()) {
      return Response.json({ ok: false, error: "El checkout expiró." }, { status: 410 });
    }

    const wanted: CheckoutPayMethod =
      body.method === "addi" || order.payment.method === "addi"
        ? "addi"
        : body.method === "sistecredito" ||
            (body.method !== "bold" && order.payment.method === "sistecredito")
          ? "sistecredito"
          : "bold";
    const [boldEnv, addiEnv, sistecreditoOn] = await Promise.all([
      resolveBoldEnvironment(),
      resolveAddiEnvironment(),
      wanted === "sistecredito" ? sistecreditoAvailable() : Promise.resolve(false),
    ]);
    // Si el super admin apagó Sistecrédito, el pedido se paga con Bold.
    const method: CheckoutPayMethod =
      wanted === "sistecredito" && !sistecreditoOn ? "bold" : wanted;
    if (method === "bold" && !boldIsConfigured(boldEnv)) {
      return Response.json({ ok: false, error: "El pago en línea aún no está configurado." }, { status: 503 });
    }
    if (method === "addi" && !addiIsConfigured(addiEnv)) {
      return Response.json({ ok: false, error: "Addi aún no está configurado." }, { status: 503 });
    }

    const previous =
      method === "addi"
        ? (order.payment.addiReference ?? order.id)
        : method === "sistecredito"
          ? (order.payment.sistecreditoReference ?? order.id)
          : (order.payment.boldReference ?? order.payment.wompiReference ?? order.id);
    const origin = requestOrigin(request);

    // Enlace de una venta manual: la solicitud de Addi se crea cuando el cliente abre el pago.
    const payLink = Boolean(order.meta?.payLink);
    const sameMethod = order.payment.method === method;
    if (
      order.payment.status === "pending" &&
      !payLink &&
      (method === "addi" || (method === "sistecredito" && sameMethod))
    ) {
      return Response.json(
        { ok: false, error: "Ese pago sigue en proceso. Espera un momento." },
        { status: 409 },
      );
    }

    try {
      await holdOrderStock(order.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Esa pieza ya no está disponible.";
      return Response.json({ ok: false, error: message }, { status: 409 });
    }

    if (order.payment.status === "pending" && method === "bold" && sameMethod) {
      const session = await boldSessionReuse(order, origin, previous);
      return Response.json({
        ok: true,
        method,
        orderNumber: order.orderNumber,
        orderId: order.id,
        session,
      });
    }

    if (method === "addi") {
      const session = await addiSessionRetry(order, origin, previous);
      if (session.reference !== previous) {
        await setOrderPaymentReference(order.id, { method: "addi", reference: session.reference });
      }
      return Response.json({
        ok: true,
        method,
        orderNumber: order.orderNumber,
        orderId: order.id,
        reference: session.reference,
        redirectUrl: session.redirectUrl,
        session,
      });
    }

    if (method === "sistecredito") {
      const session = await sistecreditoSessionRetry(
        order,
        origin,
        previous,
        requestClient(request).ip,
      );
      await setOrderPaymentReference(order.id, {
        method: "sistecredito",
        reference: session.reference,
      });
      return Response.json({
        ok: true,
        method,
        orderNumber: order.orderNumber,
        orderId: order.id,
        reference: session.reference,
        redirectUrl: session.redirectUrl,
        session,
      });
    }

    const session = await boldSessionRetry(order, origin, previous);
    if (session.reference !== previous || !sameMethod) {
      await setOrderPaymentReference(order.id, { method: "bold", reference: session.reference });
    }

    return Response.json({
      ok: true,
      method,
      orderNumber: order.orderNumber,
      orderId: order.id,
      session,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "No pudimos reabrir el pago.";
    return Response.json({ ok: false, error: message }, { status: 400 });
  }
}
