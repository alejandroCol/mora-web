import type { ExpenseCategory } from "@/commerce/finance";
import { jsonError, requirePermission } from "@/server/adminAuth";
import { createExpense, financeSnapshot } from "@/server/finance";

export async function POST(request: Request) {
  try {
    const actor = await requirePermission(request, "budget");
    const body = (await request.json()) as {
      date?: string;
      category?: ExpenseCategory;
      title?: string;
      vendor?: string;
      amountCop?: number;
      notes?: string;
      attachmentIds?: string[];
      relatedOrderId?: string;
      bankOutflowId?: string;
      paidWithInvestment?: boolean;
    };
    const expense = await createExpense(body, actor.uid);
    // `?lean=1`: la vista de Gastos recarga su propio rango, no necesita todo el libro.
    if (new URL(request.url).searchParams.get("lean") === "1") {
      return Response.json({ ok: true, expense });
    }
    return Response.json({ ok: true, expense, ...(await financeSnapshot()) });
  } catch (error) {
    return jsonError(error);
  }
}
