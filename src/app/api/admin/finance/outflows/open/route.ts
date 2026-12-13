import { jsonError, requirePermission } from "@/server/adminAuth";
import { openOutflows } from "@/server/bankOutflows";

/** Salidas recientes con saldo libre, para vincular un gasto. */
export async function GET(request: Request) {
  try {
    await requirePermission(request, "budget");
    return Response.json({ ok: true, outflows: await openOutflows() });
  } catch (error) {
    return jsonError(error);
  }
}
