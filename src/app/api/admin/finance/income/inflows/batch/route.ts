import { jsonError, requirePermission } from "@/server/adminAuth";
import type { StatementDraft } from "@/commerce/income";
import { importInflows } from "@/server/income";

export async function POST(request: Request) {
  try {
    const actor = await requirePermission(request, "budget");
    const body = (await request.json()) as { rows?: StatementDraft[] };
    const result = await importInflows(Array.isArray(body.rows) ? body.rows : [], actor.uid);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    return jsonError(error);
  }
}
