import type { ExpenseCategory } from "@/commerce/finance";
import { jsonError, requirePermission } from "@/server/adminAuth";
import { deleteExpense, financeSnapshot, updateExpense } from "@/server/finance";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, ctx: Ctx) {
  try {
    await requirePermission(request, "budget");
    const { id } = await ctx.params;
    const body = (await request.json()) as {
      date?: string;
      category?: ExpenseCategory;
      title?: string;
      vendor?: string;
      amountCop?: number;
      notes?: string;
      attachmentIds?: string[];
      bankOutflowId?: string | null;
      paidWithInvestment?: boolean;
    };
    const expense = await updateExpense(id, body);
    if (new URL(request.url).searchParams.get("lean") === "1") {
      return Response.json({ ok: true, expense });
    }
    return Response.json({ ok: true, ...(await financeSnapshot()) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request, ctx: Ctx) {
  try {
    await requirePermission(request, "budget");
    const { id } = await ctx.params;
    await deleteExpense(id);
    if (new URL(request.url).searchParams.get("lean") === "1") {
      return Response.json({ ok: true });
    }
    return Response.json({ ok: true, ...(await financeSnapshot()) });
  } catch (error) {
    return jsonError(error);
  }
}
