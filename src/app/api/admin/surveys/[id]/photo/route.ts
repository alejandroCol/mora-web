import { jsonError, requirePermission } from "@/server/adminAuth";
import { readSurveyPhoto } from "@/server/surveys";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await requirePermission(request, "growth");
    const { id } = await context.params;
    const file = await readSurveyPhoto(id, { published: false });
    return new Response(new Uint8Array(file.buffer), {
      headers: { "Content-Type": file.mime, "Cache-Control": "private, max-age=3600" },
    });
  } catch (error) {
    return jsonError(error);
  }
}
