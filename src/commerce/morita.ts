/** Morita: asistente del super admin. Tipos compartidos entre servidor y pantalla. */

export type MoritaMessage = { role: "user" | "assistant"; content: string };

export type MoritaChatReply = { ok: true; reply: string; queries: number } | { ok: false; error: string };

/** Plantillas de Meta ya aprobadas (las de «Retomar compra»). */
export type MoritaChatState = "pending" | "sent" | "sold" | "recent" | "missing";

export type MoritaChatRow = {
  id: string;
  name: string;
  /** Por qué Morita lo considera caliente. */
  reason: string;
  /** 1 (tibio) a 3 (muy caliente). */
  heat: 1 | 2 | 3;
  /** Saludo: «Hola Sara» o `null` si va sin nombre. */
  greet: string | null;
  state: MoritaChatState;
  sentAt?: number;
  error?: string;
};

export type MoritaPrepared = {
  preparedAt: number;
  /** `ai` si Morita los calificó; `rules` si solo se aplicaron reglas (sin clave de IA). */
  source: "ai" | "rules";
  rows: MoritaChatRow[];
};
