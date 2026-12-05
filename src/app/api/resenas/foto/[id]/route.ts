import { readSurveyPhoto } from "@/server/surveys";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const file = await readSurveyPhoto(id, { published: true });
    return new Response(new Uint8Array(file.buffer), {
      headers: { "Content-Type": file.mime, "Cache-Control": "public, max-age=300, s-maxage=86400" },
    });
  } catch {
    return Response.json({ ok: false, error: "Imagen no encontrada." }, { status: 404 });
  }
}
