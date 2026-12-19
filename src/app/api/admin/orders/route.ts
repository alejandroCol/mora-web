import type { ManualSaleRequest } from "@/commerce/manualSale";
import { requestOrigin } from "@/payments";
import { jsonError, requirePermission } from "@/server/adminAuth";
import { createManualSale } from "@/server/manualSale";
import { listOrders } from "@/server/orders";
import { loadSoldRevenue } from "@/server/salesAnalytics";

export async function GET(request: Request) {
  try {
    await requirePermission(request, "sales");
    const [orders, revenue] = await Promise.all([
      listOrders(120),
      loadSoldRevenue().catch((error: unknown) => {
        console.error("[ventas ingresos]", error);
        return null;
      }),
    ]);
    return Response.json({ ok: true, orders, revenue });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    const staff = await requirePermission(request, "sales_manual");
    const body = (await request.json()) as ManualSaleRequest;
    const result = await createManualSale(body, staff, requestOrigin(request));
    return Response.json({ ok: true, ...result });
  } catch (error) {
    return jsonError(error);
  }
}
