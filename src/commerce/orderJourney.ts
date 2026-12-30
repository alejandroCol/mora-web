import { formatMoney } from "@/lib/catalog";
import { ridesWithParent } from "./addonSale";
import { courtesyKind } from "./courtesy";
import type { MoraOrder, PaymentMethod, ShipmentLeg } from "./types";
import { orderHasSizer, orderNeedsSize } from "./sizing";
import {
  isLocalDelivery,
  isLocalLeg,
  localCityName,
  legFromShipping,
  ringsGuideId,
  correctedMeterTraveling,
  meterGuideHeld,
  sizerHasGuide,
  sizerPending,
  sizerSent,
} from "./shipments";

/** Dónde se hace la devolución: Mora no la ejecuta, solo la registra. */
const REFUND_HOW: Partial<Record<PaymentMethod, string>> = {
  bold: "Hazla en el panel de Bold, sobre la misma transacción, y márcala abajo.",
  wompi: "Hazla en el panel de Bold, sobre la misma transacción, y márcala abajo.",
  addi: "Pide la anulación en el portal de aliados de Addi y márcala abajo.",
  sistecredito: "Pide la anulación del crédito a Sistecrédito (portal de aliados) y márcala abajo.",
  datafono: "Anúlala en el datáfono o en su portal y márcala abajo.",
  transferencia: "Transfiérele la plata a su cuenta y márcala abajo.",
  efectivo: "Entrégale la plata y márcala abajo.",
};

/**
 * Ruta del pedido para el vendedor: dónde va y qué sigue.
 *
 * Con medidor:  Pago → Medidor enviado → Talla elegida → Anillos enviados → Entregado
 * Sin medidor:  Pago → Anillos enviados → Entregado
 */

export type JourneyState = "done" | "current" | "todo";

export type JourneyStep = {
  id: "paid" | "damaged" | "sizer" | "size" | "rings" | "delivered";
  title: string;
  state: JourneyState;
  /** Fecha del hito cuando ya pasó. */
  at?: number;
  /** Detalle corto: transportadora, guía, estado en Heka… */
  detail?: string;
};

export type JourneyActionKind =
  | "confirm_paid"
  | "heka_create"
  | "en_camino"
  | "sizer_delivered"
  | "deliver"
  | "none";

export type JourneyNext = {
  /** Qué está pasando ahora, en una línea. */
  title: string;
  /** Qué tiene que hacer el vendedor (o por qué no tiene que hacer nada). */
  body: string;
  action: JourneyActionKind;
  actionLabel?: string;
  /** Permite escribir la guía a mano antes de marcar en camino. */
  manualGuide?: boolean;
  /** El vendedor está esperando a otra persona (cliente, transportadora). */
  waiting?: boolean;
  tone: "neutral" | "waiting" | "done" | "cancelled";
};

export type OrderJourney = {
  steps: JourneyStep[];
  next: JourneyNext;
  hasSizer: boolean;
};

function legDetail(leg: ShipmentLeg | undefined) {
  if (!leg) return "";
  const parts: string[] = [];
  if (leg.carrierLabel) parts.push(leg.carrierLabel);
  if (leg.trackingNumber) parts.push(`guía ${leg.trackingNumber}`);
  if (leg.hekaStatusLabel) parts.push(leg.hekaStatusLabel);
  return parts.join(" · ");
}

function timelineAt(order: MoraOrder, status: MoraOrder["status"]) {
  const event = [...order.timeline].reverse().find((item) => item.status === status && !item.extraGuide);
  return event?.at;
}

