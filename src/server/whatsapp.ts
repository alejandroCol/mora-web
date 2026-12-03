import { COLLECTIONS } from "@/commerce/paths";
import type {
  AttributionSnapshot,
  WhatsAppConversation,
  WhatsAppMessage,
  WhatsAppReferral,
} from "@/growth/types";
import { adminDb } from "@/lib/firebaseAdmin";
import {
  documentFileName,
  outboundFileKindOf,
  outboundSendError,
  WHATSAPP_CAPTION_MAX,
  type OutboundFileKind,
} from "@/crm/media";
import { quoteOf } from "@/crm/quote";
import { loadGrowthSettings } from "./growthSettings";
import { upsertLead } from "./leads";
import { normalizePhone, sendMetaEvent } from "./metaCapi";
import { rememberWhatsAppAccount } from "./adsConversions";
import { firstReplyFor, recordWelcomeReply, recordWelcomeSent } from "./welcomeTest";

const GRAPH = "https://graph.facebook.com/v21.0";

function conversations() {
  return adminDb().collection(COLLECTIONS.whatsappConversations);
}

function messages(conversationId: string) {
  return conversations().doc(conversationId).collection("messages");
}

/** Id de usuario de Meta (BSUID): país, punto y hasta 128 caracteres. */
const WA_USER_ID = /^[A-Z]{2}\.[A-Za-z0-9]{1,128}$/;

export function isWhatsAppUserId(value: string) {
  return WA_USER_ID.test(value);
}

/** Chats de quien escribe con nombre de usuario sin teléfono van con su BSUID de id. */
export function conversationIdFromPhone(phone: string) {
  if (isWhatsAppUserId(phone)) return phone;
  return normalizePhone(phone) || phone.replace(/\D/g, "");
}

/** Destino en la Cloud API: `to` para teléfonos, `recipient` para BSUID. */
function recipientOf(id: string) {
  return isWhatsAppUserId(id) ? { recipient: id } : { to: id };
}

/** Chat de un aviso: por teléfono; sin teléfono, el que ya tiene ese BSUID o uno nuevo con él. */
async function conversationIdFor(phone: string | undefined, userId: string | undefined) {
  if (phone) return conversationIdFromPhone(phone);
  if (!userId) return "";
  const match = await conversations().where("waUserId", "==", userId).limit(1).get();
  return match.docs[0]?.id ?? userId;
}

function compact<T extends Record<string, unknown>>(value: T) {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined),
  ) as T;
}

function inboundText(raw: WebhookMessage) {
  if (raw.text?.body) return raw.text.body;
  if (raw.button?.text) return raw.button.text;
  if (raw.interactive?.button_reply?.title) return raw.interactive.button_reply.title;
  if (raw.interactive?.list_reply?.title) return raw.interactive.list_reply.title;
  if (raw.interactive?.nfm_reply?.body) return raw.interactive.nfm_reply.body;
  if (raw.image?.caption) return raw.image.caption;
  if (raw.video?.caption) return raw.video.caption;
  if (raw.document?.caption) return raw.document.caption;
  if (raw.document?.filename) return raw.document.filename;
  if (raw.type === "location") {
    return [raw.location?.name, raw.location?.address].filter(Boolean).join(" · ") || "[ubicación]";
  }
  if (raw.type === "contacts") {
    return (raw.contacts ?? []).map(contactCard).map((c) => [c.name, ...c.phones].join(" ")).join("\n");
  }
  if (raw.type === "order") return `[pedido · ${raw.order?.product_items?.length ?? 0} productos]`;
  if (raw.type === "system") return raw.system?.body ?? "[system]";
  if (raw.type === "unsupported") return "[unsupported]";
  if (raw.type === "image") return "[foto]";
  if (raw.type === "audio" || raw.type === "voice") return "[audio]";
  if (raw.type === "video") return "[video]";
  if (raw.type === "document") return "[archivo]";
  if (raw.type === "sticker") return "[sticker]";
  // Reacción: el texto es el emoji; vacío si la quitó.
  if (raw.type === "reaction") return raw.reaction?.emoji ?? "";
  if (raw.type && raw.type !== "text") return `[${raw.type}]`;
  return "";
}

