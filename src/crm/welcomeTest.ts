/**
 * Prueba A/B de la primera respuesta automática de WhatsApp. Lógica pura:
 * la usan el webhook, la API y Ajustes del CRM.
 */

export type WelcomeVariant = "a" | "b";

export const WELCOME_VARIANTS: WelcomeVariant[] = ["a", "b"];

/** Límite de WhatsApp para el cuerpo de un mensaje de texto. */
export const WELCOME_MAX_LENGTH = 4096;

/** Por debajo de esto por variante no se declara ganador. */
export const WELCOME_TEST_MIN_SAMPLE = 30;

export type WelcomeTestConfig = {
  enabled: boolean;
  a: string;
  b: string;
  /** Ronda actual. Cambia cuando cambia un texto: los resultados viejos no se mezclan. */
  run: string;
  startedAt: number;
  updatedAt: number;
  updatedBy?: string;
};

/** Lo que queda guardado en la conversación cuando se le envió una variante. */
export type WelcomeTestAssignment = {
  run: string;
  variant: WelcomeVariant;
  sentAt: number;
  /** Primer mensaje de la persona escrito después de la respuesta automática. */
  repliedAt?: number;
};

export type WelcomeVariantStats = {
  chats: number;
  replied: number;
  sold: number;
  replyRate: number;
  soldRate: number;
};

export type WelcomeTestVerdict =
  | { kind: "empty" }
  | { kind: "collecting"; needed: number }
  | { kind: "tie"; pValue: number }
  | { kind: "winner"; variant: WelcomeVariant; lift: number; pValue: number };

export type WelcomeTestReport = {
  run: string;
  startedAt: number;
  variants: Record<WelcomeVariant, WelcomeVariantStats>;
  verdict: WelcomeTestVerdict;
};

export function emptyWelcomeTest(): WelcomeTestConfig {
  return { enabled: false, a: "", b: "", run: "", startedAt: 0, updatedAt: 0 };
}

/**
 * FNV-1a con el mezclador final de MurmurHash3. Sin el mezclador, el último
 * bit de FNV solo depende de la paridad de los caracteres y el reparto no sería 50/50.
 */
function hash32(text: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** 50/50 estable: el mismo chat cae siempre en la misma variante dentro de una ronda. */
export function pickWelcomeVariant(run: string, conversationId: string): WelcomeVariant {
  return hash32(`${run}:${conversationId}`) % 2 === 0 ? "a" : "b";
}

export function welcomeTestActive(config: WelcomeTestConfig) {
  return Boolean(config.enabled && config.run && config.a.trim() && config.b.trim());
}

function cleanText(value: unknown) {
  return String(value ?? "").trim().slice(0, WELCOME_MAX_LENGTH);
}

/**
 * Aplica lo que llega de Ajustes. Apagar pausa la ronda; cambiar un texto
 * empieza una nueva para no comparar mensajes distintos bajo la misma letra.
 */
export function nextWelcomeTest(
  current: WelcomeTestConfig,
  patch: Partial<Pick<WelcomeTestConfig, "enabled" | "a" | "b">>,
  now: number,
  newRun: () => string,
): WelcomeTestConfig {
  const a = patch.a === undefined ? current.a : cleanText(patch.a);
  const b = patch.b === undefined ? current.b : cleanText(patch.b);
  const enabled = patch.enabled ?? current.enabled;
  if (enabled && (!a || !b)) {
    throw Object.assign(new Error("Escribe el mensaje A y el B antes de encender la prueba."), {
      status: 400,
    });
  }
  const restart = !current.run || a !== current.a || b !== current.b;
  return {
    enabled,
    a,
    b,
    run: restart ? newRun() : current.run,
    startedAt: restart ? now : current.startedAt,
    updatedAt: now,
  };
}

/** Φ(x) con la aproximación 7.1.26 de Abramowitz y Stegun (error < 1.5e-7). */
function normalCdf(x: number) {
  const t = 1 / (1 + 0.3275911 * (Math.abs(x) / Math.SQRT2));
  const poly =
    t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** Prueba z de dos proporciones, a dos colas. */
export function twoProportionPValue(x1: number, n1: number, x2: number, n2: number) {
  if (!n1 || !n2) return 1;
  const pooled = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / n1 + 1 / n2));
  if (!se) return 1;
  const z = (x2 / n2 - x1 / n1) / se;
  return 2 * (1 - normalCdf(Math.abs(z)));
}

function variantStats(chats: number, replied: number, sold: number): WelcomeVariantStats {
  return {
    chats,
    replied,
    sold,
    replyRate: chats ? replied / chats : 0,
    soldRate: chats ? sold / chats : 0,
  };
}

/**
 * Resume una ronda. La métrica que decide es «respondió»: el trabajo de la
 * primera respuesta es que la conversación siga. Las ventas se muestran, pero
 * son pocas para declarar un ganador con ellas.
 */
export function summarizeWelcomeTest(
  config: Pick<WelcomeTestConfig, "run" | "startedAt">,
  rows: { variant: WelcomeVariant; replied: boolean; sold: boolean }[],
): WelcomeTestReport {
  const variants = Object.fromEntries(
    WELCOME_VARIANTS.map((variant) => {
      const mine = rows.filter((row) => row.variant === variant);
      return [
        variant,
        variantStats(
          mine.length,
          mine.filter((row) => row.replied).length,
          mine.filter((row) => row.sold).length,
        ),
      ];
    }),
  ) as Record<WelcomeVariant, WelcomeVariantStats>;

  const { a, b } = variants;
  let verdict: WelcomeTestVerdict;
  if (!a.chats && !b.chats) {
    verdict = { kind: "empty" };
  } else if (Math.min(a.chats, b.chats) < WELCOME_TEST_MIN_SAMPLE) {
    verdict = {
      kind: "collecting",
      needed: WELCOME_TEST_MIN_SAMPLE * 2 - Math.min(a.chats, WELCOME_TEST_MIN_SAMPLE) - Math.min(b.chats, WELCOME_TEST_MIN_SAMPLE),
    };
  } else {
    const pValue = twoProportionPValue(a.replied, a.chats, b.replied, b.chats);
    verdict =
      pValue < 0.05 && a.replyRate !== b.replyRate
        ? {
            kind: "winner",
            variant: b.replyRate > a.replyRate ? "b" : "a",
            lift: Math.abs(b.replyRate - a.replyRate),
            pValue,
          }
        : { kind: "tie", pValue };
  }

  return { run: config.run, startedAt: config.startedAt, variants, verdict };
}
