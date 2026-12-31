import {
  FieldValue,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
} from "firebase-admin/firestore";
import { after } from "next/server";
import { COLLECTIONS, DOCS, ORDER_SEQ_START, PENDING_TTL_MS } from "@/commerce/paths";
import {
  ADDON_DUPLICATE_PREFIX,
  addonFollows,
  addonPackageItems,
  recentAddonDuplicate,
  ridesWithParent,
} from "@/commerce/addonSale";
import { allocateStock, hasBackorder, NO_STOCK_CODE, withoutBackorder } from "@/commerce/backorder";
import { demandBySku, totalsOf } from "@/commerce/cartMath";
import type { OrderPromo } from "@/commerce/promos";
import { courtesyKind } from "@/commerce/courtesy";
import { customerExtraGuide } from "@/commerce/extraGuide";
import { carrierTracking } from "@/commerce/tracking";
import { UNATTACHED_GUIDE_MARK } from "@/commerce/addressChange";
import { giftReceiptRings } from "@/commerce/giftReceipt";
import { cancelNeedsRefund, canTransition } from "@/commerce/orderMachine";
import { GIFT_MAX_PER_LINE } from "@/commerce/gifts";
import {
  availableUnits,
  cartLinesError,
  inventoryLabel,
  inventorySku,
  lineToOrderItem,
  normalizeCartLine,
} from "@/commerce/sku";
import { orderHasSizer, orderNeedsSize } from "@/commerce/sizing";
import { isLocalLeg, legFromShipping, sizerHasGuide, sizerSent } from "@/commerce/shipments";
import { voidSizerGuide, voidsSizerGuide } from "@/commerce/shipReclass";
import {
  isLinkMethod,
  looksLikeEmail,
  MANUAL_PAY_LABEL,
  MANUAL_PENDING_TTL_MS,
  type ManualPayMethod,
} from "@/commerce/manualSale";
import type {
  AttributionSnapshot,
  CartLine,
  CustomerSnapshot,
  InventoryDoc,
  MoraOrder,
  OrderChannel,
  OrderStatus,
  OnlinePaymentMethod,
  PaymentStatus,
  ShipmentKind,
  ShippingSnapshot,
} from "@/commerce/types";
import { isInstagramConversationId } from "@/crm/channel";
import { isModelId, products, type FinishId } from "@/lib/catalog";
import { comboWithoutRingError, isAccessoryLine } from "@/commerce/lines";
import { adminDb } from "@/lib/firebaseAdmin";
import {
  consumeInTransaction,
  consumeReservation,
  consumeWithoutReservation,
  demandFromItems,
  inventoryRef,
  releaseInTransaction,
  releaseReservation,
  reserveInTransaction,
  restoreUnits,
  seedInventoryIfNeeded,
  warrantyStockRef,
  assertAndReserve,
  assertAvailable,
} from "./inventory";
import {
  sendCancelledCustomerEmail,
  sendDeliveredCustomerEmail,
  sendDispatchedCustomerEmail,
  sendGuideReadyCustomerEmail,
  sendSizerDispatchedEmail,
  sendPaidCustomerEmail,
  sendPaidStaffEmail,
} from "./email";
import { normalizePhone } from "./metaCapi";
import { bumpDailyStats } from "./stats";
import { recordInsightsPurchase } from "./insights";
import { formatoDepartamentoEtiqueta } from "@/lib/colombiaGeo";
import { tryEmitPaidOrderInvoice } from "@/invoices";
import { markCartRecovered } from "./abandonedCarts";
import { holdDiscountCode, releaseDiscountCode, settleDiscountCode } from "./discountCodes";
import { ensurePricing } from "./pricing";
import { markLeadSold } from "./leads";
import { sendMetaEvent } from "./metaCapi";
import { recordChatPurchase } from "./adsConversions";
import { updateConversation } from "./whatsapp";

function orderRef(db: Firestore, id: string) {
  return db.collection(COLLECTIONS.orders).doc(id);
}

export function serializeOrder(id: string, data: DocumentData): MoraOrder {
  const order = { id, ...(data as Omit<MoraOrder, "id">) };
  const totals = order.totals ?? { subtotal: 0, shipping: 0, total: 0 };
  order.totals = {
    subtotal: totals.subtotal ?? 0,
    shipping: totals.shipping ?? 0,
    discount: totals.discount ?? 0,
    total: totals.total ?? 0,
  };
  return order;
}

async function nextOrderNumber(db: Firestore) {
  const counterRef = db.doc(DOCS.orderCounter);
  const seq = await db.runTransaction(async (tx) => {
    const snap = await tx.get(counterRef);
    const current = snap.exists
      ? Number((snap.data() as { seq?: number }).seq ?? ORDER_SEQ_START)
      : ORDER_SEQ_START;
    const next = current + 1;
    tx.set(counterRef, { seq: next }, { merge: true });
    return next;
  });
  return `MORA-${seq}`;
}

export function holdsStock(order: Pick<MoraOrder, "meta">) {
  return order.meta?.stockHeld !== false;
}

export async function releaseExpiredCheckouts() {
  const db = adminDb();
  const now = Date.now();
  const [expired, holds] = await Promise.all([
    db
      .collection(COLLECTIONS.orders)
      .where("status", "==", "awaiting_payment")
      .where("expiresAt", "<=", now)
      .limit(25)
      .get(),
    db.collection(COLLECTIONS.orders).where("meta.holdUntil", "<=", now).limit(25).get(),
  ]);

  for (const doc of expired.docs) {
    await db.runTransaction(async (tx) => {
      const fresh = await tx.get(doc.ref);
      const data = fresh.data();
      if (!data || data.status !== "awaiting_payment") return;
      const order = serializeOrder(doc.id, data);
      tx.update(doc.ref, {
        status: "cancelled",
        cancelledAt: now,
        updatedAt: now,
        "meta.stockHeld": false,
        "meta.holdUntil": FieldValue.delete(),
        timeline: [
          ...(data.timeline ?? []),
          { status: "cancelled", at: now, note: "Checkout expirado" },
        ],
      });
      if (holdsStock(order)) releaseInTransaction(tx, db, demandFromItems(order.items));
    });
    const discountCode = (doc.data().meta as MoraOrder["meta"])?.discountCode;
    if (discountCode) await releaseDiscountCode(discountCode).catch(() => undefined);
  }

  // Un enlace que se abrió y no se pagó: suelta la pieza, el pedido sigue vivo.
  for (const doc of holds.docs) {
    await db.runTransaction(async (tx) => {
      const fresh = await tx.get(doc.ref);
      const data = fresh.data();
      if (!data || data.status !== "awaiting_payment") return;
      const order = serializeOrder(doc.id, data);
      if (!order.meta?.holdUntil || order.meta.holdUntil > now) return;
      tx.update(doc.ref, {
        "meta.stockHeld": false,
        "meta.holdUntil": FieldValue.delete(),
        updatedAt: now,
      });
      if (holdsStock(order)) releaseInTransaction(tx, db, demandFromItems(order.items));
    });
  }
}

export async function listPendingOrders(): Promise<MoraOrder[]> {
  const snap = await adminDb()
    .collection(COLLECTIONS.orders)
    .where("status", "==", "awaiting_payment")
    .get();
  return snap.docs.map((doc) => serializeOrder(doc.id, doc.data()));
}

/**
 * Última validación de stock antes de abrir Bold o Addi: aparta la pieza mientras el cliente
 * paga. Si ya estaba apartada, solo alarga el plazo.
 */
export async function holdOrderStock(orderId: string) {
  const db = adminDb();
  const ref = orderRef(db, orderId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new Error("Pedido no encontrado.");
    const order = serializeOrder(snap.id, snap.data()!);
    if (order.status !== "awaiting_payment") throw new Error("Ese pedido ya no espera pago.");
    const reserve = holdsStock(order)
      ? null
      : await reserveInTransaction(tx, db, demandFromItems(order.items)).catch(() => {
          throw Object.assign(
            new Error("Esa pieza se acaba de vender. Escríbenos y te ayudamos con otra."),
            { status: 409 },
          );
        });
    const now = Date.now();
    reserve?.();
    tx.update(ref, {
      "meta.stockHeld": true,
      "meta.holdUntil": now + PENDING_TTL_MS,
      updatedAt: now,
    });
  });
}

export async function createPendingOrder(input: {
  items: CartLine[];
  customer: CustomerSnapshot;
  shipping: ShippingSnapshot;
  notes?: string;
  paymentMethod?: OnlinePaymentMethod;
  boldReference?: string;
  addiReference?: string;
  sistecreditoReference?: string;
  attribution?: AttributionSnapshot;
  discountCop?: number;
  cartSessionId?: string;
  offerCode?: string;
  /** Código de descuento del super admin: aparta un uso hasta que se pague o expire. */
  discountCode?: string;
  /** Black Friday / Hora Loca en vivo al crear el pedido. */
  promo?: OrderPromo;
}): Promise<MoraOrder> {
  await Promise.all([releaseExpiredCheckouts(), ensurePricing()]);
  const db = adminDb();
  const orderItems = input.items.map(lineToOrderItem);
  const demand = demandBySku(input.items);
  await assertAndReserve(db, demand);
  if (input.discountCode) {
    try {
      await holdDiscountCode(input.discountCode);
    } catch (error) {
      await releaseReservation(db, demand).catch(() => undefined);
      throw error;
    }
  }

  const totals = totalsOf(
    orderItems,
    input.shipping.envioCop,
    input.discountCop ?? 0,
  );
  const now = Date.now();
  const ref = db.collection(COLLECTIONS.orders).doc();
  const orderNumber = await nextOrderNumber(db);
  const order: MoraOrder = {
    id: ref.id,
    orderNumber,
    status: "awaiting_payment",
    channel: "online",
    payment: {
      method: input.paymentMethod ?? "bold",
      status: "pending",
      ...(input.boldReference ? { boldReference: input.boldReference } : {}),
      ...(input.addiReference ? { addiReference: input.addiReference } : {}),
      ...(input.sistecreditoReference
        ? { sistecreditoReference: input.sistecreditoReference }
        : {}),
    },
    customer: input.customer,
    shipping: input.shipping,
    items: orderItems,
    totals,
    notes: input.notes,
    attribution: input.attribution,
    timeline: [{ status: "awaiting_payment", at: now }],
    createdAt: now,
    updatedAt: now,
    expiresAt: now + PENDING_TTL_MS,
    createdBy: "checkout",
  };
  if (input.cartSessionId || input.offerCode || input.discountCode || input.promo) {
    order.meta = {
      ...(input.cartSessionId ? { cartSessionId: input.cartSessionId } : {}),
      ...(input.offerCode ? { offerCode: input.offerCode } : {}),
      ...(input.discountCode ? { discountCode: input.discountCode } : {}),
      ...(input.promo ? { promo: input.promo } : {}),
    };
  }

  await ref.set(order);
  await db
    .collection(COLLECTIONS.orderNumbers)
    .doc(orderNumber)
    .set({ orderId: ref.id, createdAt: now });
  return order;
}

const MANUAL_SALE_NOTE: Record<Exclude<OrderChannel, "online">, string> = {
  manual: "Venta manual",
  whatsapp: "Venta WhatsApp",
  instagram: "Venta Instagram",
};

