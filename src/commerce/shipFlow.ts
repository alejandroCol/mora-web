import { isAccessoryLine } from "./lines";
import { ORDER_STATUS_LABEL } from "./labels";
import { bonusKey, type ShipFlowRequest } from "./orderEdit";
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

/** Campos de `order.shipping` que viajan con la guía de un tramo. `undefined` = borrar el campo. */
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
  note: string;
};

const SIZER_TARGETS = ["sizer_transit", "sizer_delivered"];
const RINGS_TARGETS = ["paid", "in_transit", "delivered"];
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
  return {
    trackingNumber: leg.trackingNumber,
    hekaGuideId: leg.hekaGuideId,
    hekaStatus: leg.hekaStatus,
    hekaStatusLabel: leg.hekaStatusLabel,
    guideProvider: leg.guideProvider,
    dropiOrderId: leg.dropiOrderId,
    ...(leg.carrier ? { carrier: leg.carrier } : {}),
    ...(leg.carrierLabel ? { carrierLabel: leg.carrierLabel } : {}),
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
  if (to === "sizer" && !SIZER_TARGETS.includes(target)) fail("Elige si el medidor va en camino o ya llegó.");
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
    if (!tracking) fail("Escribe la guía del medidor.");

    const delivered = target === "sizer_delivered";
    const dispatchedAt = base.dispatchedAt ?? now;
    const leg: ShipmentLeg = {
      ...base,
      kind: "sizer",
      status: delivered ? "delivered" : "in_transit",
      trackingNumber: tracking,
      dispatchedAt,
      deliveredAt: delivered ? base.deliveredAt ?? now : undefined,
    };

    return {
      items,
      status: "sizer_transit",
      shipments: { sizer: leg },
      shipping: {},
      dispatchedAt: null,
      deliveredAt: null,
      clearEmails: ["dispatchedSentAt", "guideReadySentAt", "deliveredSentAt"],
      net: withoutZero(net),
      sized,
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
      addNet(net, item.sku, -qty);
    }
    const key = cartLineKey(item.modelId as ModelId, item.finishId as FinishId, next, "self");
    items[index] = {
      ...item,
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
    leg = legBase;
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
    note: shipFlowNote(from, "rings", target, status),
  };

}
