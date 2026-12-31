import type { AccessoryId, CaseColorId } from "@/lib/cases";
import type { FinishId, ModelId } from "@/lib/catalog";
import type { ComboVariantId } from "@/lib/combo";
import type { InvoiceSnapshot } from "@/invoices/types";
import type { OrderPromo } from "./promos";

export type CatalogId = ModelId | AccessoryId;

export type SizingMethod = "kit" | "self";

export type PaymentMethod =
  | "bold"
  | "wompi"
  | "addi"
  | "sistecredito"
  | "transferencia"
  | "efectivo"
  | "datafono";
/** Medios que el cliente paga solo, en una pasarela. */
export type OnlinePaymentMethod = Extract<PaymentMethod, "bold" | "addi" | "sistecredito">;
export type PaymentStatus =
  | "pending"
  | "approved"
  | "declined"
  | "voided"
  | "error";
export type OrderStatus =
  | "awaiting_payment"
  | "paid"
  | "sizer_transit"
  | "in_transit"
  | "delivered"
  | "cancelled";
export type OrderChannel = "online" | "manual" | "whatsapp" | "instagram";
export type ShippingFuente = "heka" | "envia" | "estatico" | "dropi";
export type EnviaCarrier = "coordinadora" | "servientrega" | "deprisa";

/** Tipo de pieza en el carrito. Sin valor = anillo (líneas anteriores al campo). */
export type LineKind = "ring" | "case" | "combo";

export type CartLine = {
  key: string;
  kind?: LineKind;
  modelId: CatalogId;
  finishId: string;
  size: number;
  sizing: SizingMethod;
  qty: number;
};

export type OrderItem = CartLine & {
  sku: string;
  name: string;
  finishTitle: string;
  unitPrice: number;
  sizedAt?: number;
  /** Obsequio añadido a la venta: sale del inventario, va en el paquete, no suma al total. */
  bonus?: boolean;
  /**
   * Talla reservada (founder): tiene talla y sku pero NO ha descontado inventario. Ver
   * `commerce/backorder.ts`. En un paquete aparte es solo informativa.
   */
  backorder?: { at: number; by: string };
};

/** Línea con talla reservada, para el cuadro de inventario. */
export type BackorderRow = {
  orderId: string;
  orderNumber: string;
  customer: string;
  status: OrderStatus;
  itemIndex: number;
  sku: string;
  label: string;
  size: number;
  qty: number;
  at: number;
  by: string;
};

export type BackorderCoverage = {
  sku: string;
  label: string;
  /** Unidades libres (sin apartados). */
  free: number;
  reservedUnits: number;
  /** Cuántas se pueden cubrir ya, contando solo líneas completas. */
  coverableUnits: number;
  coverableOrderNumbers: string[];
};

export type BackorderSummary = { rows: BackorderRow[]; bySku: BackorderCoverage[] };

export type CustomerSnapshot = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  documentType?: string;
  documentNumber?: string;
};

export type ShippingQuoteOption = {
  carrier: string;
  carrierLabel: string;
  service: string;
  serviceDescription?: string;
  totalPriceCop: number;
  deliveryEstimate?: string;
};

export type ShippingSnapshot = {
  departamento: string;
  ciudad: string;
  direccion: string;
  referencia?: string;
  envioCop: number;
  fuente: ShippingFuente;
  carrier?: string;
  carrierLabel?: string;
  service?: string;
  deliveryEstimate?: string;
  trackingNumber?: string;
  /** Id de la guía en quien la creó: guía de Heka u orden de Dropi (ver `guideProvider`). */
  hekaGuideId?: string;
  hekaStatus?: string;
  hekaStatusLabel?: string;
  guideProvider?: GuideProvider;
  /** Orden ya creada (y cobrada) en Dropi; puede existir antes de que salga la guía. */
  dropiOrderId?: string;
};

/** Quién creó la guía. Sin valor = Heka (pedidos anteriores a Dropi). `mora` = rótulo propio, domiciliario local. */
export type GuideProvider = "heka" | "dropi" | "mora";

export type ShipmentKind = "sizer" | "rings";
export type ShipmentLegStatus = "pending" | "in_transit" | "delivered";