export async function createManualOrder(input: {
  items: CartLine[];
  customer: CustomerSnapshot;
  shipping: ShippingSnapshot;
  payment: { method: ManualPayMethod; paid: boolean; reference?: string };
  /** Factura electrónica cuando el pedido quede pagado. */
  invoice?: boolean;
  discountCop?: number;
  /** Black Friday / Hora Loca en vivo al crear la venta. */
  promo?: OrderPromo;
  /** Referencia de Bold ya generada para el enlace de pago. */
  boldReference?: string;
  notes?: string;
  createdBy: string;
  skipStock?: boolean;
  channel?: Exclude<OrderChannel, "online">;
  conversationId?: string;
  attribution?: AttributionSnapshot;
  /**
   * Venta hija de «Añadir artículo»: siempre pagada. Id determinista y pedido + inventario en
   * una sola transacción, así un reintento devuelve la misma venta sin repetir nada.
   */
  addon?: {
    id: string;
    parentId: string;
    withShipment: boolean;
    assertParent: (parent: MoraOrder) => void;
    /** El vendedor confirmó que es otra compra igual a una recién añadida. */
    confirmDuplicate?: boolean;
  };
}): Promise<MoraOrder> {
  await Promise.all([releaseExpiredCheckouts().catch(() => undefined), ensurePricing()]);
  const db = adminDb();
  const addon = input.addon;
  const orderItems = input.items.map(lineToOrderItem);
  const demand = demandBySku(input.items);
  const paid = input.payment.paid;
  const payLink = !paid && isLinkMethod(input.payment.method);
  // Pagada: el stock sale ya. Enlace: no aparta hasta que el cliente vaya a pagar.
  // Por transferencia: se aparta hasta que paguen o venza.
  if (addon) {
    await seedInventoryIfNeeded(db);
  } else if (paid) {
    if (!input.skipStock) await consumeWithoutReservation(db, demand);
  } else if (payLink) {
    await assertAvailable(db, demand);
  } else {
    await assertAndReserve(db, demand);
  }

  const channel = input.channel ?? "manual";
  const totals = totalsOf(orderItems, input.shipping.envioCop, input.discountCop ?? 0);
  const now = Date.now();
  const ref = addon
    ? db.collection(COLLECTIONS.orders).doc(addon.id)
    : db.collection(COLLECTIONS.orders).doc();
  const reference = input.payment.reference?.trim();
  const meta: NonNullable<MoraOrder["meta"]> = {
    ...(input.invoice ? { invoiceRequested: true } : {}),
    ...(payLink ? { payLink: true, stockHeld: false } : {}),
    ...(input.promo ? { promo: input.promo } : {}),
  };
  const build = (orderNumber: string): MoraOrder => ({
    id: ref.id,
    orderNumber,
    status: paid ? "paid" : "awaiting_payment",
    channel,
    payment: {
      method: input.payment.method,
      status: paid ? "approved" : "pending",
      ...(reference ? { reference } : {}),
      ...(payLink && input.boldReference ? { boldReference: input.boldReference } : {}),
    },
    customer: input.customer,
    shipping: input.shipping,
    items: orderItems,
    totals,
    timeline: paid
      ? [
          { status: "awaiting_payment", at: now, by: input.createdBy },
          { status: "paid", at: now, by: input.createdBy, note: MANUAL_SALE_NOTE[channel] },
        ]
      : [
          {
            status: "awaiting_payment",
            at: now,
            by: input.createdBy,
            note: `${MANUAL_SALE_NOTE[channel]} · espera ${MANUAL_PAY_LABEL[input.payment.method].toLowerCase()}`,
          },
        ],
    createdAt: now,
    updatedAt: now,
    createdBy: input.createdBy,
    ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
    ...(input.attribution ? { attribution: input.attribution } : {}),
    ...(input.conversationId ? { conversationId: input.conversationId } : {}),
    ...(Object.keys(meta).length ? { meta } : {}),
    ...(paid ? { paidAt: now } : { expiresAt: now + MANUAL_PENDING_TTL_MS }),
  });

  let order: MoraOrder;
  if (addon) {
    const counterRef = db.doc(DOCS.orderCounter);
    const parentRef = orderRef(db, addon.parentId);
    const result = await db.runTransaction(async (tx) => {
      const existing = await tx.get(ref);
      if (existing.exists) return { repeated: true, order: serializeOrder(existing.id, existing.data()!) };
      const parentSnap = await tx.get(parentRef);
      if (!parentSnap.exists) throw Object.assign(new Error("Pedido no encontrado."), { status: 404 });
      const parent = serializeOrder(parentSnap.id, parentSnap.data()!);
      addon.assertParent(parent);
      if (!addon.confirmDuplicate) {
        const siblings = await Promise.all(
          (parent.meta?.addonOrderIds ?? []).map((id) => tx.get(orderRef(db, id))),
        );
        const twin = recentAddonDuplicate(
          siblings.flatMap((doc) => (doc.exists ? [serializeOrder(doc.id, doc.data()!)] : [])),
          orderItems,
          totals.total,
          now,
        );
        if (twin) {
          throw Object.assign(new Error(`${ADDON_DUPLICATE_PREFIX}: ${twin.orderNumber}`), { status: 409 });
        }
      }
      const counter = await tx.get(counterRef);
      const stock = await consumeInTransaction(tx, db, demand, false);
      if (stock.short) {
        throw Object.assign(new Error(`Sin stock suficiente para ${inventoryLabel(stock.shortSku)}.`), {
          status: 409,
        });
      }
      const seq =
        Number((counter.data() as { seq?: number } | undefined)?.seq ?? ORDER_SEQ_START) + 1;
      const orderNumber = `MORA-${seq}`;
      const built = build(orderNumber);
      built.meta = {
        ...built.meta,
        addonOf: {
          orderId: parent.id,
          orderNumber: parent.orderNumber,
          ...(addon.withShipment ? { withShipment: true } : {}),
        },
      };
      stock.apply();
      tx.set(counterRef, { seq }, { merge: true });
      tx.set(ref, built);
      tx.set(db.collection(COLLECTIONS.orderNumbers).doc(orderNumber), { orderId: ref.id, createdAt: now });
      tx.update(parentRef, {
        "meta.addonOrderIds": FieldValue.arrayUnion(ref.id),
        // Entra algo a la caja: la original vuelve a quedar sin alistar.
        ...(addon.withShipment ? { alistar: FieldValue.delete() } : {}),
        updatedAt: now,
        timeline: [
          ...parent.timeline,
          {
            status: parent.status,
            at: now,
            by: input.createdBy,
            note: `Artículo añadido con cobro: ${orderNumber}${addon.withShipment ? " · va en este envío" : ""}`,
          },
        ],
      });
      return { repeated: false, order: built };
    });
    if (result.repeated) return emitMissingInvoice(result.order);
    order = result.order;
  } else {
    let orderNumber: string;
    try {
      orderNumber = await nextOrderNumber(db);
    } catch (error) {
      if (!paid && !payLink) await releaseReservation(db, demand).catch(() => undefined);
      else if (paid && !input.skipStock) await restoreUnits(db, demand).catch(() => undefined);
      throw error;
    }
    order = build(orderNumber);
    await ref.set(order);
    await db
      .collection(COLLECTIONS.orderNumbers)
      .doc(orderNumber)
      .set({ orderId: ref.id, createdAt: now });
  }

  if (!paid) {
    if (input.conversationId) {
      await linkConversation(order, input.createdBy, "pending");
    }
    return order;
  }

  // La hija ya quedó guardada: un fallo posterior no debe leerse como «no se creó».
  const emails = addon
    ? await settlePaidOrder(order, input.createdBy).catch((error) => {
        console.error("[venta añadida] cierre", order.id, error);
        return order.emails;
      })
    : await settlePaidOrder(order, input.createdBy);
  const invoice = await tryEmitPaidOrderInvoice(db, order).catch((error) => {
    console.error("[matias]", error);
    return null;
  });
  return {
    ...order,
    emails,
    ...(invoice && order.meta?.invoiceRequested ? { invoice: invoice.snapshot } : {}),
  };
}

/**
 * Reintento de una venta ya creada que se quedó sin factura (se cortó antes de emitirla).
 * Una factura `failed` no se reemite: puede haber llegado a MATIAS.
 */
export async function emitMissingInvoice(order: MoraOrder): Promise<MoraOrder> {
  if (order.status !== "paid" || !order.meta?.invoiceRequested || order.invoice) return order;
  const result = await tryEmitPaidOrderInvoice(adminDb(), order);
  return result.snapshot.status === "skipped" ? order : { ...order, invoice: result.snapshot };
}

/**
 * Regalo con el mismo camino que una compra: Mora Pro Rosa Perla, medidor y talla
 * por definir. Total en cero. No suma ingresos, no factura y no marca el chat como vendido.
 * El correo, si se pide, es el de pedido confirmado.
 */
export async function createGiftOrder(input: {
  customer: CustomerSnapshot;
  shipping: ShippingSnapshot;
  conversationId?: string;
  createdBy: string;
  notes?: string;
  notify?: boolean;
}): Promise<MoraOrder> {
  const email = input.customer.email.trim().toLowerCase();
  if (email && !looksLikeEmail(email)) throw new Error("Ese correo no sirve.");
  if (input.notify && !email) throw new Error("Falta un correo para enviar el pedido.");
  if (
    !input.shipping.ciudad.trim() ||
    !input.shipping.direccion.trim() ||
    !input.shipping.departamento.trim()
  ) {
    throw new Error("Faltan ciudad, dirección o departamento.");
  }

  const item = lineToOrderItem({
    key: "aero:lilac:kit",
    kind: "ring",
    modelId: "aero",
    finishId: "lilac",
    size: 0,
    sizing: "kit",
    qty: 1,
  });
  if (!item.unitPrice || item.sku) {
    throw new Error("El regalo tiene que salir sin talla, para mandar el medidor primero.");
  }

  const db = adminDb();
  const now = Date.now();
  const ref = db.collection(COLLECTIONS.orders).doc();
  const orderNumber = await nextOrderNumber(db);
  const order: MoraOrder = {
    id: ref.id,
    orderNumber,
    status: "paid",
    channel: !input.conversationId
      ? "manual"
      : isInstagramConversationId(input.conversationId)
        ? "instagram"
        : "whatsapp",
    payment: { method: "efectivo", status: "approved", reference: "Regalo" },
    customer: {
      firstName: input.customer.firstName.trim(),
      lastName: input.customer.lastName?.trim() ?? "",
      email,
      phone: input.customer.phone?.trim() ?? "",
      ...(input.customer.documentType ? { documentType: input.customer.documentType } : {}),
      ...(input.customer.documentNumber ? { documentNumber: input.customer.documentNumber } : {}),
    },
    shipping: { ...input.shipping, envioCop: 0 },
    items: [item],
    totals: totalsOf([item], 0, item.unitPrice * item.qty),
    notes:
      input.notes?.trim() ||
      "Regalo. Mora Pro Rosa Perla. Primero el medidor; la talla se confirma después.",
    timeline: [
      { status: "awaiting_payment", at: now, by: input.createdBy },
      { status: "paid", at: now, by: input.createdBy, note: "Regalo" },
    ],
    meta: { gift: true, offerCode: "Regalo" },
    createdAt: now,
    updatedAt: now,
    paidAt: now,
    createdBy: input.createdBy,
    ...(input.conversationId ? { conversationId: input.conversationId } : {}),
  };

  await ref.set(order);
  await db.collection(COLLECTIONS.orderNumbers).doc(orderNumber).set({ orderId: ref.id, createdAt: now });

  if (input.conversationId) {
    await updateConversation(input.conversationId, {
      orderId: order.id,
      orderNumber: order.orderNumber,
    }).catch(() => undefined);
    const { addCrmNote } = await import("./crm");
    await addCrmNote({
      phone: input.conversationId,
      text: `Regalo ${order.orderNumber}. Mora Pro Rosa Perla, medidor, talla por definir.`,
      by: input.createdBy,
      byName: "Regalos",
      kind: "system",
    }).catch(() => undefined);
  }

  if (input.notify) {
    const sent = await sendPaidCustomerEmail(order);
    if (!sent.ok) {
      throw new Error(`El pedido ${orderNumber} quedó creado, pero el correo no salió.`);
    }
    const emails = { paidSentAt: now };
    await ref.set({ emails, updatedAt: Date.now() }, { merge: true });
    order.emails = emails;
  }
  return order;
}

