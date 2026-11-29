export const PROMO_PREVIEW_KEY = "mora-promo-preview";

/**
 * true si esta pestaña está en vista previa de promociones (`/?promo=cyber`, solo en `next dev`).
 * El servidor local escribe en el Firestore de producción: esa visita no es un cliente y no se
 * cuenta en la analítica ni se manda a Meta.
 */
export function inPromoPreview() {
  if (process.env.NODE_ENV === "production" || typeof window === "undefined") return false;
  try {
    const mode =
      new URLSearchParams(window.location.search).get("promo") ??
      window.sessionStorage.getItem(PROMO_PREVIEW_KEY);
    return Boolean(mode && mode !== "off");
  } catch {
    return false;
  }
}