export function orderJourney(order: MoraOrder): OrderJourney {
  const hasSizer = orderHasSizer(order.items);
  const needsSize = orderNeedsSize(order.items);
  const local = isLocalDelivery(order);
  const cancelled = order.status === "cancelled";
  const delivered = order.status === "delivered";
  const paid = order.status !== "awaiting_payment" && !cancelled;

  const sizerLeg = order.shipments?.sizer;
  const sizerGuide = sizerHasGuide(order);
  const sizerOut = sizerSent(order);
  // El medidor aún toca despachar: falta la talla, o la talla ya está pero el envío se corrigió a medidor por enviar.
  const sizerToSend = sizerPending(order);
  const meterTraveling = correctedMeterTraveling(order);
  const sizedAt = order.items.reduce((max, item) => Math.max(max, item.sizedAt ?? 0), 0) || undefined;
  const sizeDone = hasSizer && !needsSize;

  // Talla conocida antes de despachar el medidor: el medidor ya no hace falta.
  const sizerSkipped = hasSizer && !sizerOut && sizeDone && !sizerToSend;

  const ringsLeg = legFromShipping(order, "rings", order.shipments?.rings?.status ?? "pending");
  const ringsGuide = Boolean(ringsGuideId(order));
  const ringsOut = order.status === "in_transit" || delivered;

  const steps: JourneyStep[] = [];

  steps.push({
    id: "paid",
    title: cancelled
      ? "Pago"
      : !paid
        ? "Esperando el pago"
        : courtesyKind(order) || order.meta?.splitFrom
          ? "Pedido confirmado"
          : "Pago recibido",
    state: paid ? "done" : "current",
    at: paid ? order.paidAt ?? timelineAt(order, "paid") : undefined,
  });

  // Garantía: paso informativo, no bloquea el envío del anillo nuevo.
  if (order.meta?.warranty) {
    const damagedAt = order.meta.warranty.damagedReceivedAt;
    steps.push({
      id: "damaged",
      title: "Anillo dañado",
      state: damagedAt ? "done" : "todo",
      at: damagedAt,
      detail: damagedAt ? "Recibido" : "Pendiente de recibir",
    });
  }

  if (hasSizer) {
    steps.push({
      id: "sizer",
      title: meterTraveling
        ? "Medidor en camino"
        : sizerOut
          ? "Medidor enviado"
          : sizerSkipped
            ? "Medidor no hizo falta"
            : "Enviar el medidor",
      state: meterTraveling ? "current" : sizerOut || sizerSkipped ? "done" : paid ? "current" : "todo",
      at: sizerOut ? sizerLeg?.dispatchedAt ?? timelineAt(order, "sizer_transit") : undefined,
      detail: sizerSkipped
        ? "La talla llegó antes de despacharlo"
        : legDetail(sizerLeg) || (sizerGuide ? "Guía creada, falta entregarla" : undefined),
    });
    steps.push({
      id: "size",
      title: sizeDone ? (sizerToSend ? "Talla (se conserva)" : "Talla elegida") : "Cliente elige la talla",
      state: sizeDone ? "done" : sizerOut ? "current" : "todo",
      at: sizeDone ? sizedAt : undefined,
      detail: sizeDone
        ? order.items
            .filter((item) => (item.sizing ?? "self") === "kit" && item.size)
            .map((item) => `Talla ${item.size}`)
            .join(" · ")
        : undefined,
    });
  }

  // Con medidor, los anillos «tocan» en cuanto hay talla.
  const ringsCurrent = paid && !ringsOut && !sizerToSend && !meterTraveling && (!hasSizer || sizeDone);
  steps.push({
    id: "rings",
    title: ringsOut ? (hasSizer ? "Anillos enviados" : "Pedido enviado") : hasSizer ? "Enviar los anillos" : "Enviar el pedido",
    state: ringsOut ? "done" : ringsCurrent ? "current" : "todo",
    at: ringsOut ? ringsLeg.dispatchedAt ?? order.dispatchedAt ?? timelineAt(order, "in_transit") : undefined,
    detail: legDetail(ringsLeg) || (ringsGuide ? "Guía creada, falta entregarla" : undefined),
  });

  steps.push({
    id: "delivered",
    title: delivered ? "Entregado" : "Entrega",
    state: delivered ? "done" : ringsOut ? "current" : "todo",
    at: delivered ? order.deliveredAt ?? timelineAt(order, "delivered") : undefined,
  });

  // Cancelado: nada está «en curso»; queda lo que alcanzó a pasar.
  if (cancelled) {
    for (const step of steps) if (step.state === "current") step.state = "todo";
  }

  // Qué sigue.
  let next: JourneyNext;
  const refund = order.refund;
  if (cancelled && refund && refund.amountCop > 0 && !refund.settledAt) {
    next = {
      title: `Devolver ${formatMoney(refund.amountCop)}`,
      body: REFUND_HOW[order.payment.method] ?? "Devuélvele la plata y márcalo abajo.",
      action: "none",
      tone: "waiting",
    };
  } else if (cancelled) {
    next = {
      title: refund ? (refund.fromStatus === "delivered" ? "Devolución cerrada" : "Pedido cancelado") : "Pedido cancelado",
      body: refund?.settledAt ? "La plata ya volvió al cliente. No hay nada por hacer." : "No hay nada por hacer.",
      action: "none",
      tone: "cancelled",
    };
  } else if (delivered) {
    next = {
      title: "Pedido entregado",
      body: "Listo. El cliente ya tiene su Mora.",
      action: "none",
      tone: "done",
    };
  } else if (!paid) {
    next = {
      title: "Esperando el pago",
      body: "Cuando confirmes que el dinero entró, márcalo aquí y el pedido pasa a despacho.",
      action: "confirm_paid",
      actionLabel: "Confirmar pago recibido",
      waiting: true,
      tone: "waiting",
    };
  } else if (ridesWithParent(order)) {
    const parent = order.meta?.addonOf?.orderNumber ?? "la venta original";
    next = {
      title: `Va con ${parent}`,
      body:
        order.status === "in_transit"
          ? "Ya va en camino en esa caja. Pasa a entregado junto con esa venta."
          : "Empácalo en esa caja. No necesita guía propia: pasa a en camino y a entregado junto con esa venta.",
      action: "none",
      tone: "neutral",
    };
  } else if (sizerToSend) {
    next = sizerGuide
      ? {
          title: isLocalLeg(sizerLeg) ? "Entregar el medidor al domiciliario" : "Entregar el medidor a la transportadora",
          body: isLocalLeg(sizerLeg)
            ? "El rótulo ya está listo. Imprímelo, pégalo en la caja y marca el medidor en camino cuando salga."
            : "La guía ya está creada. Imprímela, entrega el paquete y marca el medidor en camino.",
          action: "en_camino",
          actionLabel: "Medidor en camino",
          manualGuide: true,
          tone: "neutral",
        }
      : {
          title: "Enviar el medidor",
          body: local
            ? `Primero va el medidor de talla. Es en ${localCityName(order)}: crea el rótulo de Mora y sale con un domiciliario.`
            : "Primero va el medidor de talla. Crea la guía con Heka o escribe la guía si ya la tienes.",
          action: "heka_create",
          actionLabel: local ? "Crear rótulo del medidor" : "Crear guía del medidor",
          manualGuide: true,
          tone: "neutral",
        };
  } else if (meterTraveling) {
    next = {
      title: "El medidor va en camino",
      body: "Cuando llegue, márcalo entregado. La talla ya está: después sigue el envío del anillo.",
      action: "sizer_delivered",
      actionLabel: "Medidor entregado",
      tone: "waiting",
      waiting: true,
    };
  } else if (hasSizer && needsSize) {
    next = {
      title: "El cliente está eligiendo la talla",
      body: "Cuando reciba el medidor, elige la talla desde su enlace. Si te la dice por chat, ponla tú aquí. Con la talla, aparece el envío de los anillos.",
      action: "none",
      waiting: true,
      tone: "waiting",
    };
  } else if (meterGuideHeld(order)) {
    next = {
      title: "La guía sigue en el medidor",
      body: "La talla ya está. En Editar venta toca «Va el anillo, no el medidor» para usar esa misma guía y después marcar en camino.",
      action: "none",
      tone: "neutral",
    };
  } else if (!ringsOut) {
    const what = hasSizer ? "los anillos" : "el pedido";
    const ringsLocal = isLocalLeg(order.shipments?.rings);
    next = ringsGuide
      ? {
          title: ringsLocal ? `Entregar ${what} al domiciliario` : `Entregar ${what} a la transportadora`,
          body: ringsLocal
            ? "El rótulo ya está listo. Imprímelo y pégalo en la caja. Márcalo en camino cuando salga con el domiciliario, o entregado si ya llegó."
            : "La guía ya está creada. Imprímela, entrega el paquete y márcalo en camino.",
          action: "en_camino",
          actionLabel: hasSizer ? "Anillos en camino" : "En camino",
          manualGuide: true,
          tone: "neutral",
        }
      : {
          title: hasSizer ? "Enviar los anillos" : "Enviar el pedido",
          body: local
            ? `${hasSizer ? "La talla ya está confirmada. " : ""}Es en ${localCityName(order)}: crea el rótulo de Mora y sale con un domiciliario, sin transportadora.`
            : hasSizer
              ? "La talla ya está confirmada. Crea la guía o escribe la guía si ya la tienes."
              : "Crea la guía o escribe la guía si ya la tienes.",
          action: "heka_create",
          actionLabel: local
            ? hasSizer
              ? "Crear rótulo de los anillos"
              : "Crear rótulo"
            : hasSizer
              ? "Crear guía de los anillos"
              : "Crear guía",
          manualGuide: true,
          tone: "neutral",
        };
  } else {
    next = {
      title: hasSizer ? "Anillos en camino" : "Pedido en camino",
      body: isLocalLeg(order.shipments?.rings)
        ? "Cuando el domiciliario lo entregue, márcalo entregado."
        : "Cuando la transportadora confirme la entrega, márcalo entregado.",
      action: "deliver",
      actionLabel: "Marcar entregado",
      waiting: true,
      tone: "waiting",
    };
  }

  return { steps, next, hasSizer };
}
