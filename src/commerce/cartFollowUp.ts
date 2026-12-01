/**
 * Plantilla de Meta «Acompañamiento» para carritos abandonados
 * (`scripts/whatsapp-templates.mjs`). Si Ajustes del CRM la tiene registrada,
 * manda lo de Ajustes; esto es el respaldo.
 */
export const CART_FOLLOW_UP_TEMPLATE = {
  name: "acompanamiento_carrito",
  language: "es",
  billingCategory: "marketing" as const,
  variables: 0,
  body: "¡Hola! 💜 Vimos que estabas a punto de llevarte tu Mora Ring y queríamos saber si podemos ayudarte con algo. ✨ ¿Tienes alguna duda sobre el producto, las tallas o el proceso de compra? ¡Estamos aquí para acompañarte! 🫶🏻",
};

/** Mismo respiro que el recordatorio por correo: dos seguidos se sienten insistentes. */
export const CART_FOLLOW_UP_GAP_MS = 12 * 60 * 60 * 1000;
