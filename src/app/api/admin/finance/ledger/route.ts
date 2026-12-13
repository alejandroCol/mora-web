import { jsonError, requirePermission } from "@/server/adminAuth";
import { financeLedger } from "@/server/bankOutflows";

/** Gastos y salidas de banco de un rango: `?from=YYYY-MM-DD&to=YYYY-MM-DD` (por defecto, el mes actual). */
export async function GET(request: Request) {
  try {
    await requirePermission(request, "budget");
    const url = new URL(request.url);
    const ledger = await financeLedger(url.searchParams.get("from"), url.searchParams.get("to"));
    return Response.json({ ok: true, ...ledger });
  } catch (error) {
    return jsonError(error);
  }
}
