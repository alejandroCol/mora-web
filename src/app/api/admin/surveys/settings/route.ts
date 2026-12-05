import { jsonError, requirePermission } from "@/server/adminAuth";
import { getSurveySettings, saveSurveySettings } from "@/server/surveys";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requirePermission(request, "growth");
    const settings = await getSurveySettings();
    return Response.json({ ok: true, settings }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PUT(request: Request) {
  try {
    const staff = await requirePermission(request, "growth");
    const body = (await request.json().catch(() => ({}))) as { message?: unknown; openEnabled?: unknown };
    const settings = await saveSurveySettings({
      message: body.message,
      openEnabled: body.openEnabled,
      by: staff.name || staff.email,
    });
    return Response.json({ ok: true, settings });
  } catch (error) {
    return jsonError(error);
  }
}
