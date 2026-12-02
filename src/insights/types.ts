export const FUNNEL_STEPS = [
  "home",
  "product",
  "cart",
  "checkout",
  "info",
  "shipping",
  "pay",
  "purchase",
] as const;

export type FunnelStep = (typeof FUNNEL_STEPS)[number];

export const FUNNEL_COPY: Record<
  FunnelStep,
  { title: string; hint: string }
> = {
  home: { title: "Entró a Mora", hint: "Abrió la tienda" },
  product: { title: "Vio un anillo", hint: "Pro o Ultra" },
  cart: { title: "Puso en la bolsa", hint: "Eligió talla y acabado" },
  checkout: { title: "Empezó el pedido", hint: "Llegó a tus datos" },
  info: { title: "Dejó sus datos", hint: "Nombre, correo, celular" },
  shipping: { title: "Puso a dónde llega", hint: "Ciudad y dirección" },
  pay: { title: "Llegó a pagar", hint: "Abrió Bold o Addi" },
  purchase: { title: "Pagó", hint: "Pedido confirmado" },
};

export type InsightImageKind = "photo" | "ring";

export const CASE_OFFER_ACTIONS = ["shown", "add", "dismiss", "pay"] as const;
export type CaseOfferAction = (typeof CASE_OFFER_ACTIONS)[number];

/**
 * Combo Regalo en la ficha del anillo: `shown` vio la franja, `open` abrió la hoja, `piece` tocó
 * una pieza, `zoom` amplió la foto, `add` lo agregó, `no_ring` lo intentó sin anillo en el carrito,
 * `remove` lo quitó desde la hoja, `pay` llegó a pagar con el combo en el carrito.
 */
export const COMBO_OFFER_ACTIONS = [
  "shown",
  "open",
  "piece",
  "zoom",
  "add",
  "no_ring",
  "remove",
  "pay",
] as const;
export type ComboOfferAction = (typeof COMBO_OFFER_ACTIONS)[number];

/** Promoción con reloj: `view` = la vio en vivo, `cta` = tocó «Elegir» desde la franja o el escenario. */
export const PROMO_ACTIONS = ["view", "cta"] as const;
export type PromoAction = (typeof PROMO_ACTIONS)[number];

export type InsightEvent =
  | { name: "funnel"; step: FunnelStep }
  | { name: "promo"; action: PromoAction }
  | { name: "product_view"; productId: string; productName?: string }
  | { name: "product_cart"; productId: string; productName?: string }
  | { name: "product_checkout"; productId: string; productName?: string }
  | { name: "product_buy"; productId: string; productName?: string }
  | { name: "case_offer"; action: CaseOfferAction }
  | { name: "combo_offer"; action: ComboOfferAction }
  | {
      name: "image_view";
      productId: string;
      productName?: string;
      imageId: string;
      imageSrc?: string;
      finishId?: string;
      kind?: InsightImageKind;
      label?: string;
    };

export type InsightTrackBody = {
  visitorId?: string;
  events?: InsightEvent[];
};

export type InsightProductRow = {
  id: string;
  name: string;
  views: number;
  viewers: number;
  carts: number;
  checkouts: number;
  purchases: number;
};

export type InsightImageRow = {
  id: string;
  productId: string;
  productName: string;
  label: string;
  src: string;
  finishId?: string;
  kind: InsightImageKind;
  views: number;
  viewers: number;
};

export type InsightFunnelRow = {
  step: FunnelStep;
  title: string;
  hint: string;
  visitors: number;
  events: number;
  fromPrevious: number | null;
  drop: number | null;
  dropShare: number | null;
};

export type InsightAdvice = {
  tone: "drop" | "photo" | "product" | "empty" | "case";
  text: string;
};

export type InsightCaseOffer = {
  shown: number;
  added: number;
  dismissed: number;
  paid: number;
  addRate: number;
  dismissRate: number;
  payRate: number;
};

export type InsightComboOffer = {
  shown: number;
  opened: number;
  pieces: number;
  zooms: number;
  added: number;
  noRing: number;
  removed: number;
  paid: number;
  openRate: number;
  addRate: number;
  payRate: number;
};

export type InsightsReport = {
  days: number;
  visitors: number;
  conversion: number;
  products: InsightProductRow[];
  images: InsightImageRow[];
  funnel: InsightFunnelRow[];
  leak: InsightFunnelRow | null;
  topProduct: InsightProductRow | null;
  topImage: InsightImageRow | null;
  caseOffer: InsightCaseOffer;
  comboOffer: InsightComboOffer;
  advice: InsightAdvice[];
};
