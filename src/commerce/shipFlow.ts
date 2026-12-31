import { withoutBackorder } from "./backorder";
import { isAccessoryLine } from "./lines";
import { ORDER_STATUS_LABEL } from "./labels";
import {
  bonusKey,
  RINGS_FLOW_TARGETS,
  SIZER_FLOW_TARGETS,
  type ShipFlowRequest,
  type ShipFlowTarget,
} from "./orderEdit";
import { legFromShipping } from "./shipments";
import { orderHasSizer } from "./sizing";
import { cartLineKey, stockSku } from "./sku";
import type { MoraOrder, OrderItem, OrderStatus, ShipmentLeg, ShippingSnapshot } from "./types";
import { products, type FinishId, type ModelId } from "@/lib/catalog";

/**
 * Corregir cómo salió el envío de una venta pagada. Es una acción aparte de poner la talla:
 *
 * - `to: "sizer"`: la venta tenía talla y en realidad salió con medidor. La talla y el inventario
 *   no cambian; lo siguiente es enviar el anillo.
 * - `to: "rings"`: la venta iba con medidor y ese paquete en realidad lleva el anillo.
 *
 * Puro: no lee Firestore ni manda correos. El que lo llama escribe el resultado.
 */

/** Campos de `order.shipping` que viajan con la guía de un tramo. Solo se escriben los definidos: lo que el tramo no trae se conserva. */
export type ShipFlowShippingPatch = Partial<
  Pick<
    ShippingSnapshot,
    | "trackingNumber"
    | "hekaGuideId"
    | "hekaStatus"
    | "hekaStatusLabel"
    | "guideProvider"
    | "dropiOrderId"
    | "carrier"
    | "carrierLabel"
  >
>;

export type ShipFlowEmailKey = "dispatchedSentAt" | "guideReadySentAt" | "deliveredSentAt";

export type ShipFlowPlan = {
  items: OrderItem[];
  status: OrderStatus;
  /** Mapa completo de tramos: el tramo viejo ya no está. */
  shipments: { sizer?: ShipmentLeg; rings?: ShipmentLeg };
  shipping: ShipFlowShippingPatch;
  /** Valor a poner en el pedido, o `null` para borrarlo. */
  dispatchedAt: number | null;
  deliveredAt: number | null;
  /** Marcas de correo que se borran (no se manda ningún correo). */
  clearEmails: ShipFlowEmailKey[];
  /** sku → cantidad. Positiva = sale del inventario, negativa = vuelve. */
  net: Map<string, number>;
  /** Algún anillo recibió su talla por primera vez. */
  sized: boolean;
  /**
   * La corrección no dejó tramo con guía (medidor → talla, «por enviar»): el pedido se marca
   * `meta.shipCorrected` para que `shipping.carrierLabel` siga a la vista.
   */
  shipCorrected: boolean;
  note: string;
};

const SIZER_TARGETS: ShipFlowTarget[] = SIZER_FLOW_TARGETS;
const RINGS_TARGETS: ShipFlowTarget[] = RINGS_FLOW_TARGETS;
const FLOW_STATUSES: OrderStatus[] = ["paid", "sizer_transit", "in_transit"];

const TARGET_LABEL: Record<ShipFlowRequest["target"], string> = {
  sizer_transit: "medidor en camino",
  sizer_delivered: "medidor entregado",
  paid: "por enviar",
  in_transit: "en camino",
  delivered: "entregado",
};

function fail(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}

function hasGuide(leg: ShipmentLeg | undefined) {
  return Boolean(leg?.hekaGuideId?.trim() || leg?.trackingNumber?.trim());
}

function addNet(map: Map<string, number>, sku: string, qty: number) {
  if (!sku || qty === 0) return;
  map.set(sku, (map.get(sku) ?? 0) + qty);
}

function withoutZero(map: Map<string, number>) {
  for (const [sku, qty] of map) if (qty === 0) map.delete(sku);
  return map;
}

function validSize(item: OrderItem, size: number) {
  if (!Number.isInteger(size) || size <= 0) return false;
  const product = products[item.modelId as ModelId];
  return Boolean(product?.sizes.includes(size) && product.finishes.includes(item.finishId as FinishId));
}

