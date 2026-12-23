/** Morita: asistente del super admin. Tipos compartidos entre servidor y pantalla. */

/** Venta que Morita encontró: se pinta en pantalla y nunca va al modelo. */
export type MoritaOrderCard = {
  id: string;
  number: string;
  createdAt: number;
  status: string;
  pieces: string[];
  total: number;
  name: string;
  /** Cédula, teléfono y dirección no se guardan en el navegador: faltan al recargar. */
  document?: string;
  phone?: string;
  city?: string;
  address?: string;
  guides: { title: string; number: string; carrier?: string }[];
};

export type MoritaMessage = { role: "user" | "assistant"; content: string; orders?: MoritaOrderCard[] };

export type MoritaChatReply =
  | { ok: true; reply: string; queries: number; orders: MoritaOrderCard[] }
  | { ok: false; error: string };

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
  /** `template`: fuera de la ventana de 24 h, va plantilla de Meta. `text`: dentro de la ventana, va mensaje normal. */
  mode?: "template" | "text";
  sentAt?: number;
  error?: string;
};

export type MoritaPrepared = {
  preparedAt: number;
  /** `ai` si Morita los calificó; `rules` si solo se aplicaron reglas (sin clave de IA). */
  source: "ai" | "rules";
  rows: MoritaChatRow[];
};
