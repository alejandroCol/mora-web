import { jsonError, requirePermission } from "@/server/adminAuth";
import { createBankOutflow, type BankOutflowInput } from "@/server/bankOutflows";

export async function POST(request: Request) {
  try {
    const actor = await requirePermission(request, "budget");
    const body = (await request.json()) as BankOutflowInput;
    const result = await createBankOutflow(body, actor.uid);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    return jsonError(error);
  }
}
