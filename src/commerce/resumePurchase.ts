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

/** Sacada del CRM el 9 de dic. de 2026: primero los que casi compran, luego los que eligieron color o talla. */
export const RESUME_PURCHASE_RECIPIENTS: ResumePurchaseRecipient[] = [
  { id: "CO.1148772547620545", reason: "Mandó sus datos y el link de Addi (MORA-1087); no pagó", greet: "Sara" },
  { id: "573043587107", reason: "Pedido cancelado; se le ofreció Sistecrédito" },
  { id: "573006271764", reason: "Pedido cancelado; se le ofreció un link nuevo" },
  { id: "CO.1015760131598360", reason: "«Sí quiero, por Addi»" },
  { id: "CO.1484909566913215", reason: "Quiere pagar con Addi; se le pidieron datos", greet: null },
  { id: "CO.1142221441944227", reason: "Paga con tarjeta; dudas de talla" },
  { id: "573043762885", reason: "Talla 7; se le pidieron datos" },
  { id: "573114432000", reason: "Talla 8; se le pidieron datos", greet: "Caro" },
  { id: "573027279575", reason: "Quería pagar mitad Addi, mitad tarjeta" },
  { id: "573108569816", reason: "Ultra plateado con medidor" },
  { id: "573104195845", reason: "Eligió Ultra plateado" },
  { id: "573019703326", reason: "Eligió Rosa Perla" },
  { id: "573125566329", reason: "Eligió rosado; pidió ayuda con la talla" },
  { id: "573146915036", reason: "Eligió blanco", greet: null },
  { id: "573182135136", reason: "Eligió oro" },
  { id: "CO.1705753247725317", reason: "Eligió el Pro" },
  { id: "CO.1067189499791380", reason: "Talla 7" },
  { id: "CO.2408426536565658", reason: "Talla 7" },
  { id: "573008080413", reason: "Talla 6; preguntó precio", greet: "Mely" },
  { id: "CO.3733637703479485", reason: "Talla 8; medidor" },
  { id: "573217226933", reason: "Preguntó cómo saber la talla" },
  { id: "573213423411", reason: "Preguntó por el medidor" },
  { id: "573023893141", reason: "Preguntó tiempos de entrega" },
  { id: "CO.1177184974818547", reason: "Pro vs Ultra" },
  { id: "CO.1870551227281285", reason: "Eligió Rosa Perla" },
  { id: "573153030919", reason: "Preguntó por contraentrega" },
  { id: "573184783725", reason: "Preguntó por la garantía" },
  { id: "573163355460", reason: "Preguntó por pasos y deporte" },
  { id: "CO.2293861714859431", reason: "Sueño y estrés; preguntó precio" },
  { id: "573017543240", reason: "Ultra negro" },
  { id: "573002220879", reason: "Ultra oro; envío a Ocaña" },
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
