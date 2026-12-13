import { jsonError, requirePermission } from "@/server/adminAuth";
import { listExpenseCategories, saveExpenseCategories } from "@/server/finance";

export async function GET(request: Request) {
  try {
    await requirePermission(request, "budget");
    return Response.json({ ok: true, categories: await listExpenseCategories() });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PUT(request: Request) {
  try {
    await requirePermission(request, "budget");
    const body = (await request.json()) as { categories?: unknown };
    const categories = await saveExpenseCategories(body.categories);
    return Response.json({ ok: true, categories });
  } catch (error) {
    return jsonError(error);
  }
}
