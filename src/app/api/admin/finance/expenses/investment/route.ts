import { jsonError, requirePermission } from "@/server/adminAuth";
import { setExpensesInvestment } from "@/server/finance";

/** Marca o desmarca en lote: `{ ids: string[], value: boolean }`. */
export async function POST(request: Request) {
  try {
    await requirePermission(request, "budget");
    const body = (await request.json()) as { ids?: unknown; value?: unknown };
    const updated = await setExpensesInvestment(body.ids, body.value === true);
    return Response.json({ ok: true, updated });
  } catch (error) {
    return jsonError(error);
  }
}
