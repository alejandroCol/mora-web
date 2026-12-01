import { channelOf } from "@/crm/channel";
import { WHATSAPP_CAPTION_MAX } from "@/crm/media";
import { jsonError, requirePermission } from "@/server/adminAuth";
import { loadCrmSettings } from "@/server/crm";
import { finishVideoUpload, isUploadId, videoBaseName } from "@/server/crmVideo";
import { runVideoJob, videoJobStatus } from "@/server/crmVideoJobs";
import { getConversation, sendWhatsAppFile } from "@/server/whatsapp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Video del chat que no sirve tal cual (el .mov que entrega Safari en iPhone, o más de 16 MB).
 * Body: `{ id, parts, name, caption }` de una subida por partes. Lo convierte y lo envía aquí mismo:
 * si el iPhone se bloquea a mitad, el video igual sale.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const staff = await requirePermission(request, "whatsapp");
    const { id: chatId } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      id?: string;
      parts?: number;
      name?: string;
      caption?: string;
    };
    const id = String(body.id ?? "");
    if (!isUploadId(id)) return Response.json({ ok: false, error: "Subida inválida." }, { status: 400 });
    const conversation = await getConversation(chatId);
    if (!conversation) {
      return Response.json({ ok: false, error: "Conversación no encontrada." }, { status: 404 });
    }
    if (channelOf(conversation) === "instagram") {
      return Response.json({ ok: false, error: "Instagram no recibe videos desde el CRM." }, { status: 400 });
    }
    const caption = String(body.caption ?? "").trim().slice(0, WHATSAPP_CAPTION_MAX);
    return await runVideoJob(id, async () => {
      const bytes = await finishVideoUpload(id, Number(body.parts));
      const settings = await loadCrmSettings();
      const message = await sendWhatsAppFile({
        phone: conversation.phone,
        bytes,
        mimeType: "video/mp4",
        fileName: `${videoBaseName(body.name)}.mp4`,
        caption,
        by: staff.uid,
        byName: staff.name || staff.email,
        claim: settings.autoClaimOnReply,
      });
      return { message };
    });
  } catch (error) {
    return jsonError(error);
  }
}

/** Estado del envío, para cuando la respuesta del POST no llegó al navegador. */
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
