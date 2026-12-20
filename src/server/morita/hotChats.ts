import { COLLECTIONS } from "@/commerce/paths";
import { SOLD_STATUSES } from "@/commerce/salesAnalytics";
import type { MoritaChatRow, MoritaPrepared } from "@/commerce/morita";
import { RESUME_PURCHASE_TEMPLATES, greetingName } from "@/commerce/resumePurchase";
import { WINDOW_MS } from "@/crm/labels";
import type { WhatsAppConversation } from "@/growth/types";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { addCrmNote } from "../crm";
import { getConversation, listMessages, sendWhatsAppTemplate, sendWhatsAppText } from "../whatsapp";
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

/** Solo se miran chats que escribieron en los últimos 3 días (y ya fuera de la ventana de 24 h). */
const MAX_AGE = 3 * DAY;
/** Dentro de la ventana, que Mora haya escrito hace al menos 2 h para no insistir encima. */
const MIN_QUIET = 2 * 60 * 60 * 1000;

type SendMode = "template" | "text";

/**
 * ¿Esta persona ya tiene una venta con el pago completado (pagado, en camino o entregado)?
 * Mira el pedido ligado al chat y, por teléfono o correo, cualquier pedido cobrado: así no se le
 * escribe a quien ya compró aunque el chat siga marcado como «Interesado».
 */
async function hasPaidOrder(c: Pick<WhatsAppConversation, "id" | "orderId" | "phone" | "email">): Promise<boolean> {
  const orders = adminDb().collection(COLLECTIONS.orders);
  const checks: Promise<boolean>[] = [];
  if (c.orderId) {
    checks.push(
      orders
        .doc(c.orderId)
        .get()
        .then((doc) => doc.exists && SOLD_STATUSES.includes((doc.data() as { status: never }).status)),
    );
  }
  const digits = (/^\d+$/.test(c.id) ? c.id : c.phone || "").replace(/\D/g, "");
  if (digits.length >= 10) {
    const national = digits.startsWith("57") && digits.length >= 12 ? digits.slice(2) : digits;
    const variants = [`57${national}`, national, `+57${national}`, `+57 ${national}`];
    checks.push(
      orders
        .where("customer.phone", "in", variants)
        .where("status", "in", SOLD_STATUSES)
        .limit(1)
        .get()
        .then((snap) => !snap.empty),
    );
  }
  const email = c.email?.trim().toLowerCase();
  if (email) {
    checks.push(
      orders
        .where("customer.email", "==", email)
        .where("status", "in", SOLD_STATUSES)
        .limit(1)
        .get()
        .then((snap) => !snap.empty),
    );
  }
  // Si una consulta falla, se trata como «no compró»: el envío igual revisa el estado del chat.
  const results = await Promise.all(checks.map((check) => check.catch(() => false)));
  return results.some(Boolean);
}

/**
 * Cómo se le puede escribir: `template` fuera de las 24 h; `text` dentro de la ventana solo si Mora
 * habló de último (si el cliente es quien escribió, el vendedor debe responderle, no mandarle esto).
 */
function modeOf(
  c: Pick<WhatsAppConversation, "lastInboundAt" | "lastAt" | "lastDirection">,
  now: number,
): SendMode | null {
  const age = now - (c.lastInboundAt ?? 0);
  if (!c.lastInboundAt || age > MAX_AGE) return null;
  if (age >= WINDOW_MS) return "template";
  return c.lastDirection === "out" && now - (c.lastAt ?? now) >= MIN_QUIET ? "text" : null;
}

type Candidate = { c: WhatsAppConversation; transcript: string; payIntent: boolean; form: boolean };

/** Señales en la conversación: lo que el cliente dijo y lo que Mora ya le mandó. */
const PAY_RE = /ya (voy a|te voy a|lo voy a|pago|pagué|pague|transfer)|voy a pagar|(te|le) (pago|transfiero)|pagar(é|e) (hoy|ma[ñn]ana)|env[ií]ame el (link|enlace)|c[oó]mo pago|link de pago|nequi|transferencia|quiero (comprar|pedir|el pedido)|lo quiero|me lo llevo/i;
const FORM_RE = /formulario|nombre completo|c[eé]dula|direcci[oó]n|ciudad|barrio|datos para|medidor|talla|tallas|sizer/i;

/**
 * Chats de Ventas por WhatsApp de los últimos 3 días, sin la plantilla y sin comprar. Se lee el hilo
 * (últimos 8 mensajes) y solo pasan los que tienen formulario de datos, charla de medidor/talla o
 * intención de pagar. Quien solo preguntó el precio se queda fuera sin gastar nada de IA.
 */