function giftBad(message: string): never {
  throw Object.assign(new Error(message), { status: 400 });
}

function giftText(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/**
 * Regalo con envío: se crea como una venta pagada en cero y marcada `meta.gift`, para que la
 * guía salga después, en Ventas, por el camino de siempre. No es una venta: no suma estadísticas,
 * no registra compra en Meta, no factura y no marca el chat como vendido.
 *
 * Inventario: las piezas con talla salen ya. El anillo con medidor no descuenta hasta
 * `confirmOrderSizes`, igual que una venta. El regalo EN MANO es `GiftRecord` (server/gifts.ts).
 */
export async function createGiftShipment(input: {
  items: CartLine[];
  customer: Partial<CustomerSnapshot>;
  shipping: Partial<ShippingSnapshot>;
  conversationId?: string;
  notes?: string;
  createdBy: string;
  /** Manda el correo de pedido confirmado (solo si hay correo). */
  notifyEmail?: boolean;
}): Promise<MoraOrder> {
  await Promise.all([releaseExpiredCheckouts().catch(() => undefined), ensurePricing()]);

  const merged = new Map<string, CartLine>();
  for (const raw of Array.isArray(input.items) ? input.items : []) {
    if (!raw || !(raw.qty > 0)) continue;
    const line = normalizeCartLine(raw);
    const current = merged.get(line.key);
    merged.set(line.key, current ? { ...current, qty: current.qty + line.qty } : line);
  }
  const lines = [...merged.values()];
  if (lines.length === 0) giftBad("Añade al menos una pieza.");
  const invalid = cartLinesError(lines) ?? comboWithoutRingError(lines);
  if (invalid) giftBad(invalid);
  if (lines.some((line) => line.qty > GIFT_MAX_PER_LINE)) {
    giftBad(`Máximo ${GIFT_MAX_PER_LINE} unidades por referencia.`);
  }

  const firstName = giftText(input.customer?.firstName, 80);
  const lastName = giftText(input.customer?.lastName, 80);
  const phone = giftText(input.customer?.phone, 30);
  const phoneDigits = phone.replace(/\D/g, "");
  const email = giftText(input.customer?.email, 120).toLowerCase();
  const documentNumber = giftText(input.customer?.documentNumber, 20).replace(/\D/g, "");
  const departamento = giftText(input.shipping?.departamento, 80);
  const ciudad = giftText(input.shipping?.ciudad, 80);
  const direccion = giftText(input.shipping?.direccion, 200);
  const referencia = giftText(input.shipping?.referencia, 200);
  if (!firstName) giftBad("Falta el nombre de quien recibe.");
  if (phoneDigits.length < 7 || phoneDigits.length > 10) giftBad("El teléfono debe tener entre 7 y 10 dígitos.");
  if (!departamento || !ciudad || !direccion) giftBad("Faltan departamento, ciudad y dirección.");
  if (email && !looksLikeEmail(email)) giftBad("Ese correo no sirve.");

  const db = adminDb();
  const orderItems = lines.map(lineToOrderItem);
  // Kit sin talla no tiene referencia de stock: no suma demanda hasta confirmar la talla.
  const demand = demandBySku(lines);
  await consumeWithoutReservation(db, demand);

  const now = Date.now();
  const ref = db.collection(COLLECTIONS.orders).doc();
  let orderNumber: string;
  try {
    orderNumber = await nextOrderNumber(db);
  } catch (error) {
    await restoreUnits(db, demand).catch(() => undefined);
    throw error;
  }
  const conversationId = giftText(input.conversationId, 120) || undefined;
  const notes = giftText(input.notes, 300);
  const order: MoraOrder = {
    id: ref.id,
    orderNumber,
    status: "paid",
    channel: !conversationId
      ? "manual"
      : isInstagramConversationId(conversationId)
        ? "instagram"
        : "whatsapp",
    payment: { method: "efectivo", status: "approved", reference: "Regalo" },
    customer: {
      firstName,
      lastName,
      email,
      phone,
      ...(documentNumber ? { documentType: "CC", documentNumber } : {}),
    },
    shipping: {
      departamento,
      ciudad,
      direccion,
      envioCop: 0,
      fuente: "estatico",
      ...(referencia ? { referencia } : {}),
    },
    items: orderItems,
    // Subtotal al precio comercial, descuento total: la guía declara el valor real.
    totals: totalsOf(orderItems, 0, orderItems.reduce((sum, item) => sum + item.unitPrice * item.qty, 0)),
    timeline: [
      { status: "awaiting_payment", at: now, by: input.createdBy },
      { status: "paid", at: now, by: input.createdBy, note: "Regalo con envío" },
    ],
    meta: { gift: true, offerCode: "Regalo" },
    createdAt: now,
    updatedAt: now,
    paidAt: now,
    createdBy: input.createdBy,
    ...(notes ? { notes } : {}),
    ...(conversationId ? { conversationId } : {}),
  };

  try {
    await ref.set(order);
    await db.collection(COLLECTIONS.orderNumbers).doc(orderNumber).set({ orderId: ref.id, createdAt: now });
  } catch (error) {
    await restoreUnits(db, demand).catch(() => undefined);
    await ref.delete().catch(() => undefined);
    throw error;
  }

  if (conversationId) {
    // Sin `status: "sold"`: un regalo no cierra la venta del chat.
    await updateConversation(conversationId, {
      orderId: order.id,
      orderNumber: order.orderNumber,
    }).catch(() => undefined);
    const { addCrmNote } = await import("./crm");
    await addCrmNote({
      phone: conversationId,
      text: `Regalo ${order.orderNumber}`,
      by: input.createdBy,
      byName: "Regalos",
      kind: "system",
    }).catch(() => undefined);
  }

  if (email && input.notifyEmail) {
    const sent = await sendPaidCustomerEmail(order).catch((error) => {
      console.error("[email regalo]", error);
      return null;
    });
    if (sent?.ok) {
      const emails = { paidSentAt: Date.now() };
      await ref.set({ emails, updatedAt: Date.now() }, { merge: true }).catch(() => undefined);
      order.emails = emails;
    }
  }
  return order;
}

type WarrantyActor = { uid: string; name?: string };

function warrantyFail(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}

/** Anillos vendidos de la venta (sin cases, combos ni obsequios), juntos por referencia. */
function warrantyRingLines(
  order: MoraOrder,
  picks?: { index: number; qty: number }[],
  /** Garantía por talla: el anillo nuevo sale ya con esta talla. */
  size?: number,
): CartLine[] {
  const sold = order.items.flatMap((item, index) =>
    item.bonus || isAccessoryLine(item) || !isModelId(item.modelId) ? [] : [{ item, index }],
  );
  const units = sold.reduce((sum, row) => sum + Math.max(0, Math.round(row.item.qty || 0)), 0);
  let chosen = sold.map((row) => ({ item: row.item, qty: Math.max(0, Math.round(row.item.qty || 0)) }));
  if (picks && picks.length > 0) {
    const byIndex = new Map<number, number>();
    for (const pick of picks) {
      const index = Number(pick?.index);
      const qty = Math.round(Number(pick?.qty) || 0);
      const row = sold.find((entry) => entry.index === index);
      if (!row || qty < 1) warrantyFail("Elige qué anillo se repone.");
      if (qty > Math.max(1, Math.round(row.item.qty || 1))) warrantyFail("Esa cantidad no está en la venta.");
      const next = (byIndex.get(index) ?? 0) + qty;
      if (next > Math.max(1, Math.round(row.item.qty || 1))) warrantyFail("Esa cantidad no está en la venta.");
      byIndex.set(index, next);
    }
    chosen = sold
      .filter((row) => byIndex.has(row.index))
      .map((row) => ({ item: row.item, qty: byIndex.get(row.index) ?? 0 }));
  } else if (units > 1) {
    warrantyFail("Elige qué anillo se repone.");
  }
  const merged = new Map<string, CartLine>();
  for (const { item, qty } of chosen) {
    if (qty <= 0) continue;
    const line = normalizeCartLine({
      key: "",
      kind: "ring",
      modelId: item.modelId,
      finishId: item.finishId,
      size: size ?? 0,
      sizing: size ? "self" : "kit",
      qty,
    });
    const current = merged.get(line.key);
    merged.set(line.key, current ? { ...current, qty: current.qty + qty } : line);
  }
  return [...merged.values()];
}

/** Por qué esta venta no admite garantía, o null. */
function warrantyParentIssue(order: MoraOrder): string | null {
  if (order.meta?.splitFrom) return `Es un paquete aparte: abre la garantía en ${order.meta.splitFrom.orderNumber}.`;
  if (courtesyKind(order)) return "Un regalo o una garantía no abre otra garantía.";
  if (order.status !== "delivered") return "La garantía se abre sobre una venta entregada.";
  if (!order.items.some((item) => !item.bonus && !isAccessoryLine(item) && isModelId(item.modelId))) {
    return "Esta venta no tiene anillos.";
  }
  if (
    !order.shipping.direccion?.trim() ||
    !order.shipping.ciudad?.trim() ||
    !order.shipping.departamento?.trim() ||
    !order.customer.phone?.trim()
  ) {
    return "Faltan dirección, ciudad, departamento o teléfono en la venta. No se puede guiar.";
  }
  return null;
}

/**
 * Garantía de fábrica: abre un pedido hijo en cero que repone los anillos de una venta entregada.
 * Nace pagado y con anillos con medidor sin talla, así que primero sale el medidor (guía nueva) y
 * luego el anillo de reposición. El anillo nuevo descuenta inventario al confirmar la talla
 * (`confirmOrderSizes`), igual que cualquier kit. Con `reason: "size"` es de un solo anillo y sale ya
 * con la talla nueva, descontando inventario al crear; con `sizer` además, sale primero el medidor y
 * la talla se confirma (y descuenta) después, como en el defecto. No es una venta: sin estadísticas, Meta, factura
 * ni chat vendido. El anillo dañado NO vuelve al inventario.
 */
export async function createFactoryWarranty(input: {
  orderId: string;
  actor: WarrantyActor;
  /** Qué anillos reponer. Si la venta tiene uno solo, se puede omitir. */
  lines?: { index: number; qty: number }[];
  /** `size`: cambio por talla, sale ya con `size` y descuenta inventario. Por defecto, defecto de fábrica. */
  reason?: "defect" | "size";
  size?: number;
  /** Solo con `reason: "size"`: la talla aún no se sabe, sale primero el medidor. */
  sizer?: boolean;
}): Promise<{ order: MoraOrder; parent: MoraOrder }> {
  await Promise.all([releaseExpiredCheckouts().catch(() => undefined), ensurePricing()]);
  const db = adminDb();
  const parentRef = orderRef(db, input.orderId);

  const first = await getOrder(input.orderId);
  if (!first) warrantyFail("Pedido no encontrado.", 404);
  const issue = warrantyParentIssue(first);
  if (issue) warrantyFail(issue, 409);
  // Motivo talla (un solo anillo y se devuelve el anterior) y si además sale ya con la talla nueva.
  const bySize = input.reason === "size";
  const shipsSized = bySize && !input.sizer;
  const newSize = shipsSized ? Math.round(Number(input.size)) : 0;
  if (bySize) {
    if (shipsSized && (!Number.isFinite(newSize) || newSize < 1)) warrantyFail("Elige la talla que se envía.");
    const picked = warrantyRingLines(first, input.lines, newSize);
    if (picked.reduce((sum, line) => sum + line.qty, 0) !== 1) {
      warrantyFail("El cambio por talla es de un solo anillo.");
    }
    const ring = picked[0];
    const product = isModelId(ring.modelId) ? products[ring.modelId] : undefined;
    if (shipsSized && !product?.sizes.includes(newSize)) warrantyFail("Esa talla no existe para este anillo.");
  }

  // Antes de la transacción: si ésta falla se pierde un número, no queda un hijo a medias.
  const orderNumber = await nextOrderNumber(db);
  const childRef = db.collection(COLLECTIONS.orders).doc();
  const now = Date.now();
  const by = input.actor.uid;

  // Con talla: el anillo nuevo sale ya, así que descuenta inventario antes de abrir el pedido.
  const demand = shipsSized ? demandBySku(warrantyRingLines(first, input.lines, newSize)) : new Map<string, number>();
  if (demand.size) {
    try {
      await consumeWithoutReservation(db, demand);
    } catch (error) {
      warrantyFail(error instanceof Error ? error.message : "Sin stock suficiente.", 409);
    }
  }

  let result: { child: MoraOrder; parent: MoraOrder };
  try {
    result = await runWarrantyTransaction();
  } catch (error) {
    if (demand.size) await restoreUnits(db, demand).catch(() => undefined);
    throw error;
  }
  const { child, parent } = result;

  async function runWarrantyTransaction() {
    return db.runTransaction(async (tx) => {
    const snap = await tx.get(parentRef);
    if (!snap.exists) warrantyFail("Pedido no encontrado.", 404);
    const current = serializeOrder(snap.id, snap.data()!);
    const recheck = warrantyParentIssue(current);
    if (recheck) warrantyFail(recheck, 409);
    const openId = current.meta?.warrantyOrderId;
    if (openId) {
      const open = await tx.get(orderRef(db, openId));
      const openStatus = open.exists ? String(open.data()?.status ?? "") : "cancelled";
      if (openStatus !== "cancelled" && openStatus !== "delivered") {
        warrantyFail("Esta venta ya tiene una garantía.", 409);
      }
    }

    const items = warrantyRingLines(current, input.lines, shipsSized ? newSize : undefined).map(lineToOrderItem);
    if (items.some((item) => !item.unitPrice || (shipsSized ? !item.sku : item.sku))) {
      warrantyFail(
        shipsSized
          ? "No se pudo fijar la talla de la garantía."
          : "La garantía tiene que salir sin talla, para mandar el medidor primero.",
        409,
      );
    }
    if (shipsSized) {
      const picked = items.map((item) => ({ ...item, sizedAt: now }));
      items.splice(0, items.length, ...picked);
    }
    // Por talla: la referencia del anillo que el cliente devuelve, para el apartado Garantías.
    const returnedRow = bySize
      ? (input.lines?.[0] ? current.items[input.lines[0].index] : undefined) ??
        current.items.find((item) => !item.bonus && !isAccessoryLine(item) && isModelId(item.modelId))
      : undefined;
    const returnedSku = returnedRow?.sku || "";
    const sizerNote = `Garantía por talla de ${current.orderNumber}. Primero el medidor; la talla se confirma después.`;
    const customer = current.customer;
    const shipping = current.shipping;
    const conversationId = current.conversationId;
    const built: MoraOrder = {
      id: childRef.id,
      orderNumber,
      status: "paid",
      channel: !conversationId
        ? "manual"
        : isInstagramConversationId(conversationId)
          ? "instagram"
          : "whatsapp",
      payment: { method: "efectivo", status: "approved", reference: "Garantía" },
      customer: {
        firstName: customer.firstName,
        lastName: customer.lastName,
        email: customer.email ?? "",
        phone: customer.phone,
        ...(customer.documentType ? { documentType: customer.documentType } : {}),
        ...(customer.documentNumber ? { documentNumber: customer.documentNumber } : {}),
      },
      shipping: {
        departamento: shipping.departamento,
        ciudad: shipping.ciudad,
        direccion: shipping.direccion,
        envioCop: 0,
        fuente: shipping.fuente ?? "estatico",
        ...(shipping.referencia ? { referencia: shipping.referencia } : {}),
      },
      items,
      // Subtotal al precio comercial, descuento total: la guía declara el valor real.
      totals: totalsOf(items, 0, items.reduce((sum, item) => sum + item.unitPrice * item.qty, 0)),
      notes: shipsSized
        ? `Garantía por talla de ${current.orderNumber}. Se envía talla ${newSize}.`
        : bySize
          ? sizerNote
          : `Garantía de fábrica de ${current.orderNumber}. Primero el medidor; la talla se confirma después.`,
      timeline: [
        { status: "awaiting_payment", at: now, by },
        {
          status: "paid",
          at: now,
          by,
          note: shipsSized
            ? `Garantía por talla de ${current.orderNumber}: talla ${newSize}`
            : bySize
              ? sizerNote
              : `Garantía de ${current.orderNumber}`,
        },
      ],
      meta: {
        warranty: {
          parentOrderId: current.id,
          reason: bySize ? ("size" as const) : ("defect" as const),
          ...(returnedSku ? { returnedSku } : {}),
        },
        offerCode: "Garantía",
      },
      createdAt: now,
      updatedAt: now,
      paidAt: now,
      createdBy: by,
      ...(conversationId ? { conversationId } : {}),
    };
    const parentTimeline = [
      ...current.timeline,
      { status: current.status, at: now, by, note: `Garantía ${orderNumber}` },
    ];
    tx.set(childRef, built);
    tx.set(db.collection(COLLECTIONS.orderNumbers).doc(orderNumber), { orderId: childRef.id, createdAt: now });
    tx.update(parentRef, {
      "meta.warrantyOrderId": childRef.id,
      "meta.warrantyDamagedAt": FieldValue.delete(),
      timeline: parentTimeline,
      updatedAt: now,
    });
    return {
      child: built,
      parent: {
        ...current,
        meta: { ...current.meta, warrantyOrderId: childRef.id, warrantyDamagedAt: undefined },
        timeline: parentTimeline,
        updatedAt: now,
      } as MoraOrder,
    };
    });
  }

  if (parent.conversationId) {
    const { addCrmNote } = await import("./crm");
    await addCrmNote({
      phone: parent.conversationId,
      text: `Garantía ${child.orderNumber} de ${parent.orderNumber}`,
      by,
      byName: input.actor.name || "Garantías",
      kind: "system",
    }).catch(() => undefined);
  }

  const email = child.customer.email.trim();
  if (email && looksLikeEmail(email)) {
    const sent = await sendPaidCustomerEmail(child).catch((error) => {
      console.error("[email garantía]", error);
      return null;
    });
    if (sent?.ok) {
      const emails = { paidSentAt: Date.now() };
      await childRef.set({ emails, updatedAt: Date.now() }, { merge: true }).catch(() => undefined);
      child.emails = emails;
    }
  }
  return { order: child, parent };
}

/**
 * El anillo dañado llegó. Se llama desde la venta original o desde el hijo; escribe la fecha una
 * sola vez. No bloquea el envío del anillo nuevo. El anillo dañado no vuelve al inventario; el que
 * vuelve por un cambio de talla entra al apartado Garantías (`warrantyStock`), no al stock de venta.
 */
export async function markWarrantyRingReceived(input: {
  orderId: string;
  actor: WarrantyActor;
}): Promise<{ order: MoraOrder; child: MoraOrder; parent: MoraOrder | null }> {
  const db = adminDb();
  const asked = await getOrder(input.orderId);
  if (!asked) warrantyFail("Pedido no encontrado.", 404);
  const childId = asked.meta?.warranty ? asked.id : asked.meta?.warrantyOrderId;
  if (!childId) warrantyFail("Este pedido no tiene garantía.", 409);
  const childRef = orderRef(db, childId);

  const { child, parent } = await db.runTransaction(async (tx) => {
    const childSnap = await tx.get(childRef);
    if (!childSnap.exists) warrantyFail("No encontramos la garantía.", 404);
    const current = serializeOrder(childSnap.id, childSnap.data()!);
    const parentId = current.meta?.warranty?.parentOrderId;
    if (!parentId) warrantyFail("Este pedido no es una garantía.", 409);
    if (current.status === "cancelled") warrantyFail("Esa garantía está cancelada.", 409);
    const parentRef = orderRef(db, parentId);
    const parentSnap = await tx.get(parentRef);
    const parentCurrent = parentSnap.exists ? serializeOrder(parentSnap.id, parentSnap.data()!) : null;
    if (current.meta?.warranty?.damagedReceivedAt) {
      return { child: current, parent: parentCurrent };
    }

    const now = Date.now();
    const by = input.actor.uid;
    const childTimeline = [
      ...current.timeline,
      { status: current.status, at: now, by, note: "Anillo dañado recibido" },
    ];
    const returnedSku = current.meta?.warranty?.reason === "size" ? current.meta.warranty.returnedSku : undefined;
    if (returnedSku) {
      tx.set(
        warrantyStockRef(db, returnedSku),
        { sku: returnedSku, units: FieldValue.increment(1), updatedAt: now },
        { merge: true },
      );
    }
    tx.update(childRef, {
      "meta.warranty.damagedReceivedAt": now,
      timeline: childTimeline,
      updatedAt: now,
    });
    let nextParent = parentCurrent;
    if (parentCurrent) {
      const parentTimeline = [
        ...parentCurrent.timeline,
        {
          status: parentCurrent.status,
          at: now,
          by,
          note: `Anillo dañado recibido · garantía ${current.orderNumber}`,
        },
      ];
      tx.update(parentRef, {
        "meta.warrantyDamagedAt": now,
        timeline: parentTimeline,
        updatedAt: now,
      });
      nextParent = {
        ...parentCurrent,
        meta: { ...parentCurrent.meta, warrantyDamagedAt: now },
        timeline: parentTimeline,
        updatedAt: now,
      };
    }
    return {
      child: {
        ...current,
        meta: {
          ...current.meta,
          warranty: { ...current.meta!.warranty!, damagedReceivedAt: now },
        },
        timeline: childTimeline,
        updatedAt: now,
      } as MoraOrder,
      parent: nextParent,
    };
  });

  return { order: asked.id === child.id ? child : (parent ?? asked), child, parent };
}

/**
 * El medidor corregido ya llegó. El pedido sigue en `sizer_transit`: con la talla puesta,
 * lo siguiente es enviar el anillo. No marca el pedido como entregado.
 */
export async function markSizerDelivered(input: { orderId: string; by: string }): Promise<MoraOrder> {
  const db = adminDb();
  const ref = orderRef(db, input.orderId);
  const snap = await ref.get();
  if (!snap.exists) throw Object.assign(new Error("Pedido no encontrado."), { status: 404 });
  const order = serializeOrder(snap.id, snap.data()!);
  const sizer = order.shipments?.sizer;
  if (order.status !== "sizer_transit" || !sizer?.corrected || sizer.status === "delivered") {
    throw Object.assign(new Error("Este medidor no está en camino."), { status: 409 });
  }
  const now = Date.now();
  const nextSizer = { ...sizer, status: "delivered" as const, deliveredAt: now };
  const timeline = [
    ...order.timeline,
    { status: order.status, at: now, by: input.by, note: "Medidor entregado" },
  ];
  await ref.update({ "shipments.sizer": nextSizer, timeline, updatedAt: now });
  return { ...order, shipments: { ...order.shipments, sizer: nextSizer }, timeline, updatedAt: now };
}

/** Une el chat con el pedido. Con el pago adentro, el chat queda como vendido. */
async function linkConversation(order: MoraOrder, by: string | undefined, state: "pending" | "sold") {
  const conversationId = order.conversationId;
  if (!conversationId) return;
  const phone = normalizePhone(order.customer.phone ?? "");
  await updateConversation(conversationId, {
    ...(state === "sold" ? { status: "sold" as const } : {}),
    orderId: order.id,
    orderNumber: order.orderNumber,
    // Chat de Instagram: el celular del pedido lo une con sus compras y con su WhatsApp.
    ...(isInstagramConversationId(conversationId) && phone.length >= 12 ? { phone } : {}),
  }).catch(() => undefined);
  const { addCrmNote } = await import("./crm");
  await addCrmNote({
    phone: conversationId,
    text:
      state === "sold"
        ? `Venta ${order.orderNumber}`
        : `Pedido ${order.orderNumber} creado, esperando el pago`,
    by: by ?? "sistema",
    byName: "Ventas",
    kind: "system",
  }).catch(() => undefined);
}

/**
 * Todo lo que pasa cuando un pedido queda pagado, venga de donde venga:
 * estadísticas, correo al cliente y al equipo, compra en Meta/CRM y chat vendido.
 * Nunca lanza: el pedido ya está pagado y nada de esto lo puede devolver.
 */
async function settlePaidOrder(order: MoraOrder, by?: string) {
  await bumpDailyStats(order).catch((error) => console.error("[stats]", error));
  if (order.customer.email?.trim()) {
    await sendPaidCustomerEmail(order).catch((error) =>
      console.error("[email paid customer]", error),
    );
  }
  await sendPaidStaffEmail(order).catch(() => undefined);
  await recordPurchase(order).catch((error) => console.error("[orders] compra", error));
  await linkConversation(order, by, "sold");
  const emails = { ...(order.emails ?? {}), paidSentAt: Date.now() };
  await orderRef(adminDb(), order.id)
    .set({ emails, updatedAt: Date.now() }, { merge: true })
    .catch(() => undefined);
  return emails;
}

export async function getOrder(id: string) {
  const snap = await orderRef(adminDb(), id).get();
  if (!snap.exists) return null;
  return serializeOrder(snap.id, snap.data()!);
}

/**
 * Observación interna de la venta (`notes`). Vacía la borra. Sin cambios no escribe.
 * No toca el timeline (es público), ni el estado, ni el inventario, ni el envío.
 */
export async function updateOrderNotes(orderId: string, notes: string) {
  const order = await getOrder(orderId);
  if (!order) throw Object.assign(new Error("Pedido no encontrado."), { status: 404 });
  const next = notes.trim();
  if (next === (order.notes ?? "").trim()) return order;
  const now = Date.now();
  await orderRef(adminDb(), order.id).update({
    notes: next ? next : FieldValue.delete(),
    updatedAt: now,
  });
  const updated: MoraOrder = { ...order, updatedAt: now };
  if (next) updated.notes = next;
  else delete updated.notes;
  return updated;
}

export async function getOrderByNumber(orderNumber: string) {
  const db = adminDb();
  const index = await db
    .collection(COLLECTIONS.orderNumbers)
    .doc(orderNumber.trim().toUpperCase())
    .get();
  if (index.exists) {
    const orderId = (index.data() as { orderId?: string }).orderId;
    if (orderId) return getOrder(orderId);
  }
  const snap = await db
    .collection(COLLECTIONS.orders)
    .where("orderNumber", "==", orderNumber.trim().toUpperCase())
    .limit(1)
    .get();
  if (snap.empty) return null;
  return serializeOrder(snap.docs[0].id, snap.docs[0].data());
}

/** Pedidos del más nuevo al más viejo; sin `limit`, todos. */
export async function listOrders(limit?: number) {
  const query = adminDb().collection(COLLECTIONS.orders).orderBy("createdAt", "desc");
  const snap = await (limit ? query.limit(limit) : query).get();
  return snap.docs.map((doc) => serializeOrder(doc.id, doc.data()));
}

function samePhone(order: MoraOrder, digits: string) {
  const other = (order.customer.phone ?? "").replace(/\D/g, "");
  if (!other || !digits) return false;
  return other === digits || other.endsWith(digits.slice(-10)) || digits.endsWith(other.slice(-10));
}

export async function listOrdersByPhone(phone: string, limit = 200) {
  const digits = phone.replace(/\D/g, "");
  if (!digits) return [];
  const orders = await listOrders(limit);
  return orders.filter((order) => samePhone(order, digits));
}

/** Pedidos de un chat: los que se registraron desde él y los del mismo celular. */
export async function listOrdersForChat(conversationId: string, phone: string, limit = 200) {
  const digits = phone.replace(/\D/g, "");
  const orders = await listOrders(limit);
  return orders.filter((order) => order.conversationId === conversationId || samePhone(order, digits));
}

export async function fulfillBoldPayment(input: {
  reference: string;
  transactionId?: string;
  amountCop?: number;
  paymentType?: string;
  status: string;
  orderId?: string;
}) {
  return fulfillOnlinePayment({ ...input, method: "bold" });
}

export async function fulfillAddiPayment(input: {
  reference: string;
  transactionId?: string;
  amountCop?: number;
  paymentType?: string;
  status: string;
  orderId?: string;
}) {
  return fulfillOnlinePayment({ ...input, method: "addi" });
}

/** `status` en el vocabulario de Bold; `providerStatus` es el de Sistecrédito, tal cual. */
export async function fulfillSistecreditoPayment(input: {
  reference: string;
  transactionId?: string;
  amountCop?: number;
  paymentType?: string;
  status: string;
  providerStatus?: string;
  orderId?: string;
}) {
  return fulfillOnlinePayment({ ...input, method: "sistecredito" });
}

async function fulfillOnlinePayment(input: {
  reference: string;
  transactionId?: string;
  amountCop?: number;
  paymentType?: string;
  status: string;
  providerStatus?: string;
  orderId?: string;
  method: OnlinePaymentMethod;
}) {
  const db = adminDb();
  if (input.orderId) {
    const byMeta = await getOrder(input.orderId);
    if (byMeta) return fulfillOrderDoc(byMeta, { ...input, reference: input.reference });
  }
  const fields =
    input.method === "sistecredito"
      ? (["payment.sistecreditoReference"] as const)
      : input.method === "addi"
        ? (["payment.addiReference", "payment.boldReference"] as const)
        : (["payment.boldReference", "payment.wompiReference", "payment.addiReference"] as const);
  for (const field of fields) {
    const snap = await db
      .collection(COLLECTIONS.orders)
      .where(field, "==", input.reference)
      .limit(1)
      .get();
    if (!snap.empty) {
      return fulfillOrderDoc(serializeOrder(snap.docs[0].id, snap.docs[0].data()), {
        ...input,
        reference: input.reference,
      });
    }
  }
  return null;
}

export async function setOrderBoldReference(orderId: string, boldReference: string) {
  return setOrderPaymentReference(orderId, { method: "bold", reference: boldReference });
}

export async function setOrderPaymentReference(
  orderId: string,
  input: { method: OnlinePaymentMethod; reference: string },
) {
  const db = adminDb();
  const ref = orderRef(db, orderId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new Error("Pedido no encontrado.");
    const order = serializeOrder(snap.id, snap.data()!);
    if (order.status !== "awaiting_payment") {
      throw new Error("Ese pedido ya no espera pago.");
    }
    if (order.payment.status === "approved") {
      throw new Error("Ese pedido ya está pagado.");
    }
    tx.set(
      ref,
      {
        payment: {
          ...order.payment,
          method: input.method,
          status: "pending",
          ...(input.method === "sistecredito"
            ? { sistecreditoReference: input.reference }
            : input.method === "addi"
              ? { addiReference: input.reference }
              : { boldReference: input.reference }),
        },
        updatedAt: Date.now(),
      },
      { merge: true },
    );
  });
}

