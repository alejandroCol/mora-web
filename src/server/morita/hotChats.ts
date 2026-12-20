import { COLLECTIONS } from "@/commerce/paths";
import type { MoritaChatRow, MoritaPrepared } from "@/commerce/morita";
import { RESUME_PURCHASE_TEMPLATES, greetingName } from "@/commerce/resumePurchase";
import { WINDOW_MS } from "@/crm/labels";
import type { WhatsAppConversation } from "@/growth/types";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { addCrmNote } from "../crm";
import { getConversation, sendWhatsAppTemplate } from "../whatsapp";
import { callLlm, moritaConfigured } from "./llm";

const DOC = `${COLLECTIONS.settings}/moritaPrepare`;
const RESUME_DOC = `${COLLECTIONS.settings}/resumePurchase`;
const DAY = 24 * 60 * 60 * 1000;
const MAX_CANDIDATES = 30;

type SentEntry = { at: number; template: string; by: string };
type Stored = {
  preparedAt?: number;
  source?: "ai" | "rules";
  rows?: Omit<MoritaChatRow, "state" | "sentAt" | "error">[];
  sent?: Record<string, SentEntry>;
  errors?: Record<string, string>;
};

async function loadState() {
  const [mine, legacy] = await Promise.all([adminDb().doc(DOC).get(), adminDb().doc(RESUME_DOC).get()]);
  return {
    mine: (mine.exists ? mine.data() : {}) as Stored,
    // Quien ya recibió «Retomar compra» en cualquier tanda no se repite.
    legacySent: ((legacy.exists ? legacy.data() : {}) as Stored).sent ?? {},
  };
}

/** Reglas baratas (sin IA): chats de Ventas por WhatsApp con intención, fuera de la ventana de 24 h y no más viejos de 10 días. */
async function candidates(now: number) {
  const { mine, legacySent } = await loadState();
  const snap = await adminDb()
    .collection(COLLECTIONS.whatsappConversations)
    .where("status", "in", ["interested", "quoted"])
    .limit(300)
    .get();
  return snap.docs
    .map((doc) => ({ id: doc.id, ...(doc.data() as Omit<WhatsAppConversation, "id">) }))
    .filter((c) => {
      if (c.channel && c.channel !== "whatsapp") return false;
      if (c.desk && c.desk !== "sales") return false;
      if (!/^\d{8,15}$/.test(c.id) && !/^[A-Z]{2}\./.test(c.id)) return false;
      if (mine.sent?.[c.id] || legacySent[c.id]) return false;
      const lastIn = c.lastInboundAt ?? 0;
      return lastIn > 0 && now - lastIn >= WINDOW_MS && now - lastIn <= 10 * DAY;
    })
    .map((c) => {
      const heat = (c.status === "quoted" ? 2 : 1) + (c.interest && c.interest !== "unknown" ? 1 : 0) + (c.orderId ? 1 : 0);
      return { c, heat };
    })
    .sort((a, b) => b.heat - a.heat || (b.c.lastInboundAt ?? 0) - (a.c.lastInboundAt ?? 0))
    .slice(0, MAX_CANDIDATES);
}

function ruleReason(c: WhatsAppConversation) {
  const parts = [c.status === "quoted" ? "Ya tiene cotización" : "Mostró interés"];
  if (c.interest && c.interest !== "unknown") parts.push(`pregunta por ${c.interest}`);
  if (c.orderId) parts.push("armó pedido");
  return parts.join("; ");
}

/**
 * Una sola llamada a la IA con líneas compactas (índice en vez de id, mensaje a 90 caracteres)
 * que devuelve calor 0-3 y motivo corto. Si falla, quedan las reglas.
 */
async function rate(list: { c: WhatsAppConversation; heat: number }[]) {
  const lines = list
    .map(({ c }, i) => {
      const days = Math.round(((Date.now() - (c.lastInboundAt ?? 0)) / DAY) * 10) / 10;
      const last = (c.lastMessage || "").replace(/\s+/g, " ").slice(0, 90);
      return `${i}|${c.status}|${c.interest ?? "?"}|${days}d|${c.orderId ? "pedido" : "-"}|${last}`;
    })
    .join("\n");
  const response = await callLlm({
    messages: [
      {
        role: "system",
        content:
          'Calificas chats de ventas de anillos inteligentes. Cada línea: idx|estado|interés|días sin escribir|pedido|último mensaje. Calor 0 (frío/no comprará/ya resuelto) a 3 (muy probable de comprar). Responde SOLO JSON: [{"i":idx,"h":0-3,"r":"motivo en ≤8 palabras"}].',
      },
      { role: "user", content: lines },
    ],
    maxTokens: 1200,
  });
  const json = response.content.match(/\[[\s\S]*\]/)?.[0] ?? "[]";
  const parsed = JSON.parse(json) as { i: number; h: number; r: string }[];
  return new Map(parsed.map((p) => [p.i, { h: Math.min(3, Math.max(0, Math.round(p.h))), r: String(p.r ?? "").slice(0, 80) }]));
}

