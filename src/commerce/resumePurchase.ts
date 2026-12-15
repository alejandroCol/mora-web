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
 * Sacada del CRM el 14 de dic. de 2026. La tanda del 9 ya se envió; esta es gente
 * nueva de Ventas que eligió color, talla o forma de pago y no compró. Quien ya
 * recibió la plantilla sigue en `settings/resumePurchase` y no se repite.
 */
export const RESUME_PURCHASE_RECIPIENTS: ResumePurchaseRecipient[] = [
  { id: "573105705515", reason: "Rosa Perla; «sí, por Addi»; se le pidieron datos" },
  { id: "573113450818", reason: "Eligió un color; se le pidieron datos" },
  { id: "CO.3983788331772350", reason: "Quiere pagar con Sistecrédito; se le pidieron datos" },
  { id: "573108109996", reason: "Eligió negro; preguntó las cuotas de Sistecrédito", greet: null },
  { id: "573132250176", reason: "Eligió un modelo; se le pidieron datos", greet: null },
  { id: "573203911557", reason: "Talla 8; dijo que confirmaba la compra al día siguiente" },
  { id: "CO.1618936419422201", reason: "Pedido MORA-1112 cancelado; iba a pagar de contado o validar Addi" },
  { id: "573208066515", reason: "Talla de joyería 5; preguntó cómo pagar" },
  { id: "573214160483", reason: "Eligió Ultra plateado" },
  { id: "CO.2678418259303338", reason: "Ultra plateado; preguntó si el medidor cuesta" },
  { id: "573008118694", reason: "Talla 7 en dorado; no había y no eligió otro" },
  { id: "573008749560", reason: "Talla 8; eligió dorado", greet: "Carolina" },
  { id: "CO.1922616472231838", reason: "Talla 7; dijo que lo iba a analizar" },
  { id: "573227631886", reason: "Eligió Rosa Perla" },
  { id: "CO.1021466487100668", reason: "Eligió rosado" },
  { id: "CO.1127800010258167", reason: "Eligió Rosa Perla" },
  { id: "CO.2458367674909121", reason: "Eligió Rosa Perla", greet: null },
  { id: "573023971311", reason: "Eligió rosado; preguntó el envío a Maicao", greet: null },
  { id: "573117289756", reason: "Eligió rosado; talla de joyería 4 y 6", greet: null },
  { id: "CO.1829782261639815", reason: "Eligió rosado; preguntó cómo mide el estrés" },
  { id: "CO.2702649353502135", reason: "Eligió rosado; preguntó la talla" },
  { id: "CO.1850594969474269", reason: "Busca el dorado", greet: null },
  { id: "CO.2969822736729254", reason: "Eligió rosa; no sabe la talla", greet: null },
  { id: "CO.2455065282004426", reason: "Preguntó si es contraentrega" },
  { id: "573012770608", reason: "Le gustó el tamaño; preguntó por contraentrega", greet: null },
  { id: "CO.2060957131283342", reason: "«En estos días te lo compro»" },
  { id: "573246872686", reason: "Preguntó cómo saber la talla", greet: null },
  { id: "CO.1037285895297966", reason: "Preguntó las tallas" },
  { id: "CO.1520963936587392", reason: "Pidió ayuda con la talla" },
  { id: "573146478035", reason: "Pro vs Ultra; cuál material es más resistente" },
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