/** Texto corto para la lista de chats; el hilo muestra el archivo real. */
function inboundPreview(raw: WebhookMessage, text: string) {
  if (raw.type === "reaction") {
    return raw.reaction?.emoji ? `Reaccionó ${raw.reaction.emoji} a tu mensaje` : "Quitó una reacción";
  }
  if (raw.type === "audio" || raw.type === "voice") return "🎤 Nota de voz";
  if (raw.type === "image") return raw.image?.caption ? `📷 ${raw.image.caption}` : "📷 Foto";
  if (raw.type === "video") return raw.video?.caption ? `🎬 ${raw.video.caption}` : "🎬 Video";
  if (raw.type === "document") return `📎 ${raw.document?.filename || "Archivo"}`;
  if (raw.type === "sticker") return "Sticker";
  if (raw.type === "location") return "📍 Ubicación";
  if (raw.type === "contacts") return "👤 Contacto";
  if (raw.type === "order") return "🛒 Pedido del catálogo";
  if (raw.type === "unsupported") return "Mensaje que WhatsApp no deja ver aquí";
  return text;
}

function contactCard(raw: WebhookSharedContact) {
  return {
    name: raw.name?.formatted_name || raw.name?.first_name || "Contacto",
    phones: (raw.phones ?? []).map((p) => p.phone || p.wa_id || "").filter(Boolean),
  };
}

function inboundExtras(raw: WebhookMessage): Pick<WhatsAppMessage, "fileName" | "location" | "contacts"> {
  const lat = Number(raw.location?.latitude);
  const lng = Number(raw.location?.longitude);
  return {
    fileName: raw.document?.filename || undefined,
    location:
      raw.type === "location" && Number.isFinite(lat) && Number.isFinite(lng)
        ? compact({ latitude: lat, longitude: lng, name: raw.location?.name, address: raw.location?.address })
        : undefined,
    contacts: raw.type === "contacts" && raw.contacts?.length ? raw.contacts.map(contactCard) : undefined,
  };
}

function inboundMedia(raw: WebhookMessage) {
  const id =
    raw.image?.id ||
    raw.audio?.id ||
    raw.video?.id ||
    raw.document?.id ||
    raw.sticker?.id ||
    raw.voice?.id;
  const mime =
    raw.image?.mime_type ||
    raw.audio?.mime_type ||
    raw.video?.mime_type ||
    raw.document?.mime_type ||
    raw.sticker?.mime_type;
  return { mediaId: id, mimeType: mime };
}

export async function listConversations(limit = 200): Promise<WhatsAppConversation[]> {
  const snap = await conversations().orderBy("lastAt", "desc").limit(limit).get();
  return snap.docs.map((doc) => ({
    id: doc.id,
    ...(doc.data() as Omit<WhatsAppConversation, "id">),
  }));
}

export const CONVERSATION_PAGE = 200;

/** Chats por último mensaje, del más reciente; `before` es el id del último chat de la página anterior. */
export async function listConversationPage(options: { limit?: number; before?: string } = {}) {
  const limit = Math.min(Math.max(Math.floor(options.limit ?? CONVERSATION_PAGE), 1), CONVERSATION_PAGE);
  let query = conversations().orderBy("lastAt", "desc");
  if (options.before) {
    const cursor = await conversations().doc(options.before).get();
    if (!cursor.exists) return { conversations: [], hasMore: false };
    query = query.startAfter(cursor);
  }
  const snap = await query.limit(limit + 1).get();
  return {
    conversations: snap.docs.slice(0, limit).map((doc) => ({
      id: doc.id,
      ...(doc.data() as Omit<WhatsAppConversation, "id">),
    })),
    hasMore: snap.docs.length > limit,
  };
}

export const MESSAGE_PAGE_MAX = 100;

/**
 * Una página del hilo en orden cronológico: los `limit` más recientes, o los
 * anteriores al mensaje `before`. El cursor es el documento, no la hora: dos
 * mensajes en el mismo milisegundo no se saltan.
 */
