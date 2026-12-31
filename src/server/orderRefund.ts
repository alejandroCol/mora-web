import { FieldValue } from "firebase-admin/firestore";
import { ridesWithParent } from "@/commerce/addonSale";
import { hasBackorder, stockedItems, withoutBackorder } from "@/commerce/backorder";
import { todayISO } from "@/commerce/finance";
import { isCourtesyOrder } from "@/commerce/courtesy";
import { extraGuideRef, guidesToVoid, packageShipped, voidableExtraGuides } from "@/commerce/extraGuide";
import { PAYMENT_METHOD_LABEL } from "@/commerce/labels";
import { cancelNeedsRefund } from "@/commerce/orderMachine";
import { COLLECTIONS } from "@/commerce/paths";
import { paymentFeeOf } from "@/commerce/rings";
import type { MoraOrder, OrderRefund, PaymentMethod, RefundPreview } from "@/commerce/types";
import { formatMoney } from "@/lib/catalog";
import { adminDb } from "@/lib/firebaseAdmin";
import {
  invoiceInFlight,
  invoiceLabel,
  invoiceNeedsCreditNote,
  invoiceUnknown,
  tryEmitCreditNote,
} from "@/invoices";
import { sendCancelledCustomerEmail } from "./email";
import { createExpense } from "./finance";
import { demandFromItems, inventoryRef } from "./inventory";
import { getOrder, serializeOrder } from "./orders";
import { loadRingsConfig } from "./rings";
import { revertDailyStats } from "./stats";

type Actor = { uid: string; name?: string };

const FEE_VENDOR: Partial<Record<PaymentMethod, string>> = {
  bold: "Bold",
  wompi: "Bold",
  addi: "Addi",
  sistecredito: "Sistecrédito",
  datafono: "Datáfono",
};

function fail(message: string, status = 409) {
  return Object.assign(new Error(message), { status });
}

function orderRef(id: string) {
  return adminDb().collection(COLLECTIONS.orders).doc(id);
}

const SPLIT_CHILD_REFUND = (parentNumber: string) =>
  `Es un paquete aparte: cancela desde la venta ${parentNumber}.`;

export async function refundPreview(orderId: string): Promise<RefundPreview> {
  const order = await getOrder(orderId);
  if (!order) throw fail("Pedido no encontrado.", 404);
  if (order.meta?.splitFrom) throw fail(SPLIT_CHILD_REFUND(order.meta.splitFrom.orderNumber));
  if (!cancelNeedsRefund(order)) throw fail("Este pedido no está pagado.");
  const siblings = (await Promise.all((order.meta?.splitOut ?? []).map((part) => getOrder(part.childId)))).flatMap(
    (child) => (child && child.status !== "cancelled" ? [child] : []),
  );
  const config = await loadRingsConfig();
  const courtesy = isCourtesyOrder(order);
  const feeRate = courtesy ? 0 : (config.paymentFees[order.payment.method] ?? 0);
  return {
    amountCop: courtesy ? 0 : order.totals.total,
    method: order.payment.method,
    feeRate,
    feeCop: courtesy ? 0 : paymentFeeOf(config, order.payment.method, order.totals.total),
    invoice: invoiceNeedsCreditNote(order)
      ? "credit_note"
      : invoiceInFlight(order)
        ? "in_flight"
        : invoiceUnknown(order)
          ? "unknown"
          : "none",
    ...(order.invoice?.documentNumber ? { invoiceLabel: invoiceLabel(order.invoice) } : {}),
    oversold: order.meta?.oversold === true,
    reservedUnits: order.items.reduce((sum, item) => sum + (item.backorder ? item.qty : 0), 0),
    restockUnits: stockedItems(order.items).reduce((sum, item) => sum + (item.sku ? item.qty : 0), 0),
    releasedAddons: (await Promise.all((order.meta?.addonOrderIds ?? []).map((id) => getOrder(id)))).flatMap(
      (child) =>
        child && child.status !== "cancelled" && child.status !== "delivered" && ridesWithParent(child)
          ? [child.orderNumber]
          : [],
    ),
    splitCancelled: siblings.filter((child) => !packageShipped(child)).map((child) => child.orderNumber),
    splitShipped: siblings.filter(packageShipped).map((child) => child.orderNumber),
    splitGuides: siblings.flatMap((child) => guidesToVoid(child).map((number) => `${child.orderNumber} · ${number}`)),
    extraGuides: voidableExtraGuides(order).map(extraGuideRef),
    splitExtraGuides: siblings.some((child) => voidableExtraGuides(child).length > 0),
  };
}

