import { isSurveyPublish } from "@/commerce/surveys";
import { jsonError, requirePermission } from "@/server/adminAuth";
import { setSurveyPublish } from "@/server/surveys";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const staff = await requirePermission(request, "growth");
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as { publish?: unknown };
    if (!isSurveyPublish(body.publish)) {
      return Response.json({ ok: false, error: "Elige cómo publicarla." }, { status: 400 });
    }
    const publish = await setSurveyPublish(id, body.publish, staff.name || staff.email);
    return Response.json({ ok: true, publish });
  } catch (error) {
    return jsonError(error);
  }
}
