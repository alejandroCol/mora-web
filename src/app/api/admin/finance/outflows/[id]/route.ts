import { jsonError, requirePermission } from "@/server/adminAuth";
import { deleteBankOutflow, updateBankOutflow, type BankOutflowInput } from "@/server/bankOutflows";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, ctx: Ctx) {
  try {
    await requirePermission(request, "budget");
    const { id } = await ctx.params;
    const body = (await request.json()) as BankOutflowInput;
    const outflow = await updateBankOutflow(id, { ...body, asExpense: undefined });
    return Response.json({ ok: true, outflow });
  } catch (error) {
    return jsonError(error);
  }
}

/** `?withExpenses=1` borra también los gastos vinculados; si no, solo se desvinculan. */
export async function DELETE(request: Request, ctx: Ctx) {
  try {
    await requirePermission(request, "budget");
    const { id } = await ctx.params;
    const withExpenses = new URL(request.url).searchParams.get("withExpenses") === "1";
    await deleteBankOutflow(id, withExpenses);
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