/**
 * Cancela un pedido ya pagado y devuelve la plata. En una sola transacción: estado,
 * historial y la pieza de vuelta al inventario. Después: la venta sale de las
 * estadísticas, la comisión y el envío quedan como gasto «Devoluciones», la factura
 * se anula con nota crédito, nota en el chat y correo al cliente.
 */
export async function cancelPaidOrder(input: {
  orderId: string;
  actor: Actor;
  reason?: string;
  restock: boolean;
  feeCop: number;
  shippingCop: number;
  notify: boolean;
}): Promise<MoraOrder> {
  const db = adminDb();
  const ref = orderRef(input.orderId);
  const reason = input.reason?.trim().slice(0, 300) || undefined;
  const feeCop = Math.max(0, Math.round(input.feeCop || 0));
  const shippingCop = Math.max(0, Math.round(input.shippingCop || 0));

  const order = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail("Pedido no encontrado.", 404);
    const current = serializeOrder(snap.id, snap.data()!);
    if (current.status === "cancelled") throw fail("Ese pedido ya estaba cancelado.");
    if (current.meta?.splitFrom) throw fail(SPLIT_CHILD_REFUND(current.meta.splitFrom.orderNumber));
    if (!cancelNeedsRefund(current)) throw fail("Este pedido no está pagado.");
    if (invoiceInFlight(current)) {
      throw fail("La factura se está emitiendo. Espera dos minutos y vuelve a intentarlo.");
    }
    // Garantía de fábrica: al cancelar el hijo, la venta original queda libre para abrir otra.
    const warrantyParentId = current.meta?.warranty?.parentOrderId;
    const warrantyParentRef = warrantyParentId ? orderRef(warrantyParentId) : null;
    const warrantyParentSnap = warrantyParentRef ? await tx.get(warrantyParentRef) : null;
    // Ventas hijas que iban en este paquete: quedan independientes.
    const addonSnaps = await Promise.all((current.meta?.addonOrderIds ?? []).map((id) => tx.get(orderRef(id))));
    const riding = addonSnaps.flatMap((doc) => {
      if (!doc.exists) return [];
      const child = serializeOrder(doc.id, doc.data()!);
      return child.status !== "cancelled" && child.status !== "delivered" && ridesWithParent(child)
        ? [child]
        : [];
    });
    // Paquetes aparte: los que no han salido se cancelan con este.
    const siblingSnaps = await Promise.all(
      (current.meta?.splitOut ?? []).map((part) => tx.get(orderRef(part.childId))),
    );
    const siblings = siblingSnaps.flatMap((doc) => (doc.exists ? [serializeOrder(doc.id, doc.data()!)] : []));
    const now = Date.now();
    if ([current, ...siblings].some((row) => (row.guideLock?.until ?? 0) > now)) {
      throw fail("Se está creando la guía de esta venta. Espera un momento y vuelve a intentar.");
    }
    const alive = siblings.filter((child) => child.status !== "cancelled");
    // Lo reservado nunca salió del inventario: no vuelve, y la reserva desaparece con la venta.
    const demand = demandFromItems(stockedItems(current.items));
    const reserved = hasBackorder(current.items);
    const restocked = input.restock && (demand.size > 0 || !reserved);
    const items = current.items.map(withoutBackorder);
    const courtesy = isCourtesyOrder(current);
    const refund: OrderRefund = {
      at: now,
      by: input.actor.uid,
      ...(input.actor.name ? { byName: input.actor.name } : {}),
      fromStatus: current.status,
      ...(reason ? { reason } : {}),
      amountCop: courtesy ? 0 : current.totals.total,
      feeCop: courtesy ? 0 : feeCop,
      shippingCop,
      restocked,
      ...(reserved && !demand.size ? { reservedOnly: true } : {}),
      expenseIds: [],
    };
    const note = [
      current.status === "delivered" ? "Devolución" : "Cancelado con devolución",
      refund.amountCop ? `se devuelven ${formatMoney(refund.amountCop)}` : "",
      reserved && !demand.size
        ? "talla reservada: no había salido del inventario"
        : input.restock
          ? `la pieza vuelve al inventario${reserved ? " (la reservada no había salido)" : ""}`
          : "la pieza no vuelve al inventario",
      reason ?? "",
      voidableExtraGuides(current).length
        ? `anula la guía extra ${voidableExtraGuides(current).map(extraGuideRef).join(", ")}`
        : "",
      riding.length
        ? `${riding.map((child) => child.orderNumber).join(", ")} queda independiente: ${
            current.status === "in_transit" ? "ya va en esa caja, no la reenvíes" : "revisa su envío"
          }`
        : "",
      ...alive.map((child) => {
        const guides = guidesToVoid(child).join(", ");
        return packageShipped(child)
          ? `paquete aparte ${child.orderNumber} ya salió: no se cancela`
          : `paquete aparte ${child.orderNumber} cancelado${guides ? `, anula la guía ${guides}` : ""}`;
      }),
    ]
      .filter(Boolean)
      .join(" · ");
    const timeline = [
      ...current.timeline,
      { status: "cancelled" as const, at: now, by: input.actor.uid, note },
    ];
    tx.set(
      ref,
      {
        status: "cancelled",
        cancelledAt: now,
        updatedAt: now,
        refund,
        timeline,
        ...(reserved ? { items, meta: { backorder: FieldValue.delete() } } : {}),
      },
      { merge: true },
    );
    // El paquete que ya salió no se cancela, pero la reserva del original deja de existir.
    for (const child of siblings) {
      if (!hasBackorder(child.items)) continue;
      tx.update(orderRef(child.id), { items: child.items.map(withoutBackorder), updatedAt: now });
    }
    if (warrantyParentRef && warrantyParentSnap?.exists) {
      const parent = serializeOrder(warrantyParentSnap.id, warrantyParentSnap.data()!);
      if (parent.meta?.warrantyOrderId === current.id) {
        tx.update(warrantyParentRef, {
          "meta.warrantyOrderId": FieldValue.delete(),
          "meta.warrantyDamagedAt": FieldValue.delete(),
          updatedAt: now,
          timeline: [
            ...parent.timeline,
            { status: parent.status, at: now, by: input.actor.uid, note: `Garantía ${current.orderNumber} cancelada` },
          ],
        });
      }
    }
    for (const child of riding) {
      tx.update(orderRef(child.id), {
        "meta.addonOf.withShipment": false,
        "meta.addonOf.released": true,
        updatedAt: now,
        timeline: [
          ...child.timeline,
          {
            status: child.status,
            at: now,
            by: input.actor.uid,
            note: `${current.orderNumber} se canceló: esta venta queda independiente, ${
              child.status === "in_transit" ? "ya va en esa caja: no la reenvíes" : "revisa su envío"
            }`,
          },
        ],
      });
    }
    for (const child of alive) {
      if (packageShipped(child)) continue;
      const guides = guidesToVoid(child).join(", ");
      // Sin reembolso ni inventario propios: van en la venta original.
      tx.update(orderRef(child.id), {
        status: "cancelled",
        cancelledAt: now,
        updatedAt: now,
        timeline: [
          ...child.timeline,
          {
            status: "cancelled",
            at: now,
            by: input.actor.uid,
            note: `${current.orderNumber} se canceló${guides ? `: anula la guía ${guides}` : ""}`,
          },
        ],
      });
    }
    if (input.restock) {
      for (const [sku, qty] of demand) {
        if (qty <= 0) continue;
        tx.set(
          inventoryRef(db, sku),
          { units: FieldValue.increment(qty), updatedAt: now },
          { merge: true },
        );
      }
    }
    const meta = { ...current.meta };
    delete meta.backorder;
    return {
      ...current,
      ...(reserved ? { items, meta } : {}),
      status: "cancelled",
      cancelledAt: now,
      updatedAt: now,
      refund,
      timeline,
    } as MoraOrder;
  });

  const refund = order.refund!;
  if (!isCourtesyOrder(order)) {
    await revertDailyStats(order).catch((error) => console.error("[stats devolución]", error));
  }

  const method = PAYMENT_METHOD_LABEL[order.payment.method].toLowerCase();
  const costs = [
    { amountCop: refund.feeCop, title: `Comisión de ${method} · devolución ${order.orderNumber}`, vendor: FEE_VENDOR[order.payment.method] ?? "" },
    { amountCop: refund.shippingCop, title: `Envío · devolución ${order.orderNumber}`, vendor: order.shipping.carrierLabel ?? "" },
  ].filter((row) => row.amountCop > 0);
  const expenseIds: string[] = [];
  for (const cost of costs) {
    try {
      const expense = await createExpense(
        {
          date: todayISO(),
          category: "refunds",
          title: cost.title,
          vendor: cost.vendor,
          amountCop: cost.amountCop,
          notes: reason ?? "",
          relatedOrderId: order.id,
        },
        input.actor.uid,
      );
      expenseIds.push(expense.id);
    } catch (error) {
      console.error("[devolución gasto]", error);
    }
  }
  if (expenseIds.length) {
    await ref.update({ "refund.expenseIds": expenseIds }).catch(() => undefined);
  }

  await tryEmitCreditNote(db, order);

  if (order.conversationId) {
    const { addCrmNote } = await import("./crm");
    await addCrmNote({
      phone: order.conversationId,
      text: refund.amountCop
        ? `Pedido ${order.orderNumber} cancelado. Se le devuelven ${formatMoney(refund.amountCop)}.`
        : `Pedido ${order.orderNumber} cancelado.`,
      by: input.actor.uid,
      byName: "Ventas",
      kind: "system",
    }).catch(() => undefined);
  }

  const fresh = (await getOrder(order.id)) ?? order;
  if (input.notify && fresh.customer.email?.trim() && !fresh.emails?.cancelledSentAt) {
    const sent = await sendCancelledCustomerEmail(fresh).catch((error) => {
      console.error("[email devolución]", error);
      return null;
    });
    if (sent?.ok) {
      const emails = { ...(fresh.emails ?? {}), cancelledSentAt: Date.now() };
      await ref.set({ emails }, { merge: true }).catch(() => undefined);
      fresh.emails = emails;
    }
  }
  return fresh;
}