async function fulfillOrderDoc(
  order: MoraOrder,
  input: {
    transactionId?: string;
    amountCop?: number;
    paymentType?: string;
    status: string;
    providerStatus?: string;
    method?: OnlinePaymentMethod;
    reference?: string;
  },
) {
  const status = input.status.toUpperCase();
  const db = adminDb();
  const ref = orderRef(db, order.id);

  const outcome = await db.runTransaction(async (tx) => {
    const fresh = await tx.get(ref);
    if (!fresh.exists) return { kind: "missing" as const, order };
    const current = serializeOrder(fresh.id, fresh.data()!);
    // Aprobado después de vencer o de que el equipo lo cancelara: la plata entró, no se pierde.
    const late = current.status === "cancelled" && status === "APPROVED" && !current.paidAt;
    if (current.status === "cancelled" && !late) {
      return { kind: "cancelled" as const, order: current };
    }
    if (current.status === "paid" || current.payment.status === "approved") {
      return { kind: "duplicate" as const, order: current };
    }
    if (current.status !== "awaiting_payment" && !late) {
      return { kind: "skip" as const, order: current };
    }

    const now = Date.now();
    const method = input.method ?? current.payment.method;
    if (status !== "APPROVED") {
      const paymentStatus: PaymentStatus =
        status === "REJECTED" || status === "DECLINED"
          ? "declined"
          : status === "VOIDED"
            ? "voided"
            : status === "FAILED" || status === "ERROR"
              ? "error"
              : "pending";
      // Addi o Sistecrédito rechazado es definitivo: la pieza vuelve a la venta. Bold suele
      // reintentar en el mismo widget, así que conserva el apartado hasta que venza.
      const release =
        (method === "addi" || method === "sistecredito") &&
        paymentStatus !== "pending" &&
        holdsStock(current);
      const next: MoraOrder = {
        ...current,
        payment:
          method === "sistecredito"
            ? {
                ...current.payment,
                status: paymentStatus,
                sistecreditoTransactionId: input.transactionId,
                sistecreditoStatus: input.providerStatus ?? input.status,
              }
            : {
                ...current.payment,
                status: paymentStatus,
                boldTransactionId: input.transactionId,
                boldPaymentType: input.paymentType,
              },
        ...(release
          ? { meta: { ...current.meta, stockHeld: false, holdUntil: undefined } }
          : {}),
        updatedAt: now,
      };
      tx.update(ref, {
        payment: next.payment,
        updatedAt: now,
        ...(release ? { "meta.stockHeld": false, "meta.holdUntil": FieldValue.delete() } : {}),
      });
      if (release) releaseInTransaction(tx, db, demandFromItems(current.items));
      return { kind: "recorded" as const, order: next };
    }

    if (input.amountCop != null && input.amountCop !== current.totals.total) {
      throw new Error("El monto del pago no coincide con el pedido.");
    }

    const stock = await consumeInTransaction(
      tx,
      db,
      demandFromItems(current.items),
      holdsStock(current) && !late,
    );
    stock.apply();
    const base: MoraOrder = { ...current, meta: { ...current.meta } };
    delete base.cancelledAt;
    delete base.meta!.holdUntil;
    if (stock.short) base.meta!.oversold = true;
    const note = [
      method === "addi"
        ? "Pago con Addi"
        : method === "sistecredito"
          ? "Pago con Sistecrédito"
          : "Pago en línea",
      late ? "llegó después de que el checkout venciera" : "",
      stock.short ? "no había stock libre: reponer la pieza o reembolsar" : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const paidPayment: MoraOrder["payment"] =
      method === "sistecredito"
        ? {
            ...current.payment,
            method: "sistecredito",
            status: "approved",
            sistecreditoTransactionId: input.transactionId,
            sistecreditoReference: current.payment.sistecreditoReference ?? input.reference,
            sistecreditoStatus: input.providerStatus ?? input.status,
          }
        : {
            ...current.payment,
            method: method === "addi" ? "addi" : "bold",
            status: "approved",
            boldTransactionId:
              method === "addi" ? current.payment.boldTransactionId : input.transactionId,
            boldReference: current.payment.boldReference ?? current.payment.wompiReference,
            boldPaymentType: method === "addi" ? current.payment.boldPaymentType : input.paymentType,
            addiApplicationId:
              method === "addi" ? input.transactionId : current.payment.addiApplicationId,
            addiReference:
              method === "addi"
                ? (current.payment.addiReference ?? input.reference)
                : current.payment.addiReference,
            addiStatus: method === "addi" ? input.status : current.payment.addiStatus,
          };
    const paid: MoraOrder = {
      ...base,
      status: "paid",
      payment: paidPayment,
      paidAt: now,
      updatedAt: now,
      timeline: [...current.timeline, { status: "paid", at: now, note }],
    };
    tx.set(ref, paid);
    return { kind: "applied" as const, order: paid, late };
  });

  if (outcome.kind !== "applied" && outcome.kind !== "duplicate") {
    return outcome.order;
  }

  const paid = outcome.order;
  if (outcome.kind === "applied") {
    // Al vencer, el código ya devolvió su uso apartado: no se liquida dos veces.
    if (paid.meta?.discountCode && !outcome.late) {
      await settleDiscountCode(paid.meta.discountCode).catch((error) =>
        console.error("[discount settle]", error),
      );
    }
    await settlePaidOrder(paid);
  }

  if (paid.status === "paid" && paid.payment.status === "approved") {
    await tryEmitPaidOrderInvoice(db, paid).catch((error) =>
      console.error("[matias]", error),
    );
  }
  return paid;
}

async function recordPurchase(order: MoraOrder) {
  const purchaseEventId = order.meta?.purchaseEventId ?? `purchase-${order.id}`;
  await orderRef(adminDb(), order.id).set(
    { meta: { ...(order.meta ?? {}), purchaseEventId } },
    { merge: true },
  );
  await markCartRecovered({
    sessionId: order.meta?.cartSessionId,
    offerCode: order.meta?.offerCode,
    email: order.customer.email,
    orderId: order.id,
    orderNumber: order.orderNumber,
  }).catch(() => undefined);
  await markLeadSold({
    phone: order.customer.phone,
    email: order.customer.email,
    orderId: order.id,
    orderNumber: order.orderNumber,
  }).catch(() => undefined);
  await recordInsightsPurchase(order).catch(() => undefined);
  await recordChatPurchase(order).catch((error) => console.error("[orders] chat vendido", error));
  await sendMetaEvent({
    name: "Purchase",
    eventId: purchaseEventId,
    sourceUrl: undefined,
    actionSource: "website",
    user: {
      email: order.customer.email,
      phone: order.customer.phone,
      firstName: order.customer.firstName,
      lastName: order.customer.lastName,
      city: order.shipping.ciudad,
      state: order.shipping.departamento,
    },
    attribution: order.attribution,
    data: {
      currency: "COP",
      value: order.totals.total,
      order_id: order.orderNumber,
      content_ids: order.items.map((item) => item.sku),
      content_type: "product",
      num_items: order.items.reduce((sum, item) => sum + item.qty, 0),
    },
  }).catch(() => undefined);
}

type TransitionInput = {
  orderId: string;
  to: OrderStatus;
  by: string;
  trackingNumber?: string;
  note?: string;
};

/** Cambios de estado que mueven el envío: se leen, validan y escriben en una sola transacción. */
const SHIPMENT_STATUSES: OrderStatus[] = ["sizer_transit", "in_transit", "delivered"];

/** La venta leída, si admite ese cambio de estado. */
function transitionSource(snap: DocumentSnapshot, input: TransitionInput) {
  if (!snap.exists) throw new Error("Pedido no encontrado.");
  const order = serializeOrder(snap.id, snap.data()!);
  if (!canTransition(order.status, input.to)) {
    throw new Error("Ese cambio de estado no está permitido.");
  }
  if ((order.guideLock?.until ?? 0) > Date.now()) {
    throw Object.assign(new Error("Se está creando la guía de esta venta. Espera un momento y vuelve a intentar."), {
      status: 409,
    });
  }
  const typed = input.trackingNumber?.trim();
  if (typed && order.discardedGuides?.some((guide) => guide.number === typed)) {
    throw Object.assign(new Error("Esa guía se descartó al cambiar el destino. Actualiza."), { status: 409 });
  }
  return order;
}

function transitionBase(order: MoraOrder, input: TransitionInput, now: number): Partial<MoraOrder> {
  const note =
    input.note ??
    (input.to === "delivered" && order.status !== "in_transit" ? "Marcado entregado a mano" : undefined);
  return {
    status: input.to,
    updatedAt: now,
    timeline: [
      ...order.timeline,
      {
        status: input.to,
        at: now,
        by: input.by,
        note,
      },
    ],
  };
}

/** `update` solo con lo que cambia: no revive campos borrados (p. ej. al editar el destino). */
async function transitionShipment(db: Firestore, ref: DocumentReference, input: TransitionInput) {
  return db.runTransaction(async (tx) => {
    const order = transitionSource(await tx.get(ref), input);
    if ((input.to === "sizer_transit" || input.to === "in_transit") && ridesWithParent(order)) {
      throw Object.assign(
        new Error(`Va con el envío de ${order.meta?.addonOf?.orderNumber}: márcalo desde esa venta.`),
        { status: 409 },
      );
    }
    if (input.to === "delivered" && orderNeedsSize(order.items)) {
      throw new Error("Falta la talla. Ponla antes de marcarlo entregado.");
    }

    const now = Date.now();
    const base = transitionBase(order, input, now);
    const patch: Record<string, unknown> = { ...base };
    const next: MoraOrder = { ...order, ...base };

    if (input.to === "sizer_transit") {
      if (!orderHasSizer(order.items)) {
        throw new Error("Este pedido no lleva medidor.");
      }
      const sizer = legFromShipping(order, "sizer", "in_transit");
      sizer.dispatchedAt = now;
      sizer.trackingNumber = input.trackingNumber?.trim() || sizer.trackingNumber;
      if (!sizer.trackingNumber) {
        throw new Error("Primero crea la guía del medidor o escribe su número.");
      }
      patch["shipments.sizer"] = sizer;
      next.shipments = { ...(order.shipments ?? {}), sizer };
    }
    if (input.to === "in_transit") {
      if (orderNeedsSize(order.items)) {
        throw new Error("Falta la talla. Ponla tú o espera a que el cliente la confirme.");
      }
      const rings = legFromShipping(order, "rings", "in_transit");
      rings.dispatchedAt = now;
      rings.trackingNumber = input.trackingNumber?.trim() || rings.trackingNumber;
      if (!rings.trackingNumber || rings.trackingNumber === order.shipments?.sizer?.trackingNumber) {
        throw new Error(
          orderHasSizer(order.items)
            ? "Primero crea la guía de los anillos o escribe su número."
            : "Primero crea la guía o escribe su número.",
        );
      }
      patch.dispatchedAt = next.dispatchedAt = now;
      patch["shipments.rings"] = rings;
      next.shipments = { ...(order.shipments ?? {}), rings };
      patch["shipping.trackingNumber"] = rings.trackingNumber;
      if (rings.trackingNumber !== order.shipping.trackingNumber) {
        patch.customerGuideId = FieldValue.delete();
        delete next.customerGuideId;
      }
      next.shipping = { ...order.shipping, trackingNumber: rings.trackingNumber };
    }
    if (input.to === "delivered") {
      patch.deliveredAt = next.deliveredAt = now;
      // Rótulo de Mora (Cali o Jamundí): el domiciliario lo entrega sin pasar por «en camino».
      // El tramo de los anillos se cierra con él para que el rastreo no quede pendiente.
      const rings = order.shipments?.rings;
      if (rings && isLocalLeg(rings)) {
        const closed = { ...rings, status: "delivered" as const, deliveredAt: now, dispatchedAt: rings.dispatchedAt ?? now };
        patch["shipments.rings"] = closed;
        next.shipments = { ...(order.shipments ?? {}), rings: closed };
        if (!order.dispatchedAt) patch.dispatchedAt = next.dispatchedAt = now;
      }
    }

    tx.update(ref, patch);
    return { order, next };
  });
}

/** Pago y cancelación: tocan inventario y cupones antes de escribir. */
async function transitionPayment(db: Firestore, ref: DocumentReference, input: TransitionInput) {
  const order = transitionSource(await ref.get(), input);
  // Pagado: la plata, la pieza y la factura vuelven por `cancelPaidOrder`, no por aquí.
  if (input.to === "cancelled" && cancelNeedsRefund(order)) {
    throw Object.assign(new Error("Este pedido ya está pagado. Cancélalo con la devolución."), {
      status: 409,
    });
  }

  const now = Date.now();
  const patch = transitionBase(order, input, now);
  const leavesPending = order.status === "awaiting_payment" && input.to !== "awaiting_payment";
  if (input.to === "cancelled") {
    patch.cancelledAt = now;
    if (order.status === "awaiting_payment") {
      if (holdsStock(order)) await releaseReservation(db, demandFromItems(order.items));
      patch.meta = { ...order.meta, stockHeld: false };
      if (order.meta?.discountCode) {
        await releaseDiscountCode(order.meta.discountCode).catch(() => undefined);
      }
    }
  }
  if (input.to === "paid" && order.status === "awaiting_payment") {
    patch.paidAt = now;
    patch.payment = { ...order.payment, status: "approved" };
    if (holdsStock(order)) await consumeReservation(db, demandFromItems(order.items));
    else await consumeWithoutReservation(db, demandFromItems(order.items));
    if (order.meta?.discountCode) {
      await settleDiscountCode(order.meta.discountCode).catch(() => undefined);
    }
  }

  await ref.set(patch, { merge: true });
  if (leavesPending && order.meta?.holdUntil) {
    await ref.update({ "meta.holdUntil": FieldValue.delete() });
  }
  return { order, next: { ...order, ...patch } as MoraOrder };
}

export async function transitionOrder(input: TransitionInput) {
  const db = adminDb();
  const ref = orderRef(db, input.orderId);
  const { order, next } = SHIPMENT_STATUSES.includes(input.to)
    ? await transitionShipment(db, ref, input)
    : await transitionPayment(db, ref, input);
  await followParentShipment(next, input.to, input.by);
  const emails = { ...(order.emails ?? {}) };

  if (input.to === "paid" && order.status === "awaiting_payment") {
    // Mismo cierre que un pago en línea: estadísticas, correos, compra y factura.
    Object.assign(emails, await settlePaidOrder(next, input.by));
    const invoice = await tryEmitPaidOrderInvoice(db, next).catch(() => null);
    if (invoice && invoice.snapshot.status !== "skipped") next.invoice = invoice.snapshot;
  }

  if (input.to === "sizer_transit" && !emails.sizerDispatchedSentAt) {
    await sendSizerDispatchedEmail(next).catch((error) =>
      console.error("[email sizer]", error),
    );
    emails.sizerDispatchedSentAt = Date.now();
  }

  if (input.to === "in_transit" && !emails.dispatchedSentAt) {
    const extras = await packageExtras(next).catch((error) => {
      console.error("[email dispatch] piezas añadidas", error);
      return [];
    });
    await sendDispatchedCustomerEmail(
      next,
      extras.map((row) => row.item),
    ).catch((error) => console.error("[email dispatch]", error));
    emails.dispatchedSentAt = Date.now();
  }

  if (input.to === "delivered" && !emails.deliveredSentAt) {
    await sendDeliveredCustomerEmail(next).catch((error) =>
      console.error("[email delivered]", error),
    );
    emails.deliveredSentAt = Date.now();
  }

  if (input.to === "cancelled" && !emails.cancelledSentAt) {
    await sendCancelledCustomerEmail(next).catch((error) =>
      console.error("[email cancelled]", error),
    );
    emails.cancelledSentAt = Date.now();
  }

  // Solo las marcas nuevas: reescribir `emails` reviviría las que un cambio de destino borró.
  const added = Object.entries(emails).filter(
    ([key, value]) => value !== order.emails?.[key as keyof typeof emails],
  );
  if (added.length > 0) {
    next.emails = emails;
    await ref.update(Object.fromEntries(added.map(([key, value]) => [`emails.${key}`, value])));
  }

  return next;
}

/** Ventas hijas de «Añadir artículo» de este pedido. */
async function addonChildren(order: MoraOrder): Promise<MoraOrder[]> {
  const found = await Promise.all((order.meta?.addonOrderIds ?? []).map((id) => getOrder(id)));
  return found.filter((child): child is MoraOrder => Boolean(child));
}

/** Piezas que van en la caja de este pedido aunque se cobraron en otra venta. */
export async function packageExtras(order: MoraOrder) {
  return addonPackageItems(order.id, await addonChildren(order));
}

/**
 * Las hijas que van en este paquete pasan a en camino o entregado con él. Sin correos: el cliente
 * ya recibe los de la venta original. No tumba el cambio de estado si una falla.
 */
export async function followParentShipment(parent: MoraOrder, to: OrderStatus, by: string) {
  const db = adminDb();
  for (const id of parent.meta?.addonOrderIds ?? []) {
    await db
      .runTransaction(async (tx) => {
        const ref = orderRef(db, id);
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        const child = serializeOrder(snap.id, snap.data()!);
        if (!addonFollows(child, parent.id, to)) return;
        const now = Date.now();
        tx.set(
          ref,
          {
            status: to,
            updatedAt: now,
            ...(to === "in_transit"
              ? { dispatchedAt: now, emails: { dispatchedSentAt: now } }
              : { deliveredAt: now, emails: { deliveredSentAt: now } }),
            timeline: [
              ...child.timeline,
              { status: to, at: now, by, note: `Con el envío de ${parent.orderNumber}` },
            ],
          },
          { merge: true },
        );
      })
      .catch((error) => console.error("[venta añadida] seguimiento", id, error));
  }
}

/**
 * Igual que `notifyGuideReady`, pero sin retener al admin: espera el correo un rato corto y, si
 * Resend tarda más, responde y el envío termina tras la respuesta. Se espera un poco porque en
 * Cloud Run lo que corre tras responder puede quedarse casi sin CPU. Solo dentro de una petición.
 */
export async function notifyGuideReadySoon(orderId: string, kind: "sizer" | "rings") {
  const sending = notifyGuideReady(orderId, kind);
  after(() => sending);
  await Promise.race([sending, new Promise((resolve) => setTimeout(resolve, 2500))]);
}

/** Avisa al cliente que su envío ya tiene guía. Una sola vez por guía; no tumba la guía si falla. */
export async function notifyGuideReady(orderId: string, kind: "sizer" | "rings") {
  try {
    const db = adminDb();
    const ref = orderRef(db, orderId);
    const snap = await ref.get();
    if (!snap.exists) return;
    const order = serializeOrder(snap.id, snap.data()!);
    const flag = kind === "sizer" ? "sizerGuideReadySentAt" : "guideReadySentAt";
    const dispatched = kind === "sizer" ? order.emails?.sizerDispatchedSentAt : order.emails?.dispatchedSentAt;
    if (order.emails?.[flag] || dispatched) return;
    const number = order.shipments?.[kind]?.trackingNumber?.trim();
    if (!number) return;
    const sent = await sendGuideReadyCustomerEmail(order, kind);
    if (!sent.ok) return;
    // Solo la marca (sin reescribir `emails`), y solo si esa guía sigue vigente.
    await db.runTransaction(async (tx) => {
      const current = await tx.get(ref);
      if (!current.exists) return;
      const fresh = serializeOrder(current.id, current.data()!);
      if (fresh.shipments?.[kind]?.trackingNumber?.trim() !== number) return;
      tx.update(ref, { [`emails.${flag}`]: Date.now() });
    });
  } catch (error) {
    console.error("[email guide ready]", error);
  }
}

/** Campos de la guía que también se copian al tramo. */
const LEG_GUIDE_FIELDS = [
  "trackingNumber",
  "hekaGuideId",
  "hekaStatus",
  "hekaStatusLabel",
  "guideProvider",
  "dropiOrderId",
  "carrier",
  "carrierLabel",
] as const;

type GuideInput = {
  orderId: string;
  by: string;
  shipping: Partial<MoraOrder["shipping"]>;
  note?: string;
  kind?: "sizer" | "rings";
  /** Número o id de la guía que se consultó: si ya no es la vigente, no se escribe nada. */
  expectGuide?: string;
};

/** En transacción y escribiendo solo lo recibido: no pisa un cambio de destino hecho a la vez. */
export async function attachShippingGuide(input: GuideInput): Promise<MoraOrder> {
  const db = adminDb();
  const ref = orderRef(db, input.orderId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new Error("Pedido no encontrado.");
    const order = serializeOrder(snap.id, snap.data()!);
    const current = input.kind ? order.shipments?.[input.kind] : undefined;
    if (input.expectGuide) {
      const live = [current, order.shipping].flatMap((row) => [
        row?.trackingNumber,
        row?.hekaGuideId,
        row?.dropiOrderId,
      ]);
      if (!live.some((value) => value?.trim() === input.expectGuide)) {
        throw Object.assign(new Error("La guía de esta venta cambió mientras se consultaba. Actualiza."), {
          status: 409,
        });
      }
    }
    const now = Date.now();
    const received = Object.fromEntries(
      Object.entries(input.shipping).filter(([, value]) => value !== undefined),
    ) as Partial<MoraOrder["shipping"]>;
    const patch: Record<string, unknown> = { updatedAt: now };
    for (const [field, value] of Object.entries(received)) patch[`shipping.${field}`] = value;
    // Sale otra guía original: la clienta vuelve a verla.
    if (received.trackingNumber && received.trackingNumber !== order.shipping.trackingNumber) {
      patch.customerGuideId = FieldValue.delete();
    }
    const shipping = { ...order.shipping, ...received };
    let shipments = order.shipments;
    if (input.kind) {
      const leg = {
        ...(current ?? { status: "pending" as const }),
        kind: input.kind,
      };
      patch[`shipments.${input.kind}.kind`] = input.kind;
      patch[`shipments.${input.kind}.status`] = leg.status;
      for (const field of LEG_GUIDE_FIELDS) {
        const value = received[field];
        if (value === undefined) continue;
        patch[`shipments.${input.kind}.${field}`] = value;
        Object.assign(leg, { [field]: value });
      }
      shipments = { ...(order.shipments ?? {}), [input.kind]: leg };
    }
    const timeline = input.note
      ? [...order.timeline, { status: order.status, at: now, by: input.by, note: input.note }]
      : order.timeline;
    if (input.note) patch.timeline = timeline;
    tx.update(ref, patch);
    return { ...order, shipping, shipments, timeline, updatedAt: now };
  });
}

