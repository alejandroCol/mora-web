import { jsonError, requirePermission } from "@/server/adminAuth";
import { createSurveyInvite } from "@/server/surveys";

export async function POST(request: Request) {
  try {
    const staff = await requirePermission(request, "whatsapp");
    const body = (await request.json().catch(() => ({}))) as { conversationId?: string };
    const invite = await createSurveyInvite({
      conversationId: String(body.conversationId ?? ""),
      createdBy: staff.uid,
    });
    return Response.json({ ok: true, ...invite });
  } catch (error) {
    return jsonError(error);
  }
}
