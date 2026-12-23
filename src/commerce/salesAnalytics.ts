import { isCourtesyOrder } from "@/commerce/courtesy";
import type { ExpenseCategoryDef } from "@/commerce/finance";
import type { FinishId, ModelId } from "@/lib/catalog";
import type { OrderChannel, OrderStatus, PaymentMethod } from "@/commerce/types";

/** Estados que cuentan como venta: pagado en adelante. Cancelado (y devuelto) no suma. */
export const SOLD_STATUSES: OrderStatus[] = ["paid", "sizer_transit", "in_transit", "delivered"];

type SaleOrder = {
  status: OrderStatus;
  meta?: { gift?: boolean; warranty?: unknown };
  totals?: { total?: number };
};

/** Venta cobrada: estado vendido y no es cortesía (regalo o garantía). */
export function isSale(order: SaleOrder): boolean {
  return SOLD_STATUSES.includes(order.status) && !isCourtesyOrder(order);
}

/** Total de una venta en COP, sin redondear. */
export function saleTotal(order: SaleOrder): number {
  return Math.max(0, Number(order.totals?.total) || 0);
}

/** Ingresos: suma de las ventas cobradas. */
export function soldRevenue(orders: SaleOrder[]): number {
  return orders.filter(isSale).reduce((sum, order) => sum + saleTotal(order), 0);
}

export type AnalyticsRing = {
  /** Modelo, acabado, talla (0 = aún con medidor), unidades. */
  m: ModelId;
  f: FinishId;
  s: number;
  q: number;
};

export type AnalyticsSale = {
  id: string;
  /** Día de pago en Bogotá, YYYY-MM-DD. */
  d: string;
  total: number;
  channel: OrderChannel;
  method: PaymentMethod;
  rings: AnalyticsRing[];
};

export type AnalyticsExpense = {
  d: string;
  c: string;
  a: number;
};

export type SalesAnalyticsPayload = {
  sales: AnalyticsSale[];
  /** Solo si quien mira tiene Presupuesto. */
  expenses: AnalyticsExpense[] | null;
  categories: ExpenseCategoryDef[];
  generatedAt: number;
};
