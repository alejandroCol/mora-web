import { COLLECTIONS } from "@/commerce/paths";
import { CRM_SEARCH_MIN, foldSearch } from "@/crm/search";
import type { WhatsAppConversation } from "@/growth/types";
import { adminDb } from "@/lib/firebaseAdmin";

/** Cuánto vive en memoria el texto de los hilos: buscar letra por letra no relee miles de mensajes. */
const MESSAGES_TTL_MS = 60_000;
const RESULTS_MAX = 120;
const SNIPPET_SIDE = 48;

type IndexedMessage = { conversationId: string; text: string; folded: string; at: number };

let messageIndex: { at: number; load: Promise<IndexedMessage[]> } | null = null;

function loadMessageIndex() {
  if (messageIndex && Date.now() - messageIndex.at < MESSAGES_TTL_MS) return messageIndex.load;
  const load = adminDb()
    .collectionGroup("messages")
    .select("text", "fileName", "at")
    .get()
    .then((snap) =>
      snap.docs.flatMap((doc) => {
        const chat = doc.ref.parent.parent;
        if (!chat || chat.parent.id !== COLLECTIONS.whatsappConversations) return [];
        const text = [doc.get("text"), doc.get("fileName")].filter((part) => typeof part === "string" && part).join(" ");
        if (!text) return [];
        return [{ conversationId: chat.id, text, folded: foldSearch(text), at: Number(doc.get("at")) || 0 }];
      }),
    );
  messageIndex = { at: Date.now(), load };
  load.catch(() => {
    if (messageIndex?.load === load) messageIndex = null;
  });
  return load;
}

/** El trozo del mensaje alrededor de lo que se buscó. `folded` mide lo mismo que `text` salvo letras raras. */
function snippetOf(message: IndexedMessage, folded: string) {
  const at = message.folded.indexOf(folded);
  const clean = message.text.replace(/\s+/g, " ");
  if (at < 0 || message.folded.length !== message.text.length) return clean.slice(0, SNIPPET_SIDE * 2);
  const start = Math.max(0, at - SNIPPET_SIDE);
  const end = Math.min(message.text.length, at + folded.length + SNIPPET_SIDE);
  return `${start > 0 ? "…" : ""}${message.text.slice(start, end).replace(/\s+/g, " ").trim()}${end < message.text.length ? "…" : ""}`;
}

/**
 * Busca en todos los chats (todas las mesas y canales): nombre, teléfono,
 * @usuario, dueño, último mensaje y el texto de cada mensaje del hilo.
 * Sin tildes ni mayúsculas: «sistecredito» encuentra «Sistecrédito».
 */
export async function searchCrmConversations(raw: string) {
  const folded = foldSearch(raw.trim());
  const handle = folded.replace(/^@/, "");
  const digits = raw.replace(/\D/g, "");
  if (folded.length < CRM_SEARCH_MIN) return { conversations: [], snippets: {} as Record<string, string> };

  const [chatsSnap, messages] = await Promise.all([
    adminDb().collection(COLLECTIONS.whatsappConversations).get(),
    loadMessageIndex(),
  ]);

  const snippets: Record<string, string> = {};
  const lastHit = new Map<string, number>();
  for (const message of messages) {
    if (!message.folded.includes(folded)) continue;
    if ((lastHit.get(message.conversationId) ?? -1) >= message.at) continue;
    lastHit.set(message.conversationId, message.at);
    snippets[message.conversationId] = snippetOf(message, folded);
  }

  const found: WhatsAppConversation[] = [];
  for (const doc of chatsSnap.docs) {
    const chat = { id: doc.id, ...(doc.data() as Omit<WhatsAppConversation, "id">) };
    const fields =
      foldSearch(chat.name ?? "").includes(folded) ||
      (handle !== "" && foldSearch(chat.igUsername ?? "").includes(handle)) ||
      foldSearch(chat.lastMessage ?? "").includes(folded) ||
      foldSearch(chat.assignedName ?? "").includes(folded) ||
      (digits.length >= 3 && ((chat.phone ?? "").includes(digits) || chat.id.includes(digits)));
    if (fields || snippets[chat.id]) found.push(chat);
  }

  found.sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0));
  const conversations = found.slice(0, RESULTS_MAX);
  const kept = new Set(conversations.map((chat) => chat.id));
  for (const id of Object.keys(snippets)) if (!kept.has(id)) delete snippets[id];
  return { conversations, snippets };
}