async function candidates(now: number): Promise<Candidate[]> {
  const { mine, legacySent } = await loadState();
  const snap = await adminDb()
    .collection(COLLECTIONS.whatsappConversations)
    .where("lastInboundAt", ">=", now - MAX_AGE)
    .limit(250)
    .get();
  const base = snap.docs
    .map((doc) => ({ id: doc.id, ...(doc.data() as Omit<WhatsAppConversation, "id">) }))
    .filter((c) => {
      if (c.channel && c.channel !== "whatsapp") return false;
      if (c.desk && c.desk !== "sales") return false;
      if (c.status === "sold" || c.status === "closed") return false;
      if (!/^\d{8,15}$/.test(c.id) && !/^[A-Z]{2}\./.test(c.id)) return false;
      if (mine.sent?.[c.id] || legacySent[c.id]) return false;
      return modeOf(c, now) !== null;
    })
    .slice(0, 80);

  const out = await Promise.all(
    base.map(async (c): Promise<Candidate | null> => {
      const { messages } = await listMessages(c.id, { limit: 8 });
      const theirs = messages.filter((m) => m.direction === "in").map((m) => m.text || "").join(" ");
      const ours = messages.filter((m) => m.direction === "out").map((m) => m.text || "").join(" ");
      const payIntent = PAY_RE.test(theirs) || /link de pago|enlace de pago|pse/i.test(ours);
      const form = FORM_RE.test(theirs) || FORM_RE.test(ours);
      if (!payIntent && !form) return null;
      const transcript = messages
        .slice(-6)
        .map((m) => `${m.direction === "in" ? "C" : "M"}: ${(m.text || `[${m.type}]`).replace(/\s+/g, " ").slice(0, 110)}`)
        .join("\n");
      return { c, transcript, payIntent, form };
    }),
  );
  const withSignals = out.filter((item): item is Candidate => Boolean(item));
  const paid = await Promise.all(withSignals.map((item) => hasPaidOrder(item.c)));
  return withSignals
    .filter((_, index) => !paid[index])
    .sort((a, b) => Number(b.payIntent) - Number(a.payIntent) || (b.c.lastInboundAt ?? 0) - (a.c.lastInboundAt ?? 0))
    .slice(0, MAX_CANDIDATES);
}

function ruleReason(item: Candidate) {
  if (item.payIntent) return "Habló de pagar o recibió el link de pago";
  return "Conversó sobre medidor, talla o datos del pedido";
}

const RATE_PROMPT = `Calificas chats de ventas de Mora Ring (anillos inteligentes) para retomarlos con una plantilla. C=cliente, M=Mora.
Calor 3: dijo que va a pagar, pidió el link o ya tiene el link/formulario de datos y no terminó.
Calor 2: ya recibió el formulario de datos o habló de medidor/talla con intención real de comprar.
Calor 1: solo preguntó precio o información general, curiosidad, o ya se despidió/no le interesa.
Calor 0: ya compró, pidió soporte, es un negocio/spam, o dijo que no.
Responde SOLO JSON: [{"i":idx,"h":0-3,"r":"motivo en ≤8 palabras"}]. Cada chat empieza con "#idx".`;

/** Una sola llamada: calor 0-3 y motivo por chat, con el hilo recortado. Si falla, valen las reglas. */
async function rate(list: Candidate[]) {
  const text = list.map((item, i) => `#${i}\n${item.transcript}`).join("\n");
  const response = await callLlm({
    messages: [
      { role: "system", content: RATE_PROMPT },
      { role: "user", content: text },
    ],
    maxTokens: 1500,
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
    .map((item, i) => {
      const rating = ratings.get(i);
      // Con IA manda su calificación; sin ella, pagar = 3 y formulario/medidor = 2.
      const score = source === "ai" ? (rating?.h ?? 0) : item.payIntent ? 3 : 2;
      return {
        id: item.c.id,
        name: item.c.name || item.c.id,
        reason: rating?.r || ruleReason(item),
        heat: score as 0 | 1 | 2 | 3,
        greet: greetingName(item.c.name),
        mode: modeOf(item.c, now) ?? "template",
      };
    })
    .filter((row): row is typeof row & { heat: 2 | 3 } => row.heat >= 2)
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
      if (conversation.status === "sold" || (await hasPaidOrder(conversation))) return { ...base, state: "sold" };
      // Dentro de las 24 h, si el cliente escribió de último o Mora escribió hace poco, se deja al vendedor.
      const mode = modeOf(conversation, now);
      if (!mode) return { ...base, state: "recent" };
      base.mode = mode;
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
export async function sendPrepared(staff: { uid: string; name: string }, mode: SendMode) {
  const prepared = await getPrepared();
  const pending = prepared?.rows.filter((row) => row.state === "pending" && row.mode === mode) ?? [];
  let sent = 0;
  let failed = 0;
  for (const row of pending) {
    // Revalida justo antes de enviar: el chat pudo cerrarse, comprar o escribir mientras tanto.
    const now = Date.now();
    const live = await getConversation(row.id);
    if (!live || live.status === "sold" || live.status === "closed" || modeOf(live, now) !== mode) continue;
    if (await hasPaidOrder(live)) continue;
    const template = row.greet ? RESUME_PURCHASE_TEMPLATES.named : RESUME_PURCHASE_TEMPLATES.plain;
    const entry = { at: now, template: template.name, by: staff.uid };
    if (!(await claim(row.id, entry))) continue;
    try {
      if (mode === "template") {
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
      } else {
        // Dentro de las 24 h no hace falta plantilla: mismo texto como mensaje normal (sin costo de marketing).
        await sendWhatsAppText({
          phone: row.id,
          text: template.body.replace("{{1}}", row.greet ?? ""),
          by: staff.uid,
          byName: staff.name,
          claim: false,
        });
      }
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
