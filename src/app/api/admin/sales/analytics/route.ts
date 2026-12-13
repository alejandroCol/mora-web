import { roleHasPermission } from "@/commerce/roles";
import { jsonError, requirePermission } from "@/server/adminAuth";
import { loadSalesAnalytics } from "@/server/salesAnalytics";

export async function GET(request: Request) {
  try {
    const actor = await requirePermission(request, "stats");
    const data = await loadSalesAnalytics(roleHasPermission(actor.role, "budget"));
    return Response.json({ ok: true, ...data });
  } catch (error) {
    return jsonError(error);
  }
}
