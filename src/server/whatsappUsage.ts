import { channelOf } from "@/crm/channel";
import { WINDOW_MS } from "@/crm/labels";
import {
  CTWA_FREE_WINDOW_MS,
  SERVICE_FREE_MESSAGES_PER_MONTH,
  SERVICE_FREE_TIER_START_MS,
  WHATSAPP_COP_PER_USD,
  WHATSAPP_MARKET,
  WHATSAPP_PRICING_DOC,
  WHATSAPP_RATES_USD,
  monthRangeBogota,
  type WhatsAppBillCategory,
} from "@/crm/whatsappPricing";
import type { CrmTemplate, WhatsAppConversation, WhatsAppMessage, WhatsAppUsageReport } from "@/growth/types";
import { listConversations } from "./whatsapp";
import { adminDb } from "@/lib/firebaseAdmin";
import { COLLECTIONS, DOCS } from "@/commerce/paths";

const USAGE_READ_BATCH = 20;
/** El reporte vale para todo el equipo: se calcula una vez y se comparte este rato. */
export const USAGE_CACHE_MS = 15 * 60 * 1000;
/** Al tirar para actualizar se acepta algo más fresco, sin recalcular en cada tirón. */
export const USAGE_FRESH_MS = 2 * 60 * 1000;

type UsageCache = { report: WhatsAppUsageReport; computedAt: number; templatesKey?: string };

/** Huella de las plantillas: si cambian, las categorías del reporte también. */
function templatesKeyOf(templates: CrmTemplate[]) {
  return JSON.stringify(templates.map((t) => [t.name, t.billingCategory ?? null]));
}

/** Un solo recálculo a la vez por instancia: las pestañas que piden a la vez esperan el mismo. */
let computing: { key: string; load: Promise<WhatsAppUsageReport> } | null = null;

/**
 * Reporte del mes con caché compartido en Firestore. Calcularlo lee 400 chats y todos los
 * mensajes del mes; con el caché, abrir el CRM cuesta 1 lectura y el recálculo sale como
 * mucho cada 15 minutos para todo el equipo, no cada 2 minutos por pestaña.
 */
export async function loadWhatsAppUsageCached(
  templates: CrmTemplate[] = [],
  options: { maxAgeMs?: number } = {},
): Promise<WhatsAppUsageReport> {
  const maxAge = options.maxAgeMs ?? USAGE_CACHE_MS;
  const ref = adminDb().doc(DOCS.whatsappUsageCache);
  const now = Date.now();
  const templatesKey = templatesKeyOf(templates);
  try {
    const snap = await ref.get();
    const cached = snap.exists ? (snap.data() as Partial<UsageCache>) : null;
    if (
      cached?.report &&
      typeof cached.computedAt === "number" &&
      now - cached.computedAt < maxAge &&
      cached.report.monthKey === monthRangeBogota().key &&
      (cached.templatesKey === undefined || cached.templatesKey === templatesKey)
    ) {
      return cached.report;
    }
  } catch (error) {
    console.error("[whatsapp usage] caché ilegible, se recalcula", error);
  }
  if (computing?.key === templatesKey) return computing.load;
  const load = (async () => {
    const report = await loadWhatsAppUsage(templates);
    await ref.set({ report, computedAt: now, templatesKey } satisfies UsageCache).catch((error) => {
      console.error("[whatsapp usage] no se pudo guardar el caché", error);
    });
    return report;
  })();
  computing = { key: templatesKey, load };
  try {
    return await load;
  } finally {
    if (computing?.load === load) computing = null;
  }
}

function messagesCol(conversationId: string) {
  return adminDb()
    .collection(COLLECTIONS.whatsappConversations)
    .doc(conversationId)
    .collection("messages");
}

function isDelivered(msg: WhatsAppMessage) {
  const status = (msg.status ?? "sent").toLowerCase();
  return status !== "failed" && status !== "deleted" && status !== "warning";
}

function templateCategory(
  msg: WhatsAppMessage,
  templates: CrmTemplate[],
): WhatsAppBillCategory {
  if (msg.billingCategory === "marketing" || msg.billingCategory === "utility" || msg.billingCategory === "authentication") {
    return msg.billingCategory;
  }
  const name = msg.templateName ?? msg.text.replace(/^Plantilla\s+/i, "").trim();
  const hit = templates.find((t) => t.name === name);
  if (hit?.billingCategory) return hit.billingCategory;
  return "marketing";
}

function ctwaFreeUntil(conversation: WhatsAppConversation, firstInboundAt: number) {
  if (!conversation.referral && conversation.source !== "ad") return 0;
  const anchor =
    firstInboundAt ||
    conversation.lastInboundAt ||
    (conversation.referral ? conversation.lastAt : 0);
  return anchor > 0 ? anchor + CTWA_FREE_WINDOW_MS : 0;
}

function classifyOutbound(
  msg: WhatsAppMessage,
  conversation: WhatsAppConversation,
  lastInboundBefore: number | null,
  firstInboundAt: number,
  templates: CrmTemplate[],
): WhatsAppBillCategory {
  if (msg.type === "template") return templateCategory(msg, templates);

  const ctwaUntil = ctwaFreeUntil(conversation, firstInboundAt);
  if (ctwaUntil > 0 && msg.at <= ctwaUntil) return "free_ctwa";

  if (lastInboundBefore && msg.at - lastInboundBefore <= WINDOW_MS) return "service";

  return "utility";
}