export async function listMessages(
  conversationId: string,
  options: { limit?: number; before?: string } = {},
) {
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 40), 1), MESSAGE_PAGE_MAX);
  let query = messages(conversationId).orderBy("at", "desc");
  if (options.before) {
    const cursor = await messages(conversationId).doc(options.before).get();
    if (!cursor.exists) return { messages: [], hasMore: false };
    query = query.startAfter(cursor);
  }
  const snap = await query.limit(limit + 1).get();
  const docs = snap.docs.slice(0, limit);
  return {
    messages: docs
      .map((doc) => ({
        id: doc.id,
        ...(doc.data() as Omit<WhatsAppMessage, "id">),
      }))
      .reverse(),
    hasMore: snap.docs.length > limit,
  };
}

export async function getConversation(id: string) {
  const snap = await conversations().doc(id).get();
  if (!snap.exists) return null;
  return { id: snap.id, ...(snap.data() as Omit<WhatsAppConversation, "id">) };
}

export async function sendWhatsAppText(input: {
  phone: string;
  text: string;
  by?: string;
  byName?: string;
  claim?: boolean;
}) {
  const settings = await loadGrowthSettings();
  if (!settings.whatsappPhoneNumberId || !settings.whatsappAccessToken) {
    throw Object.assign(new Error("WhatsApp Business aún no está conectado."), {
      status: 503,
    });
  }

  const to = conversationIdFromPhone(input.phone);
  const res = await fetch(`${GRAPH}/${settings.whatsappPhoneNumberId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${settings.whatsappAccessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      ...recipientOf(to),
      type: "text",
      text: { body: input.text },
    }),
  });
  const data = (await res.json()) as {
    messages?: { id: string }[];
    error?: { message?: string };
  };
  if (!res.ok) {
    throw Object.assign(
      new Error(data.error?.message ?? "WhatsApp no aceptó el mensaje."),
      { status: 400 },
    );
  }

  const waId = data.messages?.[0]?.id;
  const at = Date.now();
  const message: WhatsAppMessage = {
    id: waId ?? messages(to).doc().id,
    waId,
    direction: "out",
    type: "text",
    text: input.text,
    at,
    status: "sent",
    billingCategory: "service",
    by: input.by,
  };
  await messages(to).doc(message.id).set(message, { merge: true });
  const existing = await getConversation(to);
  const claim =
    input.claim && input.by && input.by !== "auto" && !existing?.assignedTo
      ? { assignedTo: input.by, assignedName: input.byName ?? "", assignedAt: at }
      : {};
  await conversations().doc(to).set(
    compact({
      id: to,
      phone: to,
      lastMessage: input.text,
      lastDirection: "out",
      lastAt: at,
      lastOutboundAt: at,
      unread: 0,
      ...claim,
    }),
    { merge: true },
  );
  return message;
}

async function whatsappCredentials() {
  const settings = await loadGrowthSettings();
  if (!settings.whatsappPhoneNumberId || !settings.whatsappAccessToken) {
    throw Object.assign(new Error("WhatsApp Business aún no está conectado."), {
      status: 503,
    });
  }
  return { phoneNumberId: settings.whatsappPhoneNumberId, token: settings.whatsappAccessToken };
}

const MEDIA_FAILED: Record<OutboundFileKind, { upload: string; send: string }> = {
  image: { upload: "WhatsApp no recibió la imagen.", send: "WhatsApp no aceptó la imagen." },
  video: { upload: "WhatsApp no recibió el video.", send: "WhatsApp no aceptó el video." },
  document: { upload: "WhatsApp no recibió el archivo.", send: "WhatsApp no aceptó el archivo." },
};

/** Sube un archivo a Meta. El id sirve para enviarlo cuantas veces se quiera durante 30 días. */
export async function uploadWhatsAppMedia(input: { bytes: Buffer; mimeType: string; fileName?: string }) {
  const kind = outboundFileKindOf(input.mimeType);
  const problem = outboundSendError(input.mimeType, input.bytes.byteLength);
  if (!kind || problem) throw Object.assign(new Error(problem), { status: 400 });
  const { phoneNumberId, token } = await whatsappCredentials();
  const form = new FormData();
  form.set("messaging_product", "whatsapp");
  form.set("type", input.mimeType);
  const name =
    kind === "document"
      ? documentFileName(input.fileName, input.mimeType)
      : input.fileName || (kind === "video" ? "video.mp4" : input.mimeType === "image/png" ? "foto.png" : "foto.jpg");
  form.set("file", new Blob([new Uint8Array(input.bytes)], { type: input.mimeType }), name);
  const upload = await fetch(`${GRAPH}/${phoneNumberId}/media`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const uploaded = (await upload.json()) as { id?: string; error?: { message?: string } };
  if (!upload.ok || !uploaded.id) {
    throw Object.assign(new Error(uploaded.error?.message ?? MEDIA_FAILED[kind].upload), { status: 400 });
  }
  return uploaded.id;
}

/** Sube y envía una foto, video o documento con pie opcional. */
export async function sendWhatsAppFile(input: {
  phone: string;
  bytes: Buffer;
  mimeType: string;
  fileName?: string;
  caption?: string;
  by?: string;
  byName?: string;
  claim?: boolean;
}) {
  const mediaId = await uploadWhatsAppMedia(input);
  return sendWhatsAppMedia({ ...input, mediaId });
}

/** Envía un archivo que ya está en Meta (`mediaId` de `uploadWhatsAppMedia`). */
export async function sendWhatsAppMedia(input: {
  phone: string;
  mediaId: string;
  mimeType: string;
  /** Documentos: el nombre con el que le llega al cliente. */
  fileName?: string;
  caption?: string;
  by?: string;
  byName?: string;
  claim?: boolean;
}) {
  const kind = outboundFileKindOf(input.mimeType);
  if (!kind) {
    throw Object.assign(new Error("Solo fotos JPG/PNG, videos MP4 o documentos (PDF, Word, Excel…)."), { status: 400 });
  }
  const { phoneNumberId, token } = await whatsappCredentials();
  const to = conversationIdFromPhone(input.phone);
  const caption = (input.caption?.trim() || "").slice(0, WHATSAPP_CAPTION_MAX);
  const fileName = kind === "document" ? documentFileName(input.fileName, input.mimeType) : undefined;
  const res = await fetch(`${GRAPH}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      ...recipientOf(to),
      type: kind,
      [kind]: compact({ id: input.mediaId, caption: caption || undefined, filename: fileName }),
    }),
  });
  const data = (await res.json()) as {
    messages?: { id: string }[];
    error?: { message?: string };
  };
  if (!res.ok) {
    throw Object.assign(new Error(data.error?.message ?? MEDIA_FAILED[kind].send), { status: 400 });
  }
  const preview =
    kind === "document"
      ? `📎 ${fileName}`
      : kind === "video"
        ? caption ? `🎬 ${caption}` : "🎬 Video"
        : caption ? `📷 ${caption}` : "📷 Foto";

  const waId = data.messages?.[0]?.id;
  const at = Date.now();
  const message: WhatsAppMessage = {
    id: waId ?? messages(to).doc().id,
    waId,
    direction: "out",
    type: kind,
    text: caption,
    at,
    status: "sent",
    mediaId: input.mediaId,
    mimeType: input.mimeType,
    fileName,
    billingCategory: "service",
    by: input.by,
  };
  await messages(to).doc(message.id).set(compact(message), { merge: true });
  const existing = await getConversation(to);
  const claim =
    input.claim && input.by && input.by !== "auto" && !existing?.assignedTo
      ? { assignedTo: input.by, assignedName: input.byName ?? "", assignedAt: at }
      : {};
  await conversations().doc(to).set(
    compact({
      id: to,
      phone: to,
      lastMessage: preview,
      lastDirection: "out",
      lastAt: at,
      lastOutboundAt: at,
      unread: 0,
      ...claim,
    }),
    { merge: true },
  );
  return message;
}

