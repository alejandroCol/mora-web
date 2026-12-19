import { COLLECTIONS } from "@/commerce/paths";
import {
  SOLD_STATUSES,
  isSale,
  saleTotal,
  type AnalyticsRing,
  type SalesAnalyticsPayload,
} from "@/commerce/salesAnalytics";
import type { MoraOrder } from "@/commerce/types";
import { isFinishId, isModelId } from "@/lib/catalog";
import { adminDb } from "@/lib/firebaseAdmin";
import { expenseCountsTowardTotal } from "@/commerce/finance";
import { listExpenseCategories, listExpenses } from "./finance";

const bogotaDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Bogota",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function ringsOf(order: MoraOrder): AnalyticsRing[] {
  const out: AnalyticsRing[] = [];
  for (const item of order.items ?? []) {
    if ((item.kind ?? "ring") !== "ring") continue;
    // El obsequio sale del inventario pero no es venta.
    if (item.bonus) continue;
    if (!isModelId(item.modelId) || !isFinishId(item.finishId)) continue;
    const q = Math.max(0, Math.round(Number(item.qty) || 0));
    if (!q) continue;
    out.push({ m: item.modelId, f: item.finishId, s: Number(item.size) || 0, q });
  }
  return out;
}

/** Ingresos históricos: suma de todas las ventas cobradas (sin cortesías), sin límite de pedidos. */
export async function loadSoldRevenue(): Promise<number> {
  const snap = await adminDb().collection(COLLECTIONS.orders).where("status", "in", SOLD_STATUSES).get();
  return snap.docs
    .map((doc) => ({ id: doc.id, ...(doc.data() as Omit<MoraOrder, "id">) }) as MoraOrder)
    .filter(isSale)
    .reduce((sum, order) => sum + saleTotal(order), 0);
}

export async function loadSalesAnalytics(withExpenses: boolean): Promise<SalesAnalyticsPayload> {
  const [snap, expenses, categories] = await Promise.all([
    adminDb().collection(COLLECTIONS.orders).where("status", "in", SOLD_STATUSES).get(),
    withExpenses ? listExpenses() : Promise.resolve(null),
    withExpenses ? listExpenseCategories() : Promise.resolve([]),
  ]);

  const sales = snap.docs
    .map((doc) => ({ id: doc.id, ...(doc.data() as Omit<MoraOrder, "id">) }) as MoraOrder)
    // Cortesías (regalo o garantía) no son venta: no suman ingresos.
    .filter(isSale)
    .map((order) => ({
      id: order.id,
      d: bogotaDay.format(new Date(order.paidAt ?? order.createdAt ?? Date.now())),
      total: saleTotal(order),
      channel: order.channel ?? "online",
      method: order.payment?.method ?? "bold",
      rings: ringsOf(order),
    }))
    .sort((a, b) => a.d.localeCompare(b.d));

  return {
    sales,
    expenses: expenses
      ? expenses
          .filter(expenseCountsTowardTotal)
          .map((row) => ({ d: row.date, c: row.category, a: row.amountCop }))
      : null,
    categories,
    generatedAt: Date.now(),
  };
}