export type ShipmentLeg = {
  kind: ShipmentKind;
  status: ShipmentLegStatus;
  trackingNumber?: string;
  hekaGuideId?: string;
  hekaStatus?: string;
  hekaStatusLabel?: string;
  guideProvider?: GuideProvider;
  dropiOrderId?: string;
  carrier?: string;
  carrierLabel?: string;
  /** Tramo destino de una corrección de envío (medidor ↔ talla): conserva su transportadora en «por despachar». */
  corrected?: boolean;
  dispatchedAt?: number;
  deliveredAt?: number;
};

/** Guía que se descartó al cambiar el destino: hay que anularla a mano. */
export type DiscardedGuide = {
  leg: ShipmentKind;
  provider: GuideProvider | "manual";
  number?: string;
  dropiOrderId?: string;
  carrierLabel?: string;
  previousAddress: string;
  /** Al descartarla también cambió la dirección. */
  addressChanged?: boolean;
  /** Al cliente ya se le había avisado esta guía. */
  notified: boolean;
  at: number;
  by: string;
  byName?: string;
};

export type PaymentSnapshot = {
  method: PaymentMethod;
  status: PaymentStatus;
  boldTransactionId?: string;
  boldReference?: string;
  boldPaymentType?: string;
  wompiTransactionId?: string;
  wompiReference?: string;
  wompiPaymentType?: string;
  addiApplicationId?: string;
  addiReference?: string;
  addiStatus?: string;
  /** `_id` de la pasarela de Sistecrédito (el `paymentRef` del regreso). */
  sistecreditoTransactionId?: string;
  /** `invoice` enviado a Sistecrédito: el id del intent. */
  sistecreditoReference?: string;
  sistecreditoStatus?: string;
  /** Venta manual: comprobante, número de aprobación o nota del pago. */
  reference?: string;
};

export type OrderTimelineEvent = {
  status: OrderStatus;
  at: number;
  by?: string;
  note?: string;
  /** Nota de una guía extra: no marca cuándo llegó el pedido a ese estado. */
  extraGuide?: true;
};

/** Seguimiento de entrega hecho por el equipo. `manual`: se hizo por fuera (llamada, otro chat). */
export type OrderFollowUp = {
  at: number;
  by: string;
  byName?: string;
  via: "whatsapp" | "manual";
  /** Plantilla de Meta enviada, si fue por WhatsApp. */
  template?: string;
  /** Veces que se envió por WhatsApp. */
  count?: number;
};

/** Etiqueta interna de logística: quién la puso y cuándo. El cliente no la ve. */
export type OrderTagMark = {
  at: number;
  by: string;
  byName?: string;
};

/**
 * Pedido pagado que se canceló: la plata vuelve al cliente. La comisión del medio de pago
 * y el envío no vuelven; los pone Mora y quedan como gasto en Presupuesto.
 */
export type OrderRefund = {
  at: number;
  by: string;
  byName?: string;
  /** Estado en que iba al cancelar. `delivered` = devolución. */
  fromStatus: OrderStatus;
  reason?: string;
  /** Lo que se le devuelve al cliente: el total pagado. */
  amountCop: number;
  feeCop: number;
  /** Guía usada o envío de vuelta que no se recupera. */
  shippingCop: number;
  /** La pieza volvió a la venta. */
  restocked: boolean;
  /** Todo lo que iba era talla reservada: no había salido del inventario. */
  reservedOnly?: boolean;
  expenseIds: string[];
  /** Nota crédito ante la DIAN que anula la factura. Solo si hubo factura. */
  creditNote?: InvoiceSnapshot;
  /** Cuándo el equipo confirmó que ya le devolvió la plata. */
  settledAt?: number;
  settledBy?: string;
};

