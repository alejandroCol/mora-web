/**
 * Encuesta de reseña: el CRM manda un enlace `/opina/{código}`, el cliente califica, comenta y
 * puede subir una foto; al enviarla recibe un cupón de un solo uso. Desde Superadmin › Encuestas
 * se decide si cada respuesta sale en la tienda (sin foto o con foto).
 */

export const SURVEY_COUPON_PERCENT = 10;
export const SURVEY_COUPON_PREFIX = "GRACIAS";
export const SURVEY_COMMENT_MIN = 8;
export const SURVEY_COMMENT_MAX = 800;
/** La foto ya llega comprimida desde el navegador; esto es el tope por si no. */
export const SURVEY_PHOTO_MAX_BYTES = 8 * 1024 * 1024;
export const SURVEY_PHOTO_MIME = ["image/jpeg", "image/png", "image/webp"] as const;
export const SURVEY_INVITE_TTL_MS = 120 * 24 * 60 * 60 * 1000;

export const SURVEY_INVITE_RE = /^[a-z0-9]{10}$/;

/** Enlace común: el mismo para todos (historias, grupos). Pide el nombre porque no viene del chat. */
export const SURVEY_OPEN_PATH = "/opina";
export const SURVEY_NAME_MIN = 2;
export const SURVEY_NAME_MAX = 60;
/** Cada respuesta del enlace común es un cupón: tope por conexión y tope del día. */
export const SURVEY_OPEN_PER_IP_DAY = 3;
export const SURVEY_OPEN_PER_DAY = 150;

export type SurveySource = "crm" | "open";

/** `off` = no sale en la tienda. */
export type SurveyPublish = "off" | "text" | "image";

export type SurveyPhoto = { path: string; mime: string };

export type Survey = {
  id: string;
  /** Sin campo = enlace del CRM (las respuestas de antes del enlace común). */
  source?: SurveySource;
  inviteCode: string;
  conversationId?: string;
  phone?: string;
  name: string;
  email: string;
  orderNumber?: string;
  stars: number;
  comment: string;
  photo?: SurveyPhoto;
  coupon: string;
  emailSent: boolean;
  createdAt: number;
  publish: SurveyPublish;
  publishedAt?: number;
  publishedBy?: string;
};

/** Lo que el super admin ve: la respuesta y si el cupón ya se usó. */
export type AdminSurvey = Omit<Survey, "photo"> & {
  hasPhoto: boolean;
  couponUsed: boolean;
  couponPending: boolean;
};

/** Lo que la página del enlace necesita para pintarse. */
export type SurveyInviteView = {
  code: string;
  firstName: string;
  orderNumber?: string;
  /** Hay correo del pedido: el cupón también le llega por ahí. */
  hasEmail: boolean;
  /** Ya respondió: se le vuelve a mostrar su cupón. */
  answered?: { coupon: string; stars: number; couponUsed: boolean; firstName: string };
};

export type SurveySettings = {
  message: string;
  /** Enlace común abierto. Si se apaga, `/opina` muestra que está en pausa. */
  openEnabled: boolean;
  updatedAt?: number;
  updatedBy?: string;
};

/** Reseña publicada, tal como la ve la tienda. */
export type PublicReview = {
  id: string;
  name: string;
  stars: number;
  title?: string;
  text: string;
  /** Solo si se publicó con imagen. */
  photo?: string;
};

export const STAR_WORDS = ["", "No me gustó", "Puede mejorar", "Está bien", "Me gusta", "Me encanta"] as const;

export function surveyPath(code: string) {
  return `/opina/${encodeURIComponent(code)}`;
}

export function firstNameOf(name: string | undefined) {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  if (!first || /^\+?\d/.test(first)) return "";
  return first.charAt(0).toUpperCase() + first.slice(1);
}

/** «Laura Martínez» → «Laura M.». */
export function reviewerName(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "Cliente Mora";
  const first = firstNameOf(parts[0]) || "Cliente";
  const last = parts.length > 1 ? `${parts[parts.length - 1].charAt(0).toUpperCase()}.` : "";
  return last ? `${first} ${last}` : first;
}

export const SURVEY_MESSAGE_MAX = 600;
export const SURVEY_NAME_SLOT = "[nombre]";
export const SURVEY_LINK_SLOT = "[enlace]";
export const SURVEY_MESSAGE_DEFAULT = `¡Hola, ${SURVEY_NAME_SLOT}! ¿Cómo te va con tu Mora Ring? Cuéntanos en un minuto y te regalamos un ${SURVEY_COUPON_PERCENT} % para tu próxima compra: ${SURVEY_LINK_SLOT}`;

/**
 * Arma el mensaje del CRM con la plantilla de Superadmin › Encuestas. Sin nombre, «¡Hola, [nombre]!»
 * queda «¡Hola!»; si la plantilla no trae `[enlace]`, el enlace va al final.
 */
export function surveyMessage(input: { template?: string; firstName: string; url: string }) {
  const template = input.template?.trim() || SURVEY_MESSAGE_DEFAULT;
  const named = input.firstName
    ? template.split(SURVEY_NAME_SLOT).join(input.firstName)
    : template.replace(/[,\s]*\[nombre\]/g, "");
  return named.includes(SURVEY_LINK_SLOT)
    ? named.split(SURVEY_LINK_SLOT).join(input.url)
    : `${named.trimEnd()} ${input.url}`;
}

export function isSurveyPublish(value: unknown): value is SurveyPublish {
  return value === "off" || value === "text" || value === "image";
}

export function looksLikeEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());
}