/**
 * Para una guía recién creada (y quizá ya cobrada): si no se puede adjuntar, deja al menos su
 * número en el historial y repite el error.
 */
export async function attachCreatedGuide(input: GuideInput, orphan: { status: OrderStatus; ref: string }) {
  try {
    return await attachShippingGuide(input);
  } catch (error) {
    await orderRef(adminDb(), input.orderId)
      .update({
        updatedAt: Date.now(),
        timeline: FieldValue.arrayUnion({
          status: orphan.status,
          at: Date.now(),
          by: input.by,
          note: `${orphan.ref} ${UNATTACHED_GUIDE_MARK}: revísala antes de crear otra.`,
        }),
      })
      .catch((failure) => console.error("[guía sin adjuntar]", input.orderId, orphan.ref, failure));
    console.error("[guía sin adjuntar]", input.orderId, orphan.ref, error);
    throw new Error(`${orphan.ref} ${UNATTACHED_GUIDE_MARK}. Revísala antes de crear otra.`);
  }
}

/** Deja anotado que la guía de ese tramo pudo quedar creada sin que lo sepamos. */
export async function markGuideUncertain(
  orderId: string,
  by: string,
  status: OrderStatus,
  { kind, provider }: { kind: ShipmentKind; provider: "dropi" | "heka" },
) {
  const now = Date.now();
  const name = provider === "dropi" ? "Dropi" : "Heka";
  await orderRef(adminDb(), orderId).update({
    updatedAt: now,
    [`meta.guideUncertain.${kind}`]: { provider, at: now },
    timeline: FieldValue.arrayUnion({
      status,
      at: now,
      by,
      note: `Guía ${kind === "sizer" ? "del medidor" : "de los anillos"} sin confirmar en ${name}: revísala antes de crear otra.`,
    }),
  });
}