export async function loadWhatsAppUsage(templates: CrmTemplate[] = []): Promise<WhatsAppUsageReport> {
  const month = monthRangeBogota();
  // Instagram comparte la colección pero Meta no cobra sus mensajes: fuera de la cuenta.
  const conversations = (await listConversations(400)).filter((item) => channelOf(item) === "whatsapp");

  type Billable = { at: number; category: WhatsAppBillCategory };
  const billable: Billable[] = [];
  let inbound = 0;

  const lookbackStart = month.start - CTWA_FREE_WINDOW_MS;
  // Sin mensajes desde el inicio de la ventana, el hilo no aporta nada: no se lee.
  const active = conversations.filter((item) => (item.lastAt ?? 0) >= lookbackStart);
  const threads: WhatsAppMessage[][] = [];
  for (let i = 0; i < active.length; i += USAGE_READ_BATCH) {
    const batch = await Promise.all(
      active.slice(i, i + USAGE_READ_BATCH).map(async (conversation) => {
        const snap = await messagesCol(conversation.id)
          .where("at", ">=", lookbackStart)
          .orderBy("at", "asc")
          .limit(400)
          .get();
        return snap.docs.map((doc) => ({
          id: doc.id,
          ...(doc.data() as Omit<WhatsAppMessage, "id">),
        }));
      }),
    );
    threads.push(...batch);
  }

  for (const [index, conversation] of active.entries()) {
    const thread = threads[index];

    let lastInbound: number | null = null;
    let firstInbound: number | null = null;

    for (const msg of thread) {
      if (msg.direction === "in") {
        inbound += msg.at >= month.start && msg.at < month.end ? 1 : 0;
        lastInbound = msg.at;
        if (!firstInbound) firstInbound = msg.at;
        continue;
      }
      if (msg.direction !== "out") continue;
      if (msg.at < month.start || msg.at >= month.end) continue;
      if (!isDelivered(msg)) continue;

      const category = classifyOutbound(
        msg,
        conversation,
        lastInbound,
        firstInbound ?? conversation.lastInboundAt ?? 0,
        templates,
      );
      billable.push({ at: msg.at, category });
    }
  }

  billable.sort((a, b) => a.at - b.at);

  const serviceFreeActive = month.end > SERVICE_FREE_TIER_START_MS;
  let serviceFreeUsed = 0;

  const byCategory: WhatsAppUsageReport["byCategory"] = {
    marketing: { count: 0, unitUsd: WHATSAPP_RATES_USD.marketing, subtotalUsd: 0 },
    utility: { count: 0, unitUsd: WHATSAPP_RATES_USD.utility, subtotalUsd: 0 },
    authentication: { count: 0, unitUsd: WHATSAPP_RATES_USD.authentication, subtotalUsd: 0 },
    service: { count: 0, unitUsd: WHATSAPP_RATES_USD.service, subtotalUsd: 0 },
    free_service_tier: { count: 0, unitUsd: 0, subtotalUsd: 0 },
    free_ctwa: { count: 0, unitUsd: 0, subtotalUsd: 0 },
  };

  let estimatedUsd = 0;

  for (const item of billable) {
    if (item.category === "free_ctwa") {
      byCategory.free_ctwa.count += 1;
      continue;
    }

    if (item.category === "service") {
      if (serviceFreeActive && serviceFreeUsed < SERVICE_FREE_MESSAGES_PER_MONTH) {
        serviceFreeUsed += 1;
        byCategory.free_service_tier.count += 1;
        continue;
      }
      byCategory.service.count += 1;
      byCategory.service.subtotalUsd += WHATSAPP_RATES_USD.service;
      estimatedUsd += WHATSAPP_RATES_USD.service;
      continue;
    }

    const row = byCategory[item.category];
    if (!row) continue;
    row.count += 1;
    row.subtotalUsd += row.unitUsd;
    estimatedUsd += row.unitUsd;
  }

  const outboundDelivered = billable.length;

  return {
    monthKey: month.key,
    monthLabel: month.label,
    timezone: "America/Bogota",
    updatedAt: Date.now(),
    source: "firestore_estimate",
    policyNote:
      "Estimación según mensajes guardados en Mora y tarifas Meta Colombia. Meta cobra al entregar; la factura oficial está en Business Manager.",
    totals: {
      inbound,
      outboundDelivered,
      estimatedUsd,
      estimatedCop: Math.round(estimatedUsd * WHATSAPP_COP_PER_USD),
    },
    freeAllowance: {
      servicePerMonth: SERVICE_FREE_MESSAGES_PER_MONTH,
      serviceUsed: serviceFreeUsed,
      serviceRemaining: Math.max(0, SERVICE_FREE_MESSAGES_PER_MONTH - serviceFreeUsed),
      serviceBillingEffectiveFrom: "2026-10-01",
    },
    byCategory,
    rates: {
      market: WHATSAPP_MARKET,
      copPerUsd: WHATSAPP_COP_PER_USD,
      effectiveQuarter: "2026-Q4",
    },
    docUrl: WHATSAPP_PRICING_DOC,
  };
}