/** Lo que va a pasar al devolver, antes de confirmar. */
export type RefundPreview = {
  amountCop: number;
  method: PaymentMethod;
  /** Tarifa del medio de pago en Mis anillos, en %. */
  feeRate: number;
  /** Comisión estimada con esa tarifa; el equipo la corrige con lo que diga el extracto. */
  feeCop: number;
  /** Qué pasa con la factura: nota crédito, esperar, revisar en MATIAS o nada. */
  invoice: "credit_note" | "in_flight" | "unknown" | "none";
  invoiceLabel?: string;
  /** Pagó sin stock libre: la pieza nunca salió del inventario. */
  oversold: boolean;
  /** Unidades con talla reservada: nunca salieron del inventario, no vuelven. */
  reservedUnits?: number;
  /** Unidades que sí vuelven al inventario si se marca devolver. */
  restockUnits?: number;
  /** Ventas hijas que iban en este paquete: quedan independientes, no se cancelan. */
  releasedAddons?: string[];
  /** Paquetes aparte que se cancelan con este pedido. */
  splitCancelled?: string[];
  /** Paquetes aparte que ya salieron: no se cancelan. */
  splitShipped?: string[];
  /** Guías de paquetes aparte que hay que anular a mano (`número de pedido · guía`). */
  splitGuides?: string[];
  /** Guías extra de este pedido que hay que anular a mano. */
  extraGuides?: string[];
  /** Algún paquete aparte tiene guía extra (va listada en `splitGuides`). */
  splitExtraGuides?: boolean;
};

export type OrderTotals = {
  subtotal: number;
  shipping: number;
  discount: number;
  total: number;
};

export type CartOfferKind = "percent" | "amount";

export type AbandonedCartStatus = "open" | "offered" | "recovered" | "dismissed";

export type CartOffer = {
  kind: CartOfferKind;
  value: number;
  code: string;
  discountCop: number;
  offeredAt: number;
  offeredBy?: string;
  /** Hasta cuándo aplica. Sin fecha (ofertas viejas) no vence. */
  expiresAt?: number;
};

/** Vigencias que el panel puede dar a una oferta de carrito, en horas. */
export const CART_OFFER_HOURS = [12, 24, 48, 120, 168] as const;

/** También se puede escribir un número de horas: entre 1 y 720 (30 días). */
export const CART_OFFER_MAX_HOURS = 720;
export const CART_OFFER_DEFAULT_HOURS = 24;

export function cleanCartOfferHours(raw: unknown) {
  const hours = Math.round(Number(raw));
  if (!Number.isFinite(hours) || hours < 1) return CART_OFFER_DEFAULT_HOURS;
  return Math.min(CART_OFFER_MAX_HOURS, hours);
}

export function cartOfferExpired(offer: Pick<CartOffer, "expiresAt"> | undefined, now = Date.now()) {
  return Boolean(offer?.expiresAt && offer.expiresAt <= now);
}

export type AbandonedCart = {
  id: string;
  sessionId: string;
  status: AbandonedCartStatus;
  items: CartLine[];
  customer: Partial<CustomerSnapshot>;
  shipping: Partial<ShippingSnapshot>;
  subtotal: number;
  offer?: CartOffer;
  offerCode?: string;
  /** Último correo de recordatorio sin descuento. */
  reminder?: { sentAt: number; sentBy: string; count: number };
  /** Último mensaje de acompañamiento por WhatsApp (plantilla fija). */
  followUp?: { sentAt: number; sentBy: string; count: number };
  recoveredOrderId?: string;
  recoveredOrderNumber?: string;
  createdAt: number;
  updatedAt: number;
};

export type AttributionSnapshot = {
  fbp?: string;
  fbc?: string;
  fbclid?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  landing?: string;
};

/** Unidades de una línea del original que van en un paquete aparte (ver `splitPackage.ts`). */
export type SplitUnit = { index: number; qty: number; sku: string };

/** A quién y a dónde va una guía extra. */
export type ExtraGuideDestination = {
  nombre: string;
  telefono: string;
  departamento: string;
  ciudad: string;
  direccion: string;
  referencia?: string;
};

/**
 * `creating`: se está pidiendo a la transportadora. `unverified`: no sabemos si quedó creada.
 * `failed`: la rechazó. `pending`: creada (y cobrada) pero sin terminar. `ready`: con guía.
 */
export type ExtraGuideState = "creating" | "unverified" | "failed" | "pending" | "ready" | "discarded";

