import { COLLECTIONS, DOCS } from "@/commerce/paths";
import {
  emptyWelcomeTest,
  nextWelcomeTest,
  pickWelcomeVariant,
  summarizeWelcomeTest,
  welcomeTestActive,
  type WelcomeTestAssignment,
  type WelcomeTestConfig,
  type WelcomeVariant,
} from "@/crm/welcomeTest";
import type { WhatsAppConversation } from "@/growth/types";
import { adminDb } from "@/lib/firebaseAdmin";

function configDoc() {
  return adminDb().doc(DOCS.welcomeTest);
}

function conversations() {
  return adminDb().collection(COLLECTIONS.whatsappConversations);
}

export async function loadWelcomeTest(): Promise<WelcomeTestConfig> {
  const fallback = emptyWelcomeTest();
  try {
    const snap = await configDoc().get();
    return snap.exists ? { ...fallback, ...(snap.data() as Partial<WelcomeTestConfig>) } : fallback;
  } catch (error) {
    console.error("[welcome test]", error);
    return fallback;
  }
}

export async function saveWelcomeTest(
  patch: Partial<Pick<WelcomeTestConfig, "enabled" | "a" | "b">>,
  by: string,
): Promise<WelcomeTestConfig> {
  const current = await loadWelcomeTest();
  const next = { ...nextWelcomeTest(current, patch, Date.now(), () => crypto.randomUUID()), updatedBy: by };
  await configDoc().set(next);
  return next;
}

/**
 * Texto de la primera respuesta para un chat nuevo. Con la prueba encendida
 * sale A o B; si no, el saludo de siempre (vacío = no se responde).
 */
export async function firstReplyFor(
  conversationId: string,
  fallback: string,
): Promise<{ text: string; variant?: WelcomeVariant; run?: string }> {
  const test = await loadWelcomeTest();
  if (!welcomeTestActive(test)) return { text: fallback.trim() };
  const variant = pickWelcomeVariant(test.run, conversationId);
  return { text: test[variant], variant, run: test.run };
}

export async function recordWelcomeSent(
  conversationId: string,
  assignment: Pick<WelcomeTestAssignment, "run" | "variant">,
) {
  const welcomeTest: WelcomeTestAssignment = { ...assignment, sentAt: Date.now() };
  await conversations().doc(conversationId).set({ welcomeTest }, { merge: true });
}

/**
 * Marca que la persona escribió después de la respuesta automática. Los
 * mensajes que mandó en ráfaga antes de recibirla no cuentan.
 */
export async function recordWelcomeReply(
  conversationId: string,
  test: WelcomeTestAssignment | undefined,
  at: number,
) {
  if (!test || test.repliedAt || at <= test.sentAt) return;
  await conversations().doc(conversationId).update({ "welcomeTest.repliedAt": at });
}

export async function welcomeTestReport(config: WelcomeTestConfig) {
  if (!config.run) return null;
  const snap = await conversations()
    .where("welcomeTest.run", "==", config.run)
    .select("welcomeTest", "status")
    .get();
  const rows = snap.docs.map((doc) => {
    const data = doc.data() as Pick<WhatsAppConversation, "welcomeTest" | "status">;
    return {
      variant: data.welcomeTest!.variant,
      replied: Boolean(data.welcomeTest?.repliedAt),
      sold: data.status === "sold",
    };
  });
  return summarizeWelcomeTest(config, rows);
}