function shippingFromLeg(leg: ShipmentLeg): ShipFlowShippingPatch {
  const patch: ShipFlowShippingPatch = {};
  // Solo campos definidos: si el tramo no trae uno, el que ya tenía el pedido (p. ej. la transportadora) se queda.
  if (leg.trackingNumber !== undefined) patch.trackingNumber = leg.trackingNumber;
  if (leg.hekaGuideId !== undefined) patch.hekaGuideId = leg.hekaGuideId;
  if (leg.hekaStatus !== undefined) patch.hekaStatus = leg.hekaStatus;
  if (leg.hekaStatusLabel !== undefined) patch.hekaStatusLabel = leg.hekaStatusLabel;
  if (leg.guideProvider !== undefined) patch.guideProvider = leg.guideProvider;
  if (leg.dropiOrderId !== undefined) patch.dropiOrderId = leg.dropiOrderId;
  if (leg.carrier) patch.carrier = leg.carrier;
  if (leg.carrierLabel) patch.carrierLabel = leg.carrierLabel;
  return patch;
}

/**
 * El tramo destino conserva la transportadora: la que ya trae, o la de `order.shipping`.
 * La de `order.shipping` solo vale si ahí no hay guía (la eligió el cliente, o es la de la guía
 * que se escribe a mano en esta corrección) o si es la misma guía. Con otra guía distinta no se pega.
 */
function withCarrier(leg: ShipmentLeg, order: MoraOrder): ShipmentLeg {
  const shipping = order.shipping;
  const shipTracking = shipping.trackingNumber?.trim() || "";
  const shipGuide = shipping.hekaGuideId?.trim() || "";
  const legTracking = leg.trackingNumber?.trim() || "";
  const legGuide = leg.hekaGuideId?.trim() || "";
  const shippingHasGuide = Boolean(shipTracking || shipGuide);
  const sameGuide =
    (Boolean(legTracking) && legTracking === shipTracking) || (Boolean(legGuide) && legGuide === shipGuide);
  if (shippingHasGuide && !sameGuide) return leg;

  const legLabel = leg.carrierLabel?.trim() || "";
  const carrierLabel = legLabel || shipping.carrierLabel?.trim() || "";
  // Si el tramo ya trae su transportadora, no se completa el código con el de otra.
  const carrier = leg.carrier || (legLabel ? undefined : shipping.carrier);
  return {
    ...leg,
    ...(carrierLabel ? { carrierLabel } : {}),
    ...(carrier ? { carrier } : {}),
  };
}

function shipFlowNote(
  from: OrderStatus,
  kind: "sizer" | "rings",
  goal: ShipFlowRequest["target"],
  next: OrderStatus,
) {
  const what = kind === "sizer" ? "se envió medidor (la talla se conserva)" : "ese paquete lleva el anillo";
  return `Envío corregido: ${what}, ${TARGET_LABEL[goal]} · ${ORDER_STATUS_LABEL[from]} → ${ORDER_STATUS_LABEL[next]}`;
}

