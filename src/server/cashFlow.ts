import {
  categoryLookup,
  type CashFlow,
  type CashFlowOutRow,
  type CashFlowSalesRow,
} from "@/commerce/finance";
import { isCourtesyOrder } from "@/commerce/courtesy";
import { PAYMENT_METHOD_LABEL } from "@/commerce/labels";
import { COLLECTIONS } from "@/commerce/paths";
import { paymentFeeOf } from "@/commerce/rings";
import { SOLD_STATUSES } from "@/commerce/salesAnalytics";
import type { MoraOrder } from "@/commerce/types";
import { adminDb } from "@/lib/firebaseAdmin";
import { financeLedger } from "./bankOutflows";
import { loadRingsConfig } from "./rings";

const BOGOTA_OFFSET_MS = 5 * 3_600_000;

/** Milisegundos del inicio del día `YYYY-MM-DD` en Bogotá (UTC−5, sin horario de verano). */
function bogotaDayStart(iso: string) {
  return Date.parse(`${iso}T00:00:00Z`) + BOGOTA_OFFSET_MS;
}

/**
 * Pedidos vendidos con pago dentro del rango. Se consulta por `paidAt` (y por `createdAt` para
 * los viejos sin `paidAt`): rangos de un solo campo, sin índices compuestos.
 */
async function soldOrdersIn(from: string, to: string): Promise<MoraOrder[]> {
  const start = bogotaDayStart(from);
  const end = bogotaDayStart(to) + 86_400_000;
  const col = adminDb().collection(COLLECTIONS.orders);
  const [byPaid, byCreated] = await Promise.all([
    col.where("paidAt", ">=", start).where("paidAt", "<", end).get(),
    col.where("createdAt", ">=", start).where("createdAt", "<", end).get(),
  ]);
  const paidIds = new Set(byPaid.docs.map((doc) => doc.id));
  const seen = new Set<string>();
  const out: MoraOrder[] = [];
  for (const doc of [...byPaid.docs, ...byCreated.docs]) {
    if (seen.has(doc.id)) continue;
    const order = { id: doc.id, ...(doc.data() as Omit<MoraOrder, "id">) } as MoraOrder;
    // Por createdAt solo entran los que no tienen fecha de pago.
    if (doc.data().paidAt && !paidIds.has(doc.id)) continue;
    seen.add(doc.id);
    if (!SOLD_STATUSES.includes(order.status)) continue;
    if (isCourtesyOrder(order)) continue;
    out.push(order);
  }
  return out;
}

export async function cashFlow(fromRaw?: unknown, toRaw?: unknown): Promise<CashFlow> {
  const ledger = await financeLedger(fromRaw, toRaw);
  const { from, to } = ledger.range;
  const [orders, config] = await Promise.all([soldOrdersIn(from, to), loadRingsConfig()]);

  // Entradas: lo vendido y la comisión de cada cobro (% + fijo del medio).
  const byMethod = new Map<string, CashFlowSalesRow>();
  for (const order of orders) {
    const method = order.payment?.method ?? "bold";
    const total = Math.max(0, Math.round(Number(order.totals?.total) || 0));
    const row = byMethod.get(method) ?? {
      method,
      label: PAYMENT_METHOD_LABEL[method] ?? method,
      orders: 0,
      totalCop: 0,
      feeCop: 0,
      feeRate: config.paymentFees[method] ?? 0,
      fixedCop: config.paymentFixedFees[method] ?? 0,
    };
    row.orders += 1;
    row.totalCop += total;
    row.feeCop += paymentFeeOf(config, method, total);
    byMethod.set(method, row);
  }
  const salesRows = [...byMethod.values()].sort((a, b) => b.totalCop - a.totalCop);
  const salesTotal = salesRows.reduce((s, r) => s + r.totalCop, 0);
  const feesCop = salesRows.reduce((s, r) => s + r.feeCop, 0);

  // Salidas: gastos que no pagó la inversión + salidas de banco aún sin gasto.
  const categoryOf = categoryLookup(ledger.categories);
  const byCategory = new Map<string, CashFlowOutRow>();
  let expensesCop = 0;
  let investmentCop = 0;
  let investmentCount = 0;
  for (const expense of ledger.expenses) {
    if (expense.paidWithInvestment) {
      investmentCop += expense.amountCop;
      investmentCount += 1;
      continue;
    }
    const def = categoryOf(expense.category);
    const row = byCategory.get(def.id) ?? { id: def.id, label: def.label, color: def.color, amountCop: 0, count: 0 };
    row.amountCop += expense.amountCop;
    row.count += 1;
    byCategory.set(def.id, row);
    expensesCop += expense.amountCop;
  }
  const pending = ledger.outflows.filter((row) => row.linkedCop < row.amountCop);
  const unclassifiedOutflowCop = pending.reduce((s, r) => s + (r.amountCop - r.linkedCop), 0);
  const outTotal = expensesCop + unclassifiedOutflowCop;

  return {
    range: ledger.range,
    sales: { totalCop: salesTotal, orders: orders.length, byMethod: salesRows },
    feesCop,
    out: {
      totalCop: outTotal,
      expensesCop,
      unclassifiedOutflowCop,
      unclassifiedOutflows: pending.length,
      byCategory: [...byCategory.values()].sort((a, b) => b.amountCop - a.amountCop),
    },
    investment: { amountCop: investmentCop, count: investmentCount },
    netCop: salesTotal - feesCop - outTotal,
  };
}
