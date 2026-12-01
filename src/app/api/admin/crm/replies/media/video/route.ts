import { jsonError, requirePermission } from "@/server/adminAuth";
import { storeReplyMedia } from "@/server/crmReplyMedia";
import { finishVideoUpload, isUploadId, videoBaseName } from "@/server/crmVideo";
import { runVideoJob, videoJobStatus } from "@/server/crmVideoJobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/** Cierra la subida por partes: convierte a MP4 para WhatsApp y lo guarda como adjunto. */
export async function POST(request: Request) {
  try {
    await requirePermission(request, "whatsapp");
    const body = (await request.json().catch(() => ({}))) as { id?: string; parts?: number; name?: string };
    const id = String(body.id ?? "");
    if (!isUploadId(id)) return Response.json({ ok: false, error: "Subida inválida." }, { status: 400 });
    return await runVideoJob(id, async () => {
      const bytes = await finishVideoUpload(id, Number(body.parts));
      const media = await storeReplyMedia({ bytes, mimeType: "video/mp4", name: `${videoBaseName(body.name)}.mp4` });
      return { media };
    });
  } catch (error) {
    return jsonError(error);
  }
}

/** Estado de una conversión, para cuando la respuesta del POST no llegó al navegador. */
export async function GET(request: Request) {
  try {
    await requirePermission(request, "whatsapp");
    const id = new URL(request.url).searchParams.get("id") ?? "";
    if (!isUploadId(id)) return Response.json({ ok: false, error: "Subida inválida." }, { status: 400 });
    return await videoJobStatus(id);
  } catch (error) {
    return jsonError(error);
  }
}