const GUIDE_LOCK_MS = 10 * 60_000;

/** Reserva corta mientras se crea una guía: ni otra guía ni un cambio de destino a la vez. */
export async function withGuideLock<T>(orderId: string, by: string, run: () => Promise<T>): Promise<T> {
  const db = adminDb();
  const ref = orderRef(db, orderId);
  const lock = { by: `${by}:${Math.random().toString(36).slice(2, 10)}`, until: Date.now() + GUIDE_LOCK_MS };
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new Error("Pedido no encontrado.");
    if ((serializeOrder(snap.id, snap.data()!).guideLock?.until ?? 0) > Date.now()) {
      throw Object.assign(new Error("Ya se está creando la guía de esta venta. Espera un momento."), {
        status: 409,
      });
    }
    tx.update(ref, { guideLock: lock });
  });
  try {
    return await run();
  } finally {
    await db
      .runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        if (serializeOrder(snap.id, snap.data()!).guideLock?.by !== lock.by) return;
        tx.update(ref, { guideLock: FieldValue.delete() });
      })
      .catch((error) => console.error("[reserva de guía]", orderId, error));
  }
}

/**
 * Escritura y resultado al descartar la guía del medidor. Va con `update` (no `set` con merge):
 * `shipments` se reemplaza entero y los campos borrados desaparecen.
 */