/** Reintento de la nota crédito si MATIAS o la DIAN la rechazaron. */
export async function retryCreditNote(orderId: string): Promise<MoraOrder> {
  const order = await getOrder(orderId);
  if (!order) throw fail("Pedido no encontrado.", 404);
  if (order.status !== "cancelled" || !order.refund) throw fail("Ese pedido no tiene devolución.");
  if (!invoiceNeedsCreditNote(order)) throw fail("Ese pedido no tiene factura aceptada.");
  await tryEmitCreditNote(adminDb(), order);
  return (await getOrder(orderId)) ?? order;
}

/** El equipo ya le devolvió la plata al cliente (Bold, Addi o transferencia). */
export async function markRefundSettled(orderId: string, actor: Actor): Promise<MoraOrder> {
  const db = adminDb();
  const ref = orderRef(orderId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail("Pedido no encontrado.", 404);
    const order = serializeOrder(snap.id, snap.data()!);
    if (!order.refund) throw fail("Ese pedido no tiene devolución.");
    if (order.refund.settledAt) return;
    const now = Date.now();
    tx.set(
      ref,
      {
        refund: { settledAt: now, settledBy: actor.uid },
        updatedAt: now,
        timeline: [
          ...order.timeline,
          {
            status: "cancelled" as const,
            at: now,
            by: actor.uid,
            note: `Plata devuelta al cliente · ${formatMoney(order.refund.amountCop)}`,
          },
        ],
      },
      { merge: true },
    );
  });
  return (await getOrder(orderId))!;
}
