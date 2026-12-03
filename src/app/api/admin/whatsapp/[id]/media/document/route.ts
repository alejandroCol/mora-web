import { channelOf } from "@/crm/channel";
import { documentMimeOf, OUTBOUND_DOCUMENT, WHATSAPP_CAPTION_MAX } from "@/crm/media";
import { jsonError, requirePermission } from "@/server/adminAuth";
import { loadCrmSettings } from "@/server/crm";
import { assembleUpload, isUploadId } from "@/server/crmUploads";
import { runVideoJob, videoJobStatus } from "@/server/crmVideoJobs";
import { getConversation, sendWhatsAppFile } from "@/server/whatsapp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * Envía un documento (PDF, Word, Excel, PowerPoint o TXT, hasta 100 MB) con pie opcional.
 * Body: `{ id, parts, name, mimeType, caption }` de una subida por partes: un documento
 * pasa fácil de los 32 MB que Cloud Run deja en una sola petición.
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
      mimeType?: string;
      caption?: string;
    };
    const id = String(body.id ?? "");
    if (!isUploadId(id)) return Response.json({ ok: false, error: "Subida inválida." }, { status: 400 });
    const conversation = await getConversation(chatId);
    if (!conversation) {
      return Response.json({ ok: false, error: "Conversación no encontrada." }, { status: 404 });
    }
    if (channelOf(conversation) === "instagram") {
      return Response.json({ ok: false, error: "Instagram no recibe documentos desde el CRM." }, { status: 400 });
    }
    const name = String(body.name ?? "").slice(0, 200);
    const mimeType = documentMimeOf(name, String(body.mimeType ?? ""));
    if (!mimeType) {
      return Response.json({ ok: false, error: `Solo ${OUTBOUND_DOCUMENT.label}.` }, { status: 400 });
    }
    const caption = String(body.caption ?? "").trim().slice(0, WHATSAPP_CAPTION_MAX);
    return await runVideoJob(id, async () => {
      const bytes = await assembleUpload(id, Number(body.parts), {
        maxBytes: OUTBOUND_DOCUMENT.maxBytes,
        tooBig: "El archivo pesa más de 100 MB.",
      });
      const settings = await loadCrmSettings();
      const message = await sendWhatsAppFile({
        phone: conversation.phone,
        bytes,
        mimeType,
        fileName: name,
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
