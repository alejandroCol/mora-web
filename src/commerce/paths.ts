export const COLLECTIONS = {
  settings: "settings",
  inventory: "inventory",
  /** Anillos devueltos por cambio de talla: stock aparte, no se vende hasta que el equipo lo decida. */
  warrantyStock: "warrantyStock",
  orders: "orders",
  /** Token del comprobante de regalo -> pedido (`giftLinks/{token}`). Solo Admin SDK. */
  giftLinks: "giftLinks",
  orderNumbers: "orderNumbers",
  counters: "counters",
  staff: "staff",
  /** Teléfonos del equipo con la app Super Admin (push de la bandeja). Solo Admin SDK. */
  staffDevices: "staffDevices",
  statsDaily: "statsDaily",
  gallery: "gallery",
  leads: "leads",
  whatsappConversations: "whatsappConversations",
  financeExpenses: "financeExpenses",
  financeLoans: "financeLoans",
  financeOrders: "financeOrders",
  financeAttachments: "financeAttachments",
  /** Salidas de banco (PSE, transferencias). Los gastos las apuntan con `bankOutflowId`. Solo Admin SDK. */
  financeBankOutflows: "financeBankOutflows",
  /** Abonos a la cuenta. Se concilian con los desembolsos de Addi. Solo Admin SDK. */
  financeBankInflows: "financeBankInflows",
  /** Desembolsos del reporte de pagos de Addi (lo que debe caer al banco). Solo Admin SDK. */
  financeAddiPayouts: "financeAddiPayouts",
  /** Ventas dentro de cada desembolso de Addi. Solo Admin SDK. */
  financeAddiLines: "financeAddiLines",
  encuestaVotes: "encuestaVotes",
  creatorApplications: "creatorApplications",
  paymentIntents: "paymentIntents",
  abandonedCarts: "abandonedCarts",
  insightsDaily: "insightsDaily",
  insightsSeen: "insightsSeen",
  /** Embudo y ventas de cada edición de Black Friday / Hora Loca (`{key}`). Solo Admin SDK. */
  insightsPromos: "insightsPromos",
  insightsPromoSeen: "insightsPromoSeen",
  supportTickets: "supportTickets",
  /** Códigos de descuento del super admin. Solo Admin SDK. */
  discountCodes: "discountCodes",
  /** Feature flags de las apps (`featureFlags/{key}`). Las edita Developer; las lee la Function `appConfig`. */
  featureFlags: "featureFlags",
  /** Códigos que regalan un espíritu en la app (`spiritCodes/{CODE}`). Solo Admin SDK. */
  spiritCodes: "spiritCodes",
  /** Reglas «comentan X en Instagram → DM». Solo Admin SDK. */
  instagramAutomations: "instagramAutomations",
  /** Comentarios que dispararon una regla (`{id del comentario}`): historial y antirrepetición. Solo Admin SDK. */
  instagramCommentEvents: "instagramCommentEvents",
  /** Piezas regaladas (creadores, cortesías). Descuentan inventario. Solo Admin SDK. */
  gifts: "gifts",
  /** Pedidos compartidos por enlace (`{código}`). Solo los productos. Solo Admin SDK. */
  sharedCarts: "sharedCarts",
  /** Enlaces para ver /guidelines sin cuenta (`{código}`). Solo Admin SDK. */
  guidelineShares: "guidelineShares",
  /** Enlaces de encuesta que salen del CRM (`{código}`): uno por envío, se responde una vez. Solo Admin SDK. */
  surveyInvites: "surveyInvites",
  /** Respuestas de la encuesta, con su cupón y si se publican como reseña. Solo Admin SDK. */
  surveys: "surveys",
  surveyOpenLimits: "surveyOpenLimits",
  /** Relatos de sueños de la comunidad (`dreams/{id}`, con `likes` y `reports`). La app escribe por Functions; la web solo modera. Solo Admin SDK. */
  dreams: "dreams",
  /** Una vista por persona, sueño y día (`{id}_{uid}_{día}`), con `expireAt` para TTL. Solo Admin SDK. */
  dreamViews: "dreamViews",
  /** Contadores diarios de Sueños (`{yyyy-mm-dd}` UTC). Solo Admin SDK. */
  dreamStatsDaily: "dreamStatsDaily",
  /** Sueños que cada persona marcó con like (`{uid}`), para borrarlos con la cuenta. Solo Admin SDK. */
  dreamLikesByUser: "dreamLikesByUser",
} as const;

export const DOCS = {
  commerce: `${COLLECTIONS.settings}/commerce`,
  productCopy: `${COLLECTIONS.settings}/productCopy`,
  growth: `${COLLECTIONS.settings}/growth`,
  crm: `${COLLECTIONS.settings}/crm`,
  /** Texto que acompaña el enlace de la encuesta en el CRM. Solo Admin SDK. */
  surveys: `${COLLECTIONS.settings}/surveys`,
  /** Prueba A/B de la primera respuesta de WhatsApp. Solo super admin. */
  welcomeTest: `${COLLECTIONS.settings}/welcomeTest`,
  sales: `${COLLECTIONS.settings}/sales`,
  payments: `${COLLECTIONS.settings}/payments`,
  rings: `${COLLECTIONS.settings}/rings`,
  /** Categorías de gastos de Presupuesto (Ajustes). Solo Admin SDK. */
  expenseCategories: `${COLLECTIONS.settings}/expenseCategories`,
  /** Precios vivos de Pro, Ultra y Case. */
  pricing: `${COLLECTIONS.settings}/pricing`,
  /** Aviso «quedan N» en la ficha. No mueve unidades. */
  scarcity: `${COLLECTIONS.settings}/scarcity`,
  /** Black Friday / Black Week y Hora Loca programadas. */
  promos: `${COLLECTIONS.settings}/promos`,
  /** Último reporte del costo de WhatsApp del mes: calcularlo lee miles de mensajes. Solo Admin SDK. */
  whatsappUsageCache: `${COLLECTIONS.settings}/whatsappUsageCache`,
  orderCounter: `${COLLECTIONS.counters}/orders`,
  matiasInvoice: `${COLLECTIONS.counters}/matiasInvoice`,
  matiasCreditNote: `${COLLECTIONS.counters}/matiasCreditNote`,
} as const;

export const PENDING_TTL_MS = 45 * 60 * 1000;
export const ORDER_SEQ_START = 1040;
