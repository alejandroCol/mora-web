/**
 * Tanda «Retomar compra»: chats de Ventas que mostraron intención (talla, color,
 * pago) y no compraron. Dos plantillas de Meta (`scripts/whatsapp-templates.mjs`):
 * con nombre y sin él, para chats cuyo nombre es un emoji o no es un nombre.
 */
const CLOSING =
  "Hace unos días hablamos de tu Mora Ring y quería saber si aún te interesa. Te recuerdo que el envío y el medidor de talla son gratis, y puedes pagar a cuotas con Addi o Sistecrédito ✨\n\n¿Retomamos tu pedido?";

export const RESUME_PURCHASE_TEMPLATES = {
  named: {
    name: "retomar_compra",
    language: "es",
    billingCategory: "marketing" as const,
    body: `Hola {{1}}, soy Lina de Mora Ring 💜\n\n${CLOSING}`,
  },
  plain: {
    name: "retomar_compra_general",
    language: "es",
    billingCategory: "marketing" as const,
    body: `Hola, soy Lina de Mora Ring 💜\n\n${CLOSING}`,
  },
};

export type ResumePurchaseRecipient = {
  /** Id de la conversación: teléfono o BSUID (`CO.…`). */
  id: string;
  /** Por qué está en la lista. */
  reason: string;
  /** `null` fuerza la plantilla sin nombre aunque el chat tenga letras («Hija de Dios», un negocio). */
  greet?: string | null;
};

export type ResumePurchaseRow = {
  id: string;
  name: string;
  reason: string;
  /** Lo que dirá el saludo: «Hola Sara» o «Hola» si va sin nombre. */
  greet: string | null;
  state: "pending" | "sent" | "sold" | "recent" | "missing";
  sentAt?: number;
  error?: string;
};

/**
 * Sacada del CRM el 17 de dic. de 2026. La tanda del 14 ya se envió; esta es gente
 * de Ventas de esta semana que eligió color o estaba armando el pedido y no compró.
 * Quien ya recibió la plantilla sigue en `settings/resumePurchase` y no se repite.
 * Fuera: quien ya pagó, quien solo pidió el precio, y quien escribió hace menos de
 * un día (el vendedor sigue en ese chat).
 */
export const RESUME_PURCHASE_RECIPIENTS: ResumePurchaseRecipient[] = [
  { id: "573212402347", reason: "Eligió rosa; preguntó si Pro y Ultra cuestan igual", greet: null },
  { id: "573183729238", reason: "Carrito; preguntó el tiempo a Chía, es un regalo" },
  { id: "CO.4721235798109189", reason: "Eligió rosa" },
  { id: "573045274801", reason: "Preguntó por el plateado; se le mostró Ultra Silver" },
  { id: "573245026409", reason: "Eligió Rosa Perla" },
];

/**
 * Primer nombre presentable o `null` si no hay: «🌸Estefania🌸» → «Estefania»,
 * «daniela otalvaro» → «Daniela», «🧿», «.», «Yo» → `null`.
 */
export function greetingName(raw: string | undefined): string | null {
  const first = (raw ?? "")
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}'-]/gu, ""))
    .find(Boolean);
  if (!first || first.replace(/[^\p{L}]/gu, "").length < 3) return null;
  const flat = first === first.toLowerCase() || first === first.toUpperCase();
  return flat ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase() : first;
}