export async function sendWhatsAppTemplate(input: {
  phone: string;
  name: string;
  language: string;
  params?: string[];
  by?: string;
  byName?: string;
  claim?: boolean;
  billingCategory?: "marketing" | "utility" | "authentication";
  /** Cuerpo aprobado en Meta; se guarda en el hilo con las variables resueltas. */
  preview?: string;
}) {
  const settings = await loadGrowthSettings();
  if (!settings.whatsappPhoneNumberId || !settings.whatsappAccessToken) {
    throw Object.assign(new Error("WhatsApp Business aún no está conectado."), {
      status: 503,
    });
  }

  const to = conversationIdFromPhone(input.phone);
  const template: Record<string, unknown> = {
    name: input.name,
    language: { code: input.language || "es" },
  };
  if (input.params?.length) {
    template.components = [
      {
        type: "body",
        parameters: input.params.map((text) => ({ type: "text", text })),
      },
    ];
  }

  const res = await fetch(`${GRAPH}/${settings.whatsappPhoneNumberId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${settings.whatsappAccessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      ...recipientOf(to),
      type: "template",
      template,
    }),
  });
  const data = (await res.json()) as {
    messages?: { id: string }[];
    error?: { message?: string };
  };
  if (!res.ok) {
    throw Object.assign(
      new Error(data.error?.message ?? "WhatsApp no aceptó la plantilla."),
      { status: 400 },
    );
  }

  const waId = data.messages?.[0]?.id;
  const at = Date.now();
  const preview = input.preview?.trim()
    ? input.preview.replace(/\{\{(\d+)\}\}/g, (_, n: string) => input.params?.[Number(n) - 1] ?? "")
    : `Plantilla ${input.name}`;
  const message: WhatsAppMessage = {
    id: waId ?? messages(to).doc().id,
    waId,
    direction: "out",
    type: "template",
    text: preview,
    at,
    status: "sent",
    templateName: input.name,
    billingCategory: input.billingCategory ?? "marketing",
    by: input.by,
  };
  await messages(to).doc(message.id).set(message, { merge: true });
  const existing = await getConversation(to);
  const claim =
    input.claim && input.by && !existing?.assignedTo
      ? { assignedTo: input.by, assignedName: input.byName ?? "", assignedAt: at }
      : {};
  await conversations().doc(to).set(
    compact({
      id: to,
      phone: to,
      lastMessage: preview,
      lastDirection: "out",
      lastAt: at,
      lastOutboundAt: at,
      unread: 0,
      ...claim,
    }),
    { merge: true },
  );
  return message;
}

export async function fetchWhatsAppMedia(mediaId: string) {
  const settings = await loadGrowthSettings();
  if (!settings.whatsappAccessToken) {
    throw Object.assign(new Error("WhatsApp Business aún no está conectado."), {
      status: 503,
    });
  }
  const meta = await fetch(`${GRAPH}/${mediaId}`, {
    headers: { Authorization: `Bearer ${settings.whatsappAccessToken}` },
  });
  const info = (await meta.json()) as { url?: string; mime_type?: string; error?: { message?: string } };
  if (!meta.ok || !info.url) {
    throw Object.assign(new Error(info.error?.message ?? "No se pudo abrir el archivo."), {
      status: 400,
    });
  }
  const file = await fetch(info.url, {
    headers: { Authorization: `Bearer ${settings.whatsappAccessToken}` },
  });
  if (!file.ok || !file.body) {
    throw Object.assign(new Error("WhatsApp no entregó el archivo."), { status: 400 });
  }
  // Se reenvía en streaming: un documento llega a 100 MB y Cloud Run corta
  // las respuestas armadas en memoria a partir de 32 MB.
  return {
    contentType: info.mime_type || file.headers.get("content-type") || "application/octet-stream",
    contentLength: file.headers.get("content-length") ?? "",
    body: file.body,
  };
}

export async function updateConversation(
  id: string,
  patch: Partial<WhatsAppConversation>,
) {
  await conversations().doc(id).set(compact({ ...patch, id }), { merge: true });
  return getConversation(id);
}

type MediaBlob = { id?: string; caption?: string; mime_type?: string; filename?: string };

type WebhookSharedContact = {
  name?: { formatted_name?: string; first_name?: string };
  phones?: { phone?: string; wa_id?: string }[];
};

type WebhookMessage = {
  /** Falta si la persona usa nombre de usuario y Meta no comparte el número. */
  from?: string;
  /** BSUID: siempre viene. */
  from_user_id?: string;
  id?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  button?: { text?: string };
  interactive?: {
    button_reply?: { title?: string };
    list_reply?: { title?: string };
    nfm_reply?: { body?: string };
  };
  location?: { latitude?: number | string; longitude?: number | string; name?: string; address?: string };
  contacts?: WebhookSharedContact[];
  order?: { product_items?: unknown[] };
  system?: { body?: string };
  image?: MediaBlob;
  audio?: MediaBlob;
  video?: MediaBlob;
  document?: MediaBlob;
  sticker?: MediaBlob;
  reaction?: { message_id?: string; emoji?: string };
  voice?: MediaBlob;
  referral?: WebhookReferral;
  /** Viene cuando el cliente responde citando un mensaje. */
  context?: { from?: string; id?: string };
  /** En `unsupported`: por qué Meta no entrega el contenido. */
  errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
};

function unsupportedReason(raw: WebhookMessage) {
  if (raw.type !== "unsupported") return undefined;
  const error = raw.errors?.[0];
  if (!error) return undefined;
  const detail = error.error_data?.details || error.message || error.title;
  return [error.code, detail].filter(Boolean).join(" · ") || undefined;
}

/** Objeto `referral` de Meta (Click-to-WhatsApp). Todos los campos son opcionales. */
type WebhookReferral = {
  source_url?: string;
  source_id?: string;
  source_type?: string;
  headline?: string;
  body?: string;
  media_type?: string;
  image_url?: string;
  video_url?: string;
  thumbnail_url?: string;
  ctwa_clid?: string;
};

function clean(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** Normaliza el referral de Meta. Devuelve undefined si no trae nada útil. */
export function normalizeReferral(raw: WebhookReferral | undefined, at: number): WhatsAppReferral | undefined {
  if (!raw) return undefined;
  const referral: WhatsAppReferral = {
    sourceUrl: clean(raw.source_url),
    sourceId: clean(raw.source_id),
    sourceType: clean(raw.source_type),
    headline: clean(raw.headline),
    body: clean(raw.body),
    mediaType: clean(raw.media_type),
    imageUrl: clean(raw.image_url),
    videoUrl: clean(raw.video_url),
    thumbnailUrl: clean(raw.thumbnail_url),
    ctwaClid: clean(raw.ctwa_clid),
    at,
  };
  const hasContent = Object.entries(referral).some(([key, value]) => key !== "at" && value !== undefined);
  return hasContent ? referral : undefined;
}

type WebhookContact = {
  profile?: { name?: string; username?: string };
  wa_id?: string;
  user_id?: string;
};

type WebhookStatus = {
  id?: string;
  status?: string;
  timestamp?: string;
  recipient_id?: string;
  recipient_user_id?: string;
};

export async function ingestWhatsAppWebhook(payload: unknown) {
  const root = payload as {
    entry?: {
      /** Id de la cuenta de WhatsApp Business. */
      id?: string;
      changes?: {
        value?: {
          contacts?: WebhookContact[];
          messages?: WebhookMessage[];
          statuses?: WebhookStatus[];
        };
      }[];
    }[];
  };

  const settings = await loadGrowthSettings();
  const seen: string[] = [];

  for (const entry of root.entry ?? []) {
    await rememberWhatsAppAccount(entry.id).catch(() => undefined);
    for (const change of entry.changes ?? []) {
      const value = change.value;
      const contacts = value?.contacts ?? [];
      for (const status of value?.statuses ?? []) {
        if (!status.id) continue;
        const phone = await conversationIdFor(status.recipient_id, status.recipient_user_id);
        if (!phone) continue;
        await messages(phone).doc(status.id).set(
          compact({ status: status.status, waId: status.id }),
          { merge: true },
        );
      }
      for (const raw of value?.messages ?? []) {
        if (!raw.id) continue;
        const phone = await conversationIdFor(raw.from, raw.from_user_id);
        if (!phone) continue;
        const contact = contacts.find(
          (item) =>
            (raw.from && item.wa_id === raw.from) || (raw.from_user_id && item.user_id === raw.from_user_id),
        );
        const name = contact?.profile?.name || contact?.profile?.username || "";
        // Sin teléfono no hay a quién atribuir el lead ni con qué cruzar en Meta.
        const knownPhone = isWhatsAppUserId(phone) ? undefined : phone;
        const text = inboundText(raw);
        const media = inboundMedia(raw);
        const at = raw.timestamp ? Number(raw.timestamp) * 1000 : Date.now();
        const referral = normalizeReferral(raw.referral, at);

        // Las reacciones también traen `context`, pero ya van por `reactionTo`.
        const replyTo = raw.type !== "reaction" ? raw.context?.id : undefined;
        const [existing, quoted] = await Promise.all([
          conversations().doc(phone).get(),
          replyTo ? messages(phone).doc(replyTo).get() : null,
        ]);
        const isFirst = !existing.exists;
        const prev = existing.data() as WhatsAppConversation | undefined;

        const message: WhatsAppMessage = {
          id: raw.id,
          waId: raw.id,
          direction: "in",
          type: raw.type ?? "text",
          text,
          at,
          status: "received",
          mediaId: media.mediaId,
          mimeType: media.mimeType,
          ...inboundExtras(raw),
          reactionTo: raw.type === "reaction" ? raw.reaction?.message_id : undefined,
          replyTo,
          quote: replyTo
            ? compact(quoteOf(quoted?.exists ? (quoted.data() as WhatsAppMessage) : undefined))
            : undefined,
          // Va en el mensaje además de en la conversación: así el hilo muestra
          // de qué anuncio entró cada vez, aunque luego llegue por otro.
          referral: referral ? compact(referral) : undefined,
          unsupportedReason: unsupportedReason(raw),
        };
        await messages(phone).doc(raw.id).set(compact(message), { merge: true });
        // La reacción también se cuelga del mensaje original para verla en su burbuja.
        if (raw.type === "reaction" && raw.reaction?.message_id) {
          // update() y no set(): si el mensaje original no está guardado, no crear un hueco.
          await messages(phone)
            .doc(raw.reaction.message_id)
            .update({ reaction: raw.reaction.emoji ?? "" })
            .catch(() => undefined);
        }

        const source = referral || prev?.source === "ad" ? "ad" : prev?.source ?? "organic";
        const attribution: AttributionSnapshot = {
          ...(prev?.attribution ?? {}),
          ...(referral?.ctwaClid ? { fbclid: referral.ctwaClid } : {}),
          utmSource: referral ? "facebook" : prev?.attribution?.utmSource,
          utmMedium: referral ? "paid" : prev?.attribution?.utmMedium,
          utmCampaign: referral?.headline ?? prev?.attribution?.utmCampaign,
        };

        const unread = (prev?.unread ?? 0) + 1;
        const desk = prev?.desk ?? "sales";
        const sold = prev?.status === "sold";
        const closed = prev?.status === "closed" && !sold;
        const supportReopen =
          desk === "support" && (prev?.supportStatus ?? "open") === "resolved"
            ? { supportStatus: "open" as const }
            : {};
        await conversations().doc(phone).set(
          compact({
            id: phone,
            phone,
            waUserId: raw.from_user_id,
            name: name || prev?.name || phone,
            lastMessage: inboundPreview(raw, text),
            lastDirection: "in",
            lastAt: at,
            lastInboundAt: at,
            snoozedUntil: 0,
            unread,
            status: closed ? "interested" : (prev?.status ?? "new"),
            desk,
            source,
            attribution,
            ...supportReopen,
          }),
          { merge: true },
        );
        // update() reemplaza el mapa completo; set({merge}) mezclaría campo a
        // campo y un anuncio nuevo sin `body` heredaría el del anterior.
        if (referral) {
          await conversations().doc(phone).update({ referral: compact(referral) });
        }

        // Una creadora respondiendo no es un cliente: ni lead ni evento para los anuncios.
        if (desk !== "creators") {
          const lead = await upsertLead({
            source: source === "ad" ? "ad" : "whatsapp",
            name: name || prev?.name,
            phone: knownPhone,
            attribution,
            lastEvent: referral ? "Lead" : "Contact",
            conversationId: phone,
            status: "interested",
          });
          if (lead) {
            await conversations().doc(phone).set({ leadId: lead.id }, { merge: true });
          }

          // Un evento por persona que llega (o por clic nuevo en un anuncio), no por cada mensaje.
          if (isFirst || referral) {
            await sendMetaEvent({
              name: "Lead",
              eventId: raw.id,
              actionSource: "chat",
              sourceUrl: referral?.sourceUrl,
              user: { phone: knownPhone, firstName: name },
              attribution,
              data: {
                content_name: referral?.headline || "WhatsApp",
                content_category: "whatsapp",
              },
            }).catch(() => undefined);
          }
        }

        if (isFirst) {
          await sendFirstReply(phone, settings.whatsappWelcome);
        } else if (raw.type !== "reaction") {
          await recordWelcomeReply(phone, prev?.welcomeTest, at).catch(() => undefined);
        }

        seen.push(phone);
      }
    }
  }

  return seen;
}

/** Solo cuenta para la prueba A/B si WhatsApp aceptó el mensaje. */
async function sendFirstReply(phone: string, welcome: string) {
  const reply = await firstReplyFor(phone, welcome);
  if (!reply.text) return;
  try {
    await sendWhatsAppText({ phone, text: reply.text, by: "auto" });
  } catch {
    return;
  }
  if (reply.variant && reply.run) {
    await recordWelcomeSent(phone, { run: reply.run, variant: reply.variant }).catch(() => undefined);
  }
}

export function webhookUrl(origin: string) {
  return `${origin.replace(/\/$/, "")}/api/whatsapp/webhook`;
}

export async function setWhatsAppTwoStepPin(pin: string) {
  const digits = pin.replace(/\D/g, "");
  if (!/^\d{6}$/.test(digits)) {
    throw Object.assign(new Error("El PIN debe ser de 6 números."), { status: 400 });
  }
  const settings = await loadGrowthSettings();
  if (!settings.whatsappPhoneNumberId || !settings.whatsappAccessToken) {
    throw Object.assign(new Error("WhatsApp Business aún no está conectado."), {
      status: 503,
    });
  }

  const headers = {
    Authorization: `Bearer ${settings.whatsappAccessToken}`,
    "Content-Type": "application/json",
  };
  const id = settings.whatsappPhoneNumberId;
  const pinBody = JSON.stringify({ pin: digits });

  const setPin = await fetch(`${GRAPH}/${id}`, {
    method: "POST",
    headers,
    body: pinBody,
  });
  const setData = (await setPin.json()) as { success?: boolean; error?: { message?: string } };
  if (!setPin.ok) {
    throw Object.assign(new Error(setData.error?.message ?? "WhatsApp no aceptó el PIN."), {
      status: 400,
    });
  }

  const register = await fetch(`${GRAPH}/${id}/register`, {
    method: "POST",
    headers,
    body: JSON.stringify({ messaging_product: "whatsapp", pin: digits }),
  });
  const registerData = (await register.json()) as { success?: boolean; error?: { message?: string } };
  if (!register.ok) {
    throw Object.assign(
      new Error(registerData.error?.message ?? "WhatsApp no registró el número con ese PIN."),
      { status: 400 },
    );
  }

  await adminDb().doc("settings/whatsappSecurity").set(
    { twoStepSetAt: Date.now(), method: "pin+register", isPinEnabled: true },
    { merge: true },
  );
  return { ok: true as const };
}

export async function loadWhatsAppSecurity() {
  const snap = await adminDb().doc("settings/whatsappSecurity").get();
  const data = snap.data() as { twoStepSetAt?: number } | undefined;
  return {
    twoStep: Boolean(data?.twoStepSetAt),
    twoStepSetAt: Number(data?.twoStepSetAt ?? 0),
  };
}

export type { WhatsAppReferral };
