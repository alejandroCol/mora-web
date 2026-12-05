import { SURVEY_PHOTO_MAX_BYTES } from "@/commerce/surveys";
import { submitOpenSurvey } from "@/server/surveys";

export const dynamic = "force-dynamic";

/**
 * El balanceador de Google agrega «IP del cliente, IP del balanceador» al final de
 * x-forwarded-for; lo de antes lo puede escribir el propio cliente.
 */
function clientIp(request: Request) {
  const hops = (request.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return (hops.length >= 2 ? hops[hops.length - 2] : hops[0]) || request.headers.get("x-real-ip")?.trim() || "";
}

function failure(error: unknown) {
  const status = Number((error as { status?: number })?.status) || 500;
  const message =
    status < 500 && error instanceof Error ? error.message : "No pudimos guardar tu respuesta. Inténtalo de nuevo.";
  if (status >= 500) console.error("[opina]", error);
  return Response.json({ ok: false, error: message }, { status });
}

export async function POST(request: Request) {
  try {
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
    const result = await submitOpenSurvey({
      name: form.get("name"),
      stars: form.get("stars"),
      comment: form.get("comment"),
      photo,
      ip: clientIp(request),
    });
    return Response.json({ ok: true, ...result });
  } catch (error) {
    return failure(error);
  }
}