/** Guía adicional de una venta a otra dirección (ver `extraGuide.ts`). No mueve el pedido. */
export type ExtraGuide = {
  id: string;
  /** Consecutivo dentro de la venta: nunca se reutiliza. */
  n: number;
  /** Referencia de tienda en Dropi: `MORA-12-EXTRA-1`. */
  ref: string;
  createdAt: number;
  by: string;
  byName?: string;
  state: ExtraGuideState;
  destination: ExtraGuideDestination;
  /** `sizer`: se reenvía el medidor. Ausente: los anillos. */
  kind?: ShipmentKind;
  /** Copia de las piezas que se enviaron; vacía si va el medidor. */
  items: OrderItem[];
  provider: "dropi" | "heka";
  /** Orden de Dropi o guía de Heka. */
  providerOrderId?: string;
  number?: string;
  carrier: string;
  carrierLabel: string;
  status?: string;
  statusLabel?: string;
  error?: string;
  discardedAt?: number;
  discardedBy?: string;
};

export type MoraOrder = {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  channel: OrderChannel;
  payment: PaymentSnapshot;
  customer: CustomerSnapshot;
  shipping: ShippingSnapshot;
  shipments?: { sizer?: ShipmentLeg; rings?: ShipmentLeg };
  items: OrderItem[];
  totals: OrderTotals;
  notes?: string;
  /** Enlace del comprobante de regalo (`/regalo/{token}`); se crea la primera vez que se pide. */
  giftToken?: string;
  timeline: OrderTimelineEvent[];
  emails?: {
    paidSentAt?: number;
    dispatchedSentAt?: number;
    sizerDispatchedSentAt?: number;
    /** Correo «listo para salir», al crear la guía de cada tramo. */
    guideReadySentAt?: number;
    sizerGuideReadySentAt?: number;
    deliveredSentAt?: number;
    cancelledSentAt?: number;
  };
  invoice?: InvoiceSnapshot;
  refund?: OrderRefund;
  attribution?: AttributionSnapshot;
  meta?: {
    /** La transportadora no confirmó si creó la guía del tramo: con esto no se ofrece otra por Heka. */
    guideUncertain?: Partial<Record<ShipmentKind, { provider: "dropi" | "heka"; at: number }>>;
    purchaseEventId?: string;
    cartSessionId?: string;
    /** Código que se mostró en el checkout: de descuento o de carrito recuperado. */
    offerCode?: string;
    /** Solo si `offerCode` es un código de descuento del super admin (cuenta usos). */
    discountCode?: string;
    /** El pedido nació con Black Friday / Hora Loca en vivo. `applied` dice si ese fue su descuento. */
    promo?: OrderPromo;
    /** La compra ya se le reportó a Meta como venta de un anuncio de WhatsApp. */
    messagingPurchaseSent?: boolean;
    /** Venta manual: el vendedor pidió factura electrónica al quedar pagada. */
    invoiceRequested?: boolean;
    /** Venta manual: el cliente paga solo (Bold o Addi) desde la página de su pedido. */
    payLink?: boolean;
    /** Cortesía: mismo pedido que una compra, total en cero. No suma ingresos ni venta. */
    gift?: boolean;
    /** Cortesía por garantía de fábrica: este pedido repone el pedido `parentOrderId`. No es venta. */
    warranty?: { parentOrderId: string; damagedReceivedAt?: number; reason?: "size" | "defect"; returnedSku?: string };
    /**
     * Venta hija: artículo cobrado que se añadió a `orderId`. `withShipment`: va en su paquete,
     * sin guía propia. `released`: la original se canceló y esta quedó independiente.
     */
    addonOf?: { orderId: string; orderNumber: string; withShipment?: boolean; released?: boolean };
    /** En la venta original: ids de sus ventas hijas. */
    addonOrderIds?: string[];
    /** Paquete aparte: anillos de `orderId` que salen con su propia guía. No es venta. */
    splitFrom?: { orderId: string; orderNumber: string };
    /** En el pedido original: lo que va en paquetes aparte. `items` no cambia. */
    splitOut?: { childId: string; childNumber: string; units: SplitUnit[] }[];
    /** En el pedido original: id del pedido de reposición por garantía. */
    warrantyOrderId?: string;
    /** En la venta original: cuándo llegó el anillo dañado de la garantía abierta. */
    warrantyDamagedAt?: number;
    /**
     * `false`: el pedido espera pago sin apartar stock (enlace aún sin abrir, pago rechazado,
     * apartado vencido). Ausente = apartado, como todos los pedidos anteriores a este campo.
     */
    stockHeld?: boolean;
    /** Hasta cuándo dura el apartado de un pedido que lo tomó al ir a pagar. */
    holdUntil?: number;
    /** Pagó cuando ya no había stock (aprobación tardía): reponer la pieza o reembolsar. */
    oversold?: boolean;
    /**
     * Corrección de envío medidor → talla sin tramo (por enviar, sin guía): el pedido conserva
     * la transportadora de `shipping` en «por despachar» mientras los anillos no tengan guía.
     */
    shipCorrected?: boolean;
    /** Tiene alguna línea con talla reservada (`item.backorder`). Ausente si no. */
    backorder?: boolean;
    /** Guías de medidor descartadas al poner la talla. Numera las órdenes nuevas en Dropi. */
    sizerGuidesVoided?: number;
    /** Guías de anillos descartadas al cambiar el destino. Numera las órdenes y rótulos de reemplazo. */
    ringsGuidesVoided?: number;
  };
  conversationId?: string;
  /** Guías descartadas al cambiar el destino. */
  discardedGuides?: DiscardedGuide[];
  /** Guías extra a otra dirección. */
  extraGuides?: ExtraGuide[];
  /** Último consecutivo usado en `extraGuides`. */
  extraGuideSeq?: number;
  /** Guía extra que ve la clienta en su pedido en vez de la original. */
  customerGuideId?: string;
  /** Reserva corta mientras se crea una guía: el destino no se puede cambiar. */
  guideLock?: { until: number; by: string };
  followUp?: OrderFollowUp;
  /** Logística: pedido pagado marcado como alistado (etiqueta «Alistado»). */
  alistar?: OrderTagMark;
  /** Logística: último día que el equipo revisó que el envío sigue en curso (etiqueta «Sigue en curso»). */
  enCurso?: OrderTagMark;
  createdAt: number;
  updatedAt: number;
  expiresAt?: number;
  paidAt?: number;
  dispatchedAt?: number;
  deliveredAt?: number;
  cancelledAt?: number;
  createdBy: string;
};

