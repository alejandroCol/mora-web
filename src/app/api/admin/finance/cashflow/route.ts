import { jsonError, requirePermission } from "@/server/adminAuth";
import { cashFlow } from "@/server/cashFlow";

/** Flujo de caja de un rango: `?from=YYYY-MM-DD&to=YYYY-MM-DD` (por defecto, el mes actual). */
export async function GET(request: Request) {
  try {
    await requirePermission(request, "budget");
    const url = new URL(request.url);
    const flow = await cashFlow(url.searchParams.get("from"), url.searchParams.get("to"));
    return Response.json({ ok: true, ...flow });
  } catch (error) {
    return jsonError(error);
  }
}
