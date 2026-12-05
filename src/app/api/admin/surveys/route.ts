import { jsonError, requirePermission } from "@/server/adminAuth";
import { listSurveys } from "@/server/surveys";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requirePermission(request, "growth");
    const surveys = await listSurveys();
    return Response.json({ ok: true, surveys }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