/** Anillo que volvió por un cambio de talla. Vive en el apartado Garantías del inventario. */
export type WarrantyStockDoc = { sku: string; units: number; updatedAt: number };

export type InventoryDoc = {
  sku: string;
  /** `aero` / `titan` con talla, `case` por color (sin talla) o `combo` (una sola referencia). */
  modelId: CatalogId;
  finishId: FinishId | CaseColorId | ComboVariantId;
  size?: number;
  units: number;
  reserved: number;
  updatedAt: number;
  managed?: boolean;
};

export type GalleryImage = {
  id: string;
  modelId: ModelId;
  finishId?: FinishId;
  src: string;
  sort: number;
  createdAt: number;
  system?: boolean;
  hidden?: boolean;
  storagePath?: string;
  mime?: string;
};

export type CityShippingRate = {
  ciudad: string;
  departamento?: string;
  cop: number;
};

export type CommerceSettings = {
  origin: {
    name: string;
    phone: string;
    departamento: string;
    ciudad: string;
    direccion: string;
  };
  package: {
    pesoKg: number;
    largoCm: number;
    anchoCm: number;
    altoCm: number;
  };
  quoteAutomatic: boolean;
  /** true = apidev.hekaentrega.co. false = producción. */
  hekaSandbox: boolean;
  favoriteCarrier?: string;
  freeShippingFromCop?: number;
  fallbackShippingCop: number;
  cityRates: CityShippingRate[];
  updatedAt: number;
};

export type DailyStats = {
  date: string;
  ordersCount: number;
  revenue: number;
  cancelledCount: number;
  byMethod: Record<PaymentMethod, { count: number; revenue: number }>;
};

export const PAYMENT_METHODS: PaymentMethod[] = [
  "bold",
  "addi",
  "sistecredito",
  "transferencia",
  "efectivo",
  "datafono",
];

export const ORDER_STATUSES: OrderStatus[] = [
  "awaiting_payment",
  "paid",
  "sizer_transit",
  "in_transit",
  "delivered",
  "cancelled",
];