export function planShipFlow(
  order: MoraOrder,
  shipFlow: ShipFlowRequest,
  now: number,
  /** El pedido guardado llevaba medidor, aunque un cambio de pieza ya haya puesto talla. */
  hadSizer = orderHasSizer(order.items),
): ShipFlowPlan {
  if (order.status === "delivered") fail("Un pedido entregado ya no se corrige desde aquí.", 409);
  if (order.status === "cancelled") fail("Ese pedido está cancelado.", 409);
  if (!FLOW_STATUSES.includes(order.status)) fail("Este pedido no se puede corregir.", 409);

  const to = shipFlow?.to;
  const target = shipFlow?.target;
  if (to !== "sizer" && to !== "rings") fail("Elige qué se envió.");
  if (to === "sizer" && !SIZER_TARGETS.includes(target)) {
    fail("Elige si el medidor va por enviar, en camino o ya llegó.");
  }
  if (to === "sizer" && target === "paid") {
    // Medidor por enviar: solo mientras el medidor no haya llegado ni el pedido pasado a anillos.
    if (order.status === "in_transit") {
      fail("El pedido ya va en camino con los anillos. El medidor no puede volver a por enviar.", 409);
    }
    if (order.status === "sizer_transit" && order.shipments?.sizer?.status === "delivered") {
      fail("El medidor ya figura entregado. No puede volver a por enviar.", 409);
    }
  }
  if (to === "rings" && !RINGS_TARGETS.includes(target)) fail("Elige si el anillo va por enviar, en camino o enviado.");

  const ringIndexes = order.items.flatMap((item, index) => (isAccessoryLine(item) ? [] : [index]));
  if (ringIndexes.length === 0) fail("Este pedido no lleva anillos.");

  const typedTracking =
    typeof shipFlow.trackingNumber === "string" ? shipFlow.trackingNumber.trim() : "";
  const items: OrderItem[] = order.items.map((item) => ({ ...item }));
  const net = new Map<string, number>();
  let sized = false;
  const from = order.status;

  // ── La venta tenía talla; en realidad salió con medidor. ──────────────────────────────
  if (to === "sizer") {
    for (const index of ringIndexes) {
      const item = items[index];
      if (!item.size || !item.sku) {
        fail("Primero pon la talla del anillo: lo siguiente es enviarlo.");
      }
      items[index] = {
        ...item,
        sizing: "kit",
        key: (() => {
          const key = cartLineKey(item.modelId as ModelId, item.finishId as FinishId, item.size, "kit");
          return item.bonus ? bonusKey(key) : key;
        })(),
      };
    }

    // Con anillos aún sin medidor, la guía de `order.shipping` es la de los anillos.
    const ringsLeg = orderHasSizer(order.items) ? order.shipments?.rings : legFromShipping(order, "rings", "pending");
    const sizerLeg = order.shipments?.sizer;
    if (hasGuide(ringsLeg) && hasGuide(sizerLeg)) {
      fail("El pedido ya tiene guía de medidor y de anillos. Quita una antes de corregir.", 409);
    }
    const base: Partial<ShipmentLeg> = hasGuide(ringsLeg) ? ringsLeg! : hasGuide(sizerLeg) ? sizerLeg! : {};
    const tracking = base.trackingNumber?.trim() || typedTracking;
    // Por enviar: la guía ya existe (Heka o escrita) y se reutiliza; no se pide escribirla.
    if (!tracking && !(target === "paid" && hasGuide(base as ShipmentLeg))) fail("Escribe la guía del medidor.");

    if (target === "paid") {
      // Medidor por enviar: la guía queda en el tramo del medidor, sin salir. El pedido vuelve a
      // `paid` y falta marcar el medidor en camino. La talla se conserva y no se tocan los correos.
      const leg: ShipmentLeg = {
        ...withCarrier(
          {
            ...base,
            kind: "sizer",
            status: "pending",
            trackingNumber: tracking || undefined,
            dispatchedAt: undefined,
            deliveredAt: undefined,
          },
          order,
        ),
        corrected: true,
      };
      return {
        items,
        status: "paid",
        shipments: { sizer: leg },
        shipping: shippingFromLeg(leg),
        dispatchedAt: null,
        deliveredAt: null,
        clearEmails: [],
        net: withoutZero(net),
        sized,
        shipCorrected: false,
        note: `Envío corregido: el medidor queda por enviar con su guía (la talla se conserva) · ${ORDER_STATUS_LABEL[from]} → ${ORDER_STATUS_LABEL.paid}`,
      };
    }

    const delivered = target === "sizer_delivered";
    const dispatchedAt = base.dispatchedAt ?? now;
    const leg: ShipmentLeg = {
      ...withCarrier(
        {
          ...base,
          kind: "sizer",
          status: delivered ? "delivered" : "in_transit",
          trackingNumber: tracking,
          dispatchedAt,
          deliveredAt: delivered ? base.deliveredAt ?? now : undefined,
        },
        order,
      ),
      corrected: true,
    };

    return {
      items,
      status: "sizer_transit",
      shipments: { sizer: leg },
      shipping: shippingFromLeg(leg),
      dispatchedAt: null,
      deliveredAt: null,
      clearEmails: ["dispatchedSentAt", "guideReadySentAt", "deliveredSentAt"],
      net: withoutZero(net),
      sized,
      shipCorrected: false,
      note: shipFlowNote(from, "sizer", target, "sizer_transit"),
    };
  }

  // ── Había medidor; ese paquete en realidad lleva el anillo. ───────────────────────────
  if (!hadSizer && !orderHasSizer(order.items)) fail("Este pedido no lleva medidor.");

  const picked = new Map<number, number>();
  for (const raw of shipFlow.sizes ?? []) {
    const index = Number(raw?.index);
    if (!ringIndexes.includes(index)) fail("Esa talla no es de un anillo del pedido.");
    picked.set(index, Number(raw.size));
  }

  for (const index of ringIndexes) {
    const item = items[index];
    const had = item.size > 0;
    const next = picked.has(index) ? picked.get(index)! : item.size;
    if (!had && !picked.has(index)) fail("Elige la talla de cada anillo.");
    if (!validSize(item, next)) fail("Hay una talla inválida.");
    const qty = Math.max(1, Math.round(item.qty));
    const changed = next !== item.size;
    const probe = { ...item, size: next, sizing: "self" as const };
    const sku = stockSku(probe) ?? "";
    if (!sku) fail("Hay una talla inválida.");
    if (changed) {
      addNet(net, sku, qty);
      // Lo reservado nunca salió del inventario: no vuelve.
      if (!item.backorder) addNet(net, item.sku, -qty);
    }
    const key = cartLineKey(item.modelId as ModelId, item.finishId as FinishId, next, "self");
    items[index] = {
      ...(changed ? withoutBackorder(item) : item),
      size: next,
      sku,
      sizing: "self",
      key: item.bonus ? bonusKey(key) : key,
      ...(had ? {} : { sizedAt: now }),
    };
    if (!had) sized = true;
  }

  const sizerLeg = legFromShipping(order, "sizer", order.shipments?.sizer?.status ?? "pending");
  const ringsLeg = order.shipments?.rings;
  if (hasGuide(sizerLeg) && hasGuide(ringsLeg)) {
    fail("El pedido ya tiene guía de medidor y de anillos. Quita una antes de corregir.", 409);
  }
  const base: Partial<ShipmentLeg> = hasGuide(ringsLeg) ? ringsLeg! : hasGuide(sizerLeg) ? sizerLeg! : {};
  const tracking = base.trackingNumber?.trim() || typedTracking;
  if (!tracking && target !== "paid") fail("Escribe la guía de los anillos.");

  const status: OrderStatus = target === "paid" ? "paid" : target === "in_transit" ? "in_transit" : "delivered";
  let dispatchedAt: number | null = null;
  let deliveredAt: number | null = null;
  let leg: ShipmentLeg | undefined;
  if (tracking || hasGuide(base as ShipmentLeg)) {
    const legBase: ShipmentLeg = {
      ...base,
      kind: "rings",
      status: target === "paid" ? "pending" : target === "in_transit" ? "in_transit" : "delivered",
      trackingNumber: tracking || undefined,
      dispatchedAt: undefined,
      deliveredAt: undefined,
    };
    if (target !== "paid") {
      legBase.dispatchedAt = base.dispatchedAt ?? now;
      dispatchedAt = legBase.dispatchedAt;
    }
    if (target === "delivered") {
      legBase.deliveredAt = base.deliveredAt ?? now;
      deliveredAt = legBase.deliveredAt;
    }
    leg = { ...withCarrier(legBase, order), corrected: true };
  }

  return {
    items,
    status,
    shipments: leg ? { rings: leg } : {},
    shipping: leg ? shippingFromLeg(leg) : {},
    dispatchedAt,
    deliveredAt,
    clearEmails: [],
    net: withoutZero(net),
    sized,
    shipCorrected: !leg,
    note: shipFlowNote(from, "rings", target, status),
  };

}
