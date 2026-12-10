import { COLLECTIONS } from "@/commerce/paths";
import {
  RESUME_PURCHASE_RECIPIENTS,
  RESUME_PURCHASE_TEMPLATES,
  greetingName,
  type ResumePurchaseRow,
} from "@/commerce/resumePurchase";
import { WINDOW_MS } from "@/crm/labels";
import { adminDb } from "@/lib/firebaseAdmin";
import { addCrmNote } from "./crm";
import { getConversation, sendWhatsAppTemplate } from "./whatsapp";

/** Quién ya recibió la tanda (`sent[id]`) y el último fallo. Solo Admin SDK. */
const DOC = `${COLLECTIONS.settings}/resumePurchase`;

type SentEntry = { at: number; template: string; by: string };
type StateDoc = { sent?: Record<string, SentEntry>; errors?: Record<string, string> };

async function loadState(): Promise<StateDoc> {
  const snap = await adminDb().doc(DOC).get();
  return snap.exists ? (snap.data() as StateDoc) : {};
}

export async function listResumePurchase(): Promise<ResumePurchaseRow[]> {
  const state = await loadState();
  const now = Date.now();
  return Promise.all(
    RESUME_PURCHASE_RECIPIENTS.map(async (item) => {
      const conversation = await getConversation(item.id);
      const greet = item.greet === undefined ? greetingName(conversation?.name) : item.greet;
      const row: ResumePurchaseRow = {
        id: item.id,
        name: conversation?.name || item.id,
        reason: item.reason,
        greet,
        state: "pending",
      };
      const sent = state.sent?.[item.id];
      if (sent) return { ...row, state: "sent", sentAt: sent.at };
      if (!conversation) return { ...row, state: "missing" };
      if (conversation.status === "sold") return { ...row, state: "sold" };
      // Si escribió hace poco el vendedor ya está en el chat: la plantilla sobra.
      const lastIn = conversation.lastInboundAt ?? 0;
      if (lastIn && now - lastIn < WINDOW_MS) return { ...row, state: "recent" };
      const error = state.errors?.[item.id];
      return error ? { ...row, error } : row;
    }),
  );
}

/** Manda la plantilla a los pendientes, uno por uno. Nunca repite a quien ya la recibió. */
export async function sendResumePurchase(staff: { uid: string; name: string }) {
  const rows = await listResumePurchase();
  const pending = rows.filter((row) => row.state === "pending");
  let sent = 0;
  let failed = 0;

  for (const row of pending) {
    const template = row.greet ? RESUME_PURCHASE_TEMPLATES.named : RESUME_PURCHASE_TEMPLATES.plain;
    const ref = adminDb().doc(DOC);
    try {
      await sendWhatsAppTemplate({
        phone: row.id,
        name: template.name,
        language: template.language,
        params: row.greet ? [row.greet] : [],
        preview: template.body,
        billingCategory: template.billingCategory,
        by: staff.uid,
        byName: staff.name,
        claim: false,
      });
      sent += 1;
      await ref.set(
        { sent: { [row.id]: { at: Date.now(), template: template.name, by: staff.uid } }, errors: { [row.id]: "" } },
        { merge: true },
      );
      await addCrmNote({
        phone: row.id,
        text: `${staff.name} envió «Retomar compra» desde Automatizaciones.`,
        by: staff.uid,
        byName: staff.name,
        kind: "system",
      }).catch(() => undefined);
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.message : "WhatsApp no aceptó la plantilla.";
      await ref.set({ errors: { [row.id]: message.slice(0, 200) } }, { merge: true });
    }
    // Ritmo suave: Meta limita los envíos en ráfaga por número.
    await new Promise((resolve) => setTimeout(resolve, 400));
  }

  return { sent, failed, rows: await listResumePurchase() };
}