export function sizerVoidWrite(order: MoraOrder, voided: ReturnType<typeof voidSizerGuide>) {
  const del = FieldValue.delete();
  const patch: Record<string, unknown> = {
    shipments: voided.shipments ?? del,
    "emails.sizerGuideReadySentAt": del,
    "meta.sizerGuidesVoided": FieldValue.increment(1),
    // Sin guía que conservar, la transportadora vieja no debe seguir a la vista.
    "meta.shipCorrected": del,
    // La guía original cambia: la clienta vuelve a verla.
    customerGuideId: del,
  };
  const shipping = { ...order.shipping };
  for (const field of voided.shippingFields) {
    patch[`shipping.${field}`] = del;
    delete shipping[field];
  }
  const emails = { ...order.emails };
  delete emails.sizerGuideReadySentAt;
  const meta = { ...order.meta, sizerGuidesVoided: (order.meta?.sizerGuidesVoided ?? 0) + 1 };
  delete meta.shipCorrected;
  const next: Partial<MoraOrder> = {
    shipments: voided.shipments,
    shipping,
    emails,
    meta,
    customerGuideId: undefined,
  };
  return { patch, next };
}

type SizeInput = {
  orderNumber: string;
  sizes: { index: number; size: number }[];
  /** Admin que pone la talla en lugar del cliente; queda en el historial. */
  by?: string;
  /** La ruta admin solo lo pasa para el founder: sin stock, la talla queda reservada. */
  allowBackorder?: boolean;
};

