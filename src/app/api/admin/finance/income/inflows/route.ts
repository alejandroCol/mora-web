import { jsonError, requirePermission } from "@/server/adminAuth";
import { createInflow, type InflowInput } from "@/server/income";

export async function POST(request: Request) {
  try {
    const actor = await requirePermission(request, "budget");
    const body = (await request.json()) as InflowInput;
    const inflow = await createInflow(body, actor.uid);
    return Response.json({ ok: true, inflow });
  } catch (error) {
    return jsonError(error);
  }
}
