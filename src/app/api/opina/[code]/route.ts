import { SURVEY_PHOTO_MAX_BYTES } from "@/commerce/surveys";
import { submitSurvey } from "@/server/surveys";

export const dynamic = "force-dynamic";

function failure(error: unknown) {
  const status = Number((error as { status?: number })?.status) || 500;
  const message =
    status < 500 && error instanceof Error ? error.message : "No pudimos guardar tu respuesta. Inténtalo de nuevo.";
  if (status >= 500) console.error("[opina]", error);
  return Response.json({ ok: false, error: message }, { status });
}

export async function POST(request: Request, context: { params: Promise<{ code: string }> }) {
  try {
    const { code } = await context.params;
    const form = await request.formData().catch(() => null);
    if (!form) return Response.json({ ok: false, error: "No pudimos leer tu respuesta." }, { status: 400 });
    const file = form.get("photo");
    let photo: Buffer | null = null;
    if (file instanceof File && file.size > 0) {
      if (file.size > SURVEY_PHOTO_MAX_BYTES) {
        return Response.json({ ok: false, error: "La foto pesa demasiado. Prueba con otra." }, { status: 400 });
      }
      photo = Buffer.from(await file.arrayBuffer());
    }
    const result = await submitSurvey(code, {
      stars: form.get("stars"),
      comment: form.get("comment"),
      photo,
    });
    return Response.json({ ok: true, ...result });
  } catch (error) {
    return failure(error);
  }
}