/** Valida y arma las líneas con su talla. Puro: no lee ni escribe. */
function planOrderSizes(order: MoraOrder, input: SizeInput, now: number) {
  if (
    order.status === "cancelled" ||
    order.status === "in_transit" ||
    order.status === "delivered"
  ) {
    throw new Error("Ya no se puede cambiar la talla.");
  }
  if (
    order.meta?.splitFrom ||
    order.meta?.splitOut?.some((part) => part.units.some((unit) => input.sizes.some((pick) => pick.index === unit.index)))
  ) {
    throw new Error("Esa pieza va en un paquete aparte: la talla ya no se puede cambiar.");
  }

  // Con la talla puesta desde el admin antes de despachar el medidor, el medidor ya no viaja.
  const skipSizer = Boolean(input.by) && !sizerSent(order) && !sizerHasGuide(order);
  const take = new Map<string, number>();
  const back = new Map<string, number>();
  /** Líneas que estrenan referencia. */
  const changed: number[] = [];
  const items = order.items.map((item, index) => {
    const pick = input.sizes.find((entry) => entry.index === index);
    if (!pick) return item;
    if (isAccessoryLine(item)) return item;
    const product = isModelId(item.modelId) ? products[item.modelId] : undefined;
    if (!product?.sizes.includes(pick.size)) {
      throw new Error("Hay una talla inválida.");
    }
    if ((item.sizing ?? "self") !== "kit" && item.size && item.size !== pick.size) {
      throw new Error("Esa talla ya estaba elegida.");
    }
    const nextSku = inventorySku(item.modelId as "aero" | "titan", item.finishId as FinishId, pick.size);
    let base = item;
    if (item.sku !== nextSku) {
      const qty = Math.max(1, Math.round(item.qty));
      take.set(nextSku, (take.get(nextSku) ?? 0) + qty);
      // Lo reservado nunca salió del inventario: no vuelve.
      if (item.sku && !item.backorder) back.set(item.sku, (back.get(item.sku) ?? 0) + qty);
      base = withoutBackorder(item);
      changed.push(index);
    }
    return {
      ...base,
      size: pick.size,
      sku: nextSku,
      sizedAt: now,
      ...(skipSizer ? { sizing: "self" as const } : {}),
    };
  });

  if (!items.some((item, index) => item.size !== order.items[index].size)) {
    throw new Error("Elige una talla.");
  }
  return { items, take, back, changed, skipSizer };
}

/** El pedido con las tallas puestas: qué se escribe y cómo queda. */
function sizedOrder(
  order: MoraOrder,
  input: SizeInput,
  plan: Pick<ReturnType<typeof planOrderSizes>, "items" | "skipSizer">,
  now: number,
) {
  const { items, skipSizer } = plan;
  // Solo cuando la talla la pone el admin: si el medidor tenía guía y no salió, esa guía se descarta.
  // La talla del cliente en /talla no toca guías.
  const sizedNow = items.some(
    (item, index) => !isAccessoryLine(item) && !order.items[index].size && item.size > 0,
  );
  const voided =
    input.by && voidsSizerGuide(order, items, sizedNow) ? voidSizerGuide(order, items) : null;
  const nextItems = voided?.items ?? items;

  const paid = order.status === "paid" || order.status === "sizer_transit";
  const reserved = items.some((item, index) => item.backorder && item.backorder !== order.items[index].backorder);
  const timeline = input.by
    ? [
        ...order.timeline,
        {
          status: order.status,
          at: now,
          by: input.by,
          note: `Talla ${items
            .filter((item, index) => item.size !== order.items[index].size)
            .map((item) => item.size)
            .join(", ")} puesta desde el admin${reserved ? ", reservada (sin stock)" : ""}${
            skipSizer || voided ? ", sin medidor" : ""
          }${voided ? `. ${voided.note}` : ""}`,
        },
      ]
    : order.timeline;
  // Con la talla, los anillos se alistan desde cero: las etiquetas del tramo anterior ya no aplican.
  const resetTags = paid ? { alistar: FieldValue.delete(), enCurso: FieldValue.delete() } : {};
  const voidWrite = voided ? sizerVoidWrite(order, voided) : null;
  const backorder = hasBackorder(nextItems);
  const patch: Record<string, unknown> = {
    items: nextItems,
    timeline,
    updatedAt: now,
    ...resetTags,
    ...voidWrite?.patch,
    ...(backorder
      ? { "meta.backorder": true }
      : order.meta?.backorder
        ? { "meta.backorder": FieldValue.delete() }
        : {}),
  };

  const next: MoraOrder = { ...order, ...voidWrite?.next, items: nextItems, timeline, updatedAt: now };
  if (backorder || order.meta?.backorder) {
    next.meta = { ...next.meta };
    if (backorder) next.meta.backorder = true;
    else delete next.meta.backorder;
  }
  if (paid) {
    delete next.alistar;
    delete next.enCurso;
  }
  return { patch, next };
}

export async function confirmOrderSizes(input: SizeInput): Promise<MoraOrder> {
  const found = await getOrderByNumber(input.orderNumber);
  if (!found) throw new Error("No encontramos ese pedido.");
  const now = Date.now();
  const db = adminDb();
  const ref = orderRef(db, found.id);

  // Sin pagar: el inventario solo está apartado.
  if (found.status === "awaiting_payment") {
    const plan = planOrderSizes(found, input, now);
    const { patch, next } = sizedOrder(found, input, plan, now);
    if (holdsStock(found)) {
      if (plan.take.size) await assertAndReserve(db, plan.take);
      if (plan.back.size) await releaseReservation(db, plan.back);
    }
    await ref.update(patch);
    return next;
  }

  // Pagado: pedido e inventario se leen y se escriben en la misma transacción.
  await seedInventoryIfNeeded(db);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new Error("No encontramos ese pedido.");
    const order = serializeOrder(snap.id, snap.data()!);
    const plan = planOrderSizes(order, input, now);
    const paid = order.status === "paid" || order.status === "sizer_transit";

    const net = new Map<string, number>();
    for (const [sku, qty] of plan.take) net.set(sku, (net.get(sku) ?? 0) + qty);
    for (const [sku, qty] of plan.back) net.set(sku, (net.get(sku) ?? 0) - qty);
    let items = plan.items;
    let moves = new Map<string, number>();
    if (paid) {
      const skus = [...net.keys()];
      const stock = await Promise.all(skus.map((sku) => tx.get(inventoryRef(db, sku))));
      const free = new Map(
        stock.map((doc, index) => {
          const data = doc.data() as InventoryDoc | undefined;
          return [skus[index], availableUnits(data?.units ?? 0, data?.reserved ?? 0)] as const;
        }),
      );
      const candidates = plan.changed.filter((index) => !items[index].bonus);
      const allocation = allocateStock(items, candidates, net, free);
      if (allocation.short) {
        const reservable = Boolean(input.by) && !order.meta?.oversold && allocation.resolvable;
        if (!reservable || !input.allowBackorder) {
          throw Object.assign(new Error(`Sin stock suficiente para ${inventoryLabel(allocation.short)}.`), {
            status: 409,
            ...(reservable ? { code: NO_STOCK_CODE } : {}),
          });
        }
        items = items.map((item, index) =>
          allocation.reserved.includes(index) ? { ...item, backorder: { at: now, by: input.by! } } : item,
        );
      }
      moves = allocation.net;
    }

    const { patch, next } = sizedOrder(order, input, { items, skipSizer: plan.skipSizer }, now);
    for (const [sku, qty] of moves) {
      if (!qty) continue;
      tx.set(inventoryRef(db, sku), { sku, units: FieldValue.increment(-qty), updatedAt: now }, { merge: true });
    }
    tx.update(ref, patch);
    return next;
  });
}

export function publicOrderView(order: MoraOrder) {
  const expired = Boolean(order.expiresAt && order.expiresAt <= Date.now());
  const failed =
    order.payment.status === "declined" ||
    order.payment.status === "voided" ||
    order.payment.status === "error";
  // Venta manual con enlace: el cliente aún no ha intentado pagar.
  const payLink = Boolean(order.meta?.payLink) && isLinkMethod(order.payment.method);
  const canRetry = order.status === "awaiting_payment" && !expired && (failed || payLink);
  const giftRings = giftReceiptRings(order);
  const extra = customerExtraGuide(order);
  return {
    orderNumber: order.orderNumber,
    status: order.status,
    paymentStatus: order.payment.status,
    canRetry,
    /** Primer pago de un enlace (no un reintento): cambia el texto del botón. */
    firstPay: canRetry && payLink && !failed,
    payMethod: order.payment.method,
    expiresAt: order.expiresAt ?? null,
    needsSize: orderNeedsSize(order.items),
    hasSizer: orderHasSizer(order.items),
    // Con un medidor reenviado a la vista, el número viejo del medidor no se muestra.
    sizerTrackingNumber: extra?.kind === "sizer" ? null : (order.shipments?.sizer?.trackingNumber ?? null),
    sizerStatus: order.shipments?.sizer?.status ?? null,
    items: order.items.map((item) => ({
      kind: item.kind,
      modelId: item.modelId,
      finishId: item.finishId,
      name: item.name,
      finishTitle: item.finishTitle,
      size: item.size,
      sizing: item.sizing ?? "self",
      qty: item.qty,
      unitPrice: item.unitPrice,
      sizes: isModelId(item.modelId) ? products[item.modelId].sizes : [],
    })),
    ciudad: order.shipping.ciudad,
    departamento: formatoDepartamentoEtiqueta(order.shipping.departamento),
    // Con guía extra a la vista, la original no sale.
    carrierLabel: extra ? undefined : order.shipping.carrierLabel,
    trackingNumber: extra ? null : (order.shipping.trackingNumber ?? null),
    deliveryEstimate: extra ? null : (order.shipping.deliveryEstimate ?? null),
    /** Lista blanca: ni dirección, ni nombre, ni teléfono, ni ids de la transportadora. */
    customerGuide: extra
      ? {
          number: extra.number!,
          carrierLabel: extra.carrierLabel,
          ciudad: extra.destination.ciudad,
          departamento: formatoDepartamentoEtiqueta(extra.destination.departamento),
          url: carrierTracking(extra.number!, extra.carrier, extra.carrierLabel)?.url ?? null,
        }
      : null,
    totals: { total: order.totals.total, shipping: order.totals.shipping },
    // Solo estado y fecha: `by` (uid del equipo) y `note` (interna) no salen de aquí.
    timeline: order.timeline.filter((event) => !event.extraGuide).map(({ status, at }) => ({ status, at })),
    createdAt: order.createdAt,
    paidAt: order.paidAt ?? null,
    dispatchedAt: order.dispatchedAt ?? null,
    deliveredAt: order.deliveredAt ?? null,
    purchaseEventId: order.meta?.purchaseEventId ?? null,
    gift: order.meta?.gift === true,
    courtesy: courtesyKind(order),
    /** Paquete aparte: de qué pedido salió, y cuáles salieron de este. Solo números de pedido. */
    splitFrom: order.meta?.splitFrom?.orderNumber ?? null,
    splitPackages: order.meta?.splitOut?.map((part) => part.childNumber) ?? [],
    giftAvailable: giftRings.length > 0,
    giftRings,
  };
}

export type { OrderChannel };