/** «Morita, preparar chats»: arma y guarda la lista de chats calientes. No envía nada. */
export async function prepareHotChats() {
  const now = Date.now();
  const list = await candidates(now);
  let ratings = new Map<number, { h: number; r: string }>();
  let source: "ai" | "rules" = "rules";
  if (list.length && moritaConfigured()) {
    try {
      ratings = await rate(list);
      source = "ai";
    } catch {
      /* sin IA, valen las reglas */
    }
  }
  const rows = list
    .map(({ c, heat }, i) => {
      const rating = ratings.get(i);
      const score = rating ? rating.h : Math.min(3, heat);
      return {
        id: c.id,
        name: c.name || c.id,
        reason: rating?.r || ruleReason(c),
        heat: score as 0 | 1 | 2 | 3,
        greet: greetingName(c.name),
      };
    })
    .filter((row): row is typeof row & { heat: 1 | 2 | 3 } => row.heat >= (source === "ai" ? 2 : 1))
    .sort((a, b) => b.heat - a.heat);
  await adminDb().doc(DOC).set({ preparedAt: now, source, rows, errors: {} }, { merge: true });
  return getPrepared();
}

export async function getPrepared(): Promise<MoritaPrepared | null> {
  const { mine, legacySent } = await loadState();
  if (!mine.rows) return null;
  const now = Date.now();
  const rows: MoritaChatRow[] = await Promise.all(
    mine.rows.map(async (row) => {
      const base: MoritaChatRow = { ...row, state: "pending" };
      const sent = mine.sent?.[row.id] ?? legacySent[row.id];
      if (sent) return { ...base, state: "sent", sentAt: sent.at };
      const conversation = await getConversation(row.id);
      if (!conversation) return { ...base, state: "missing" };
      if (conversation.status === "sold") return { ...base, state: "sold" };
      // Si escribió hace poco el vendedor ya está en el chat: la plantilla sobra.
      if (now - (conversation.lastInboundAt ?? 0) < WINDOW_MS) return { ...base, state: "recent" };
      const error = mine.errors?.[row.id];
      return error ? { ...base, error } : base;
    }),
  );
  return { preparedAt: mine.preparedAt ?? 0, source: mine.source ?? "rules", rows };
}

/** Reclama el chat antes de enviar: dos pestañas o «Retomar compra» a la vez no pueden duplicar. */
async function claim(id: string, entry: SentEntry) {
  const mine = adminDb().doc(DOC);
  const legacy = adminDb().doc(RESUME_DOC);
  return adminDb().runTransaction(async (tx) => {
    const [a, b] = await Promise.all([tx.get(mine), tx.get(legacy)]);
    const taken = (a.data() as Stored | undefined)?.sent?.[id] || (b.data() as Stored | undefined)?.sent?.[id];
    if (taken) return false;
    tx.set(mine, { sent: { [id]: entry } }, { merge: true });
    tx.set(legacy, { sent: { [id]: entry } }, { merge: true });
    return true;
  });
}

async function release(id: string) {
  await Promise.all(
    [DOC, RESUME_DOC].map((path) => adminDb().doc(path).set({ sent: { [id]: FieldValue.delete() } }, { merge: true })),
  );
}

/** Manda «Retomar compra» a los pendientes de la lista preparada. Solo por el botón del super admin. */
export async function sendPrepared(staff: { uid: string; name: string }) {
  const prepared = await getPrepared();
  const pending = prepared?.rows.filter((row) => row.state === "pending") ?? [];
  let sent = 0;
  let failed = 0;
  for (const row of pending) {
    // Revalida justo antes de enviar: el chat pudo cerrarse, comprar o escribir mientras tanto.
    const now = Date.now();
    const live = await getConversation(row.id);
    const lastIn = live?.lastInboundAt ?? 0;
    if (
      !live ||
      (live.status !== "interested" && live.status !== "quoted") ||
      now - lastIn < WINDOW_MS ||
      now - lastIn > 10 * DAY
    ) {
      continue;
    }
    const template = row.greet ? RESUME_PURCHASE_TEMPLATES.named : RESUME_PURCHASE_TEMPLATES.plain;
    const entry = { at: now, template: template.name, by: staff.uid };
    if (!(await claim(row.id, entry))) continue;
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
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.message : "WhatsApp no aceptó la plantilla.";
      // No salió: se libera el chat para poder reintentar.
      await release(row.id).catch(() => undefined);
      await adminDb().doc(DOC).set({ errors: { [row.id]: message.slice(0, 200) } }, { merge: true }).catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 400));
      continue;
    }
    // Ya salió: lo que falle después (nota, errores) no vuelve a marcarlo como pendiente.
    sent += 1;
    await adminDb().doc(DOC).set({ errors: { [row.id]: "" } }, { merge: true }).catch(() => undefined);
    await addCrmNote({
      phone: row.id,
      text: `${staff.name} envió «Retomar compra» desde Morita.`,
      by: staff.uid,
      byName: staff.name,
      kind: "system",
    }).catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return { sent, failed, prepared: await getPrepared() };
}
