import type { CartLine, MoraOrder, OrderItem, OrderStatus } from "./types";

/**
 * Editar una venta ya pagada: cambiar una pieza por otra y añadir obsequios.
 * Este archivo es el contrato entre el editor y `/api/admin/orders/[id]/items`.
 *
 * - Cambiar: la pieza nueva sale del inventario y la anterior vuelve. El precio cobrado no cambia.
 * - Obsequio: sale del inventario y va en el paquete, con valor $0 (no suma al total).
 */

export type OrderEditRequest = {
  /** Cambia la pieza del ítem `index` por `line` (misma cantidad). */
  swaps?: { index: number; line: CartLine }[];
  /** Obsequios nuevos. */
  addBonus?: CartLine[];
  /** Índices de obsequios que se quitan (vuelven al inventario). */
  removeBonus?: number[];
  /**
   * Corrige cómo salió el envío (acción aparte de poner la talla): lo que iba con talla en
   * realidad salió con medidor, o el paquete del medidor en realidad llevaba el anillo.
   * Ver `planShipFlow`. Si viene junto con `swaps`, los cambios de pieza van primero.
   */
  shipFlow?: ShipFlowRequest;
  /** Solo founder: si no hay stock, la talla queda reservada (ver `commerce/backorder.ts`). */
  allowBackorder?: boolean;
};

export type ShipFlowTarget = "sizer_transit" | "sizer_delivered" | "paid" | "in_transit" | "delivered";

/**
 * Objetivos válidos por dirección. Medidor: `paid` = por enviar (la guía queda del medidor y toca
 * marcarlo en camino), `sizer_transit`, `sizer_delivered`. Anillos: `paid`, `in_transit`, `delivered`.
 */
export const SIZER_FLOW_TARGETS: ShipFlowTarget[] = ["paid", "sizer_transit", "sizer_delivered"];
export const RINGS_FLOW_TARGETS: ShipFlowTarget[] = ["paid", "in_transit", "delivered"];

export type ShipFlowRequest = {
  to: "sizer" | "rings";
  /** sizer: paid | sizer_transit | sizer_delivered. rings: paid | in_transit | delivered */
  target: ShipFlowTarget;
  /** Talla por anillo. `index` es la posición en `order.items` del pedido guardado (antes de la edición). */
  sizes?: { index: number; size: number }[];
  trackingNumber?: string;
};

/** Estados en los que la pieza ya salió del inventario: ahí se puede editar. */
export const EDITABLE_ORDER_STATUSES: OrderStatus[] = [
  "paid",
  "sizer_transit",
  "in_transit",
  "delivered",
];

export const BONUS_MAX_PER_LINE = 10;

type PieceRef = Pick<OrderItem, "sku" | "modelId" | "finishId">;

/**
 * Si el cambio deja la misma pieza. Con referencia de inventario manda el SKU; sin ella
 * (anillo que espera el medidor) se comparan modelo y color.
 */
export function samePiece(current: PieceRef, next: PieceRef): boolean {
  return next.sku
    ? next.sku === current.sku
    : !current.sku && next.modelId === current.modelId && next.finishId === current.finishId;
}

/** Por qué no se puede editar, o null si se puede. */
export function orderEditBlocker(order: Pick<MoraOrder, "status" | "meta">): string | null {
  if (order.status === "cancelled") return "Ese pedido está cancelado.";
  if (order.status === "awaiting_payment") return "Edita la venta cuando ya esté pagada.";
  if (!EDITABLE_ORDER_STATUSES.includes(order.status)) return "Este pedido no se puede editar.";
  if (order.meta?.oversold) {
    return "Este pedido se vendió sin stock. Repón la pieza en inventario antes de editarlo.";
  }
  return null;
}

export function bonusKey(key: string) {
  return `${key}:obsequio`;
}
