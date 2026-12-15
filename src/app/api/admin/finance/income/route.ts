import { jsonError, requirePermission } from "@/server/adminAuth";
import { incomeBoard } from "@/server/income";

/** Entradas, desembolsos de Addi y saldo según lo registrado. `?from&to`. */
export async function GET(request: Request) {
  try {
    await requirePermission(request, "budget");
    const url = new URL(request.url);
    const board = await incomeBoard(url.searchParams.get("from"), url.searchParams.get("to"));
    return Response.json({ ok: true, ...board });
  } catch (error) {
    return jsonError(error);
  }
}
