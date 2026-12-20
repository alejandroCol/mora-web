import { jsonError, requirePermission } from "@/server/adminAuth";
import { loadDreamStats } from "@/server/suenos";

export async function GET(request: Request) {
  try {
    await requirePermission(request, "suenos");
    const days = Number(new URL(request.url).searchParams.get("days") ?? 7);
    const stats = await loadDreamStats(Number.isFinite(days) ? days : 7);
    return Response.json({ ok: true, stats });
  } catch (error) {
    return jsonError(error);
  }
}
