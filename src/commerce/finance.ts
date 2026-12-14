import {
  catalog,
  finishLabel,
  finishes,
  type FinishId,
  type ModelId,
} from "@/lib/catalog";

export const FINANCE_CURRENCIES = ["COP", "USD", "CNY"] as const;
export type FinanceCurrency = (typeof FINANCE_CURRENCIES)[number];

/** Categorías con las que nace la casa. Sus ids los usan Mis anillos (marketing), devoluciones y el pedido. */
export const EXPENSE_CATEGORIES = [
  "constitution",
  "import",
  "product",
  "accessory",
  "operations",
  "shipping",
  "marketing",
  "refunds",
  "other",
] as const;
export type BuiltInExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
/** Id de una categoría de gasto: una de las de base o una creada en Ajustes. */
export type ExpenseCategory = string;

export const EXPENSE_CATEGORY_LABEL: Record<BuiltInExpenseCategory, string> = {
  constitution: "Constitución",
  import: "Importación",
  product: "Anillos",
  accessory: "Forros y cargadores",
  operations: "Operación",
  shipping: "Envíos",
  marketing: "Marketing",
  refunds: "Devoluciones",
  other: "Otro",
};

export const EXPENSE_CATEGORY_HINT: Record<BuiltInExpenseCategory, string> = {
  constitution: "Cámara de comercio, RUT, notaría, registro.",
  import: "Flete, aduana, nacionalización, seguro.",
  product: "Lo que pagas por los anillos.",
  accessory: "Forros, cargadores y extra del pedido.",
  operations: "Software, papelería, traslados, fees.",
  shipping: "Guías y mensajería a clientes, recogidas, empaque de envío.",
  marketing: "Ads, Meta, influencers, contenido.",
  refunds: "Comisión y envío que no vuelven al devolver una venta.",
  other: "Lo que no cabe arriba.",
};

/** Colores para categorías: paleta categórica validada (orden fijo, no se genera un tono nuevo). */
export const EXPENSE_CATEGORY_COLORS = [
  "#257de0",
  "#f47230",
  "#00b894",
  "#f2a600",
  "#ee7fac",
  "#008a17",
  "#6a4ce2",
  "#ec4647",
  "#8e8e93",
] as const;

export const FALLBACK_EXPENSE_CATEGORY = "other";

export type ExpenseCategoryDef = {
  id: string;
  label: string;
  hint: string;
  color: string;
  /** Archivada: no se ofrece para gastos nuevos; los viejos la siguen mostrando. */
  archived: boolean;
  /** Viene de base: se puede renombrar o archivar, no borrar. */
  builtIn: boolean;
};

const BUILT_IN_COLOR: Record<BuiltInExpenseCategory, string> = {
  constitution: "#6a4ce2",
  import: "#00b894",
  product: "#257de0",
  accessory: "#ee7fac",
  operations: "#f2a600",
  shipping: "#008a17",
  marketing: "#f47230",
  refunds: "#ec4647",
  other: "#8e8e93",
};

export function defaultExpenseCategories(): ExpenseCategoryDef[] {
  return EXPENSE_CATEGORIES.map((id) => ({
    id,
    label: EXPENSE_CATEGORY_LABEL[id],
    hint: EXPENSE_CATEGORY_HINT[id],
    color: BUILT_IN_COLOR[id],
    archived: false,
    builtIn: true,
  }));
}

export function isBuiltInExpenseCategory(value: unknown): value is BuiltInExpenseCategory {
  return EXPENSE_CATEGORIES.includes(value as BuiltInExpenseCategory);
}

/** Id estable a partir del nombre: «Arriendo local» → «arriendo-local». */
export function expenseCategorySlug(label: string) {
  return (
    label
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "categoria"
  );
}

export function categoryLookup(categories: ExpenseCategoryDef[]) {
  const map = new Map(categories.map((row) => [row.id, row]));
  return (id: string): ExpenseCategoryDef =>
    map.get(id) ??
    map.get(FALLBACK_EXPENSE_CATEGORY) ?? {
      id,
      label: isBuiltInExpenseCategory(id) ? EXPENSE_CATEGORY_LABEL[id] : id,
      hint: "",
      color: "#8e8e93",
      archived: true,
      builtIn: false,
    };
}

export const ACCESSORY_KINDS = ["cover", "charger", "other"] as const;
export type AccessoryKind = (typeof ACCESSORY_KINDS)[number];

export const ACCESSORY_KIND_LABEL: Record<AccessoryKind, string> = {
  cover: "Forros",
  charger: "Cargadores",
  other: "Otro",
};

export const DEFAULT_LOAN_TERMS = {
  installmentCount: 12,
  graceMonths: 2,
  totalInterestRate: 0.2,
} as const;

export type FinanceAttachment = {
  id: string;
  name: string;
  mime: string;
  size: number;
  expenseId?: string;
  createdAt: number;
  createdBy?: string;
};

export type FinanceExpense = {
  id: string;
  date: string;
  category: ExpenseCategory;
  title: string;
  vendor: string;
  amountCop: number;
  notes: string;
  attachmentIds: string[];
  relatedOrderId?: string;
  /** Salida de banco con la que se pagó. Un gasto sale de una sola; una salida puede pagar varios. */
  bankOutflowId?: string;
  /** «bank-outflow»: nació al registrar la salida marcada como gasto (se mantiene en espejo). */
  source?: ExpenseSource;
  /**
   * Se pagó con plata de inversión (aporte de socios o capital), no con la caja del negocio.
   * Sigue siendo gasto, pero el flujo de caja no lo resta.
   */
  paidWithInvestment?: boolean;
  createdAt: number;
  updatedAt: number;
  createdBy?: string;
};

export const EXPENSE_SOURCES = ["manual", "bank-outflow", "purchase-order"] as const;
export type ExpenseSource = (typeof EXPENSE_SOURCES)[number];

export function isExpenseSource(value: unknown): value is ExpenseSource {
  return EXPENSE_SOURCES.includes(value as ExpenseSource);
}

/* ─── Salidas de banco ────────────────────────────────────────────────────────
 * Dinero que salió de una cuenta (PSE, transferencia…). No es un gasto por sí sola:
 * puede ser un pago a proveedor, un traslado entre cuentas, un abono a préstamo.
 * Se vuelve gasto cuando uno o más gastos la apuntan con `bankOutflowId`.
 * La relación vive solo en el gasto (una única fuente de verdad).
 */
export const BANK_OUTFLOW_METHODS = ["pse", "transfer", "card", "other"] as const;
export type BankOutflowMethod = (typeof BANK_OUTFLOW_METHODS)[number];

export const BANK_OUTFLOW_METHOD_LABEL: Record<BankOutflowMethod, string> = {
  pse: "PSE",
  transfer: "Transferencia",
  card: "Tarjeta débito",
  other: "Otro",
};

export function isBankOutflowMethod(value: unknown): value is BankOutflowMethod {
  return BANK_OUTFLOW_METHODS.includes(value as BankOutflowMethod);
}

export type FinanceBankOutflow = {
  id: string;
  date: string;
  amountCop: number;
  method: BankOutflowMethod;
  /** Para qué salió la plata. */
  concept: string;
  /** A quién se le pagó o transfirió. */
  beneficiary: string;
  /** Cuenta de origen (banco o alias). Texto libre para no amarrarse a un catálogo aún. */
  account: string;
  /** Número de aprobación / CUS de PSE / referencia. */
  reference: string;
  notes: string;
  createdAt: number;
  updatedAt: number;
  createdBy?: string;
};

/** Salida con lo que ya tiene asignado en gastos. */
export type BankOutflowView = FinanceBankOutflow & {
  expenseIds: string[];
  linkedCop: number;
  /** Parte de lo vinculado que son gastos pagados con inversión. */
  investmentCop: number;
};

export type BankOutflowStatus = "unlinked" | "partial" | "covered";

export function bankOutflowStatus(row: Pick<BankOutflowView, "linkedCop" | "amountCop">): BankOutflowStatus {
  if (row.linkedCop <= 0) return "unlinked";
  if (row.linkedCop < row.amountCop) return "partial";
  return "covered";
}

export const BANK_OUTFLOW_STATUS_LABEL: Record<BankOutflowStatus, string> = {
  unlinked: "Solo salida",
  partial: "Gasto parcial",
  covered: "Es gasto",
};

/** Lo que trae la vista de Gastos para un rango de fechas. */
export type FinanceLedger = {
  range: { from: string; to: string };
  expenses: FinanceExpense[];
  outflows: BankOutflowView[];
  /** Salidas fuera del rango que pagan gastos del rango (para mostrar a qué salida pertenecen). */
  referencedOutflows: BankOutflowView[];
  categories: ExpenseCategoryDef[];
};

/* ─── Flujo de caja ───────────────────────────────────────────────────────────
 * Vendido − comisiones − salidas de caja. Salidas de caja = gastos del periodo que no se
 * pagaron con inversión + lo que salió del banco y aún no tiene gasto.
 */
export type CashFlowSalesRow = {
  method: string;
  label: string;
  orders: number;
  totalCop: number;
  feeCop: number;
  /** % y fijo configurados en Mis anillos. */
  feeRate: number;
  fixedCop: number;
};

export type CashFlowOutRow = { id: string; label: string; color: string; amountCop: number; count: number };

export type CashFlow = {
  range: { from: string; to: string };
  sales: { totalCop: number; orders: number; byMethod: CashFlowSalesRow[] };
  feesCop: number;
  out: {
    totalCop: number;
    expensesCop: number;
    /** Lo que salió del banco sin gasto vinculado (también es caja que salió). */
    unclassifiedOutflowCop: number;
    unclassifiedOutflows: number;
    byCategory: CashFlowOutRow[];
  };
  /** Gastos pagados con inversión: no restan. */
  investment: { amountCop: number; count: number };
  netCop: number;
};

export function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** Primer y último día del mes `YYYY-MM`. */
export function monthRange(key = currentMonthKey()) {
  const [year, month] = key.split("-").map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from: `${key}-01`, to: `${key}-${String(last).padStart(2, "0")}` };
}

export function shiftMonthKey(key: string, delta: number) {
  return monthKey(addMonths(`${key}-01`, delta));
}

export type LoanInstallment = {
  number: number;
  dueDate: string;
  amount: number;
  paidAt: number | null;
};

export type FinanceLoan = {
  id: string;
  lender: string;
  principal: number;
  disbursedAt: string;
  installmentCount: number;
  graceMonths: number;
  totalInterestRate: number;
  notes: string;
  installments: LoanInstallment[];
  createdAt: number;
  updatedAt: number;
  createdBy?: string;
};

export type PurchaseAccessory = {
  id: string;
  kind: AccessoryKind;
  label: string;
  qty: number;
  unitCost: number;
};

export type FinancePurchaseOrder = {
  id: string;
  title: string;
  supplier: string;
  orderedAt: string;
  notes: string;
  currency: FinanceCurrency;
  fxRateToCop: number;
  ringQty: Record<string, number>;
  ringCost: Record<string, number>;
  extras: PurchaseAccessory[];
  recordedExpenseIds: string[];
  createdAt: number;
  updatedAt: number;
  createdBy?: string;
};

export type LoanDraft = {
  lender: string;
  principal: number;
  disbursedAt: string;
  installmentCount?: number;
  graceMonths?: number;
  totalInterestRate?: number;
  notes?: string;
};

export function isExpenseCategory(value: unknown): value is ExpenseCategory {
  return typeof value === "string" && /^[a-z0-9-]{1,40}$/.test(value);
}

export function isFinanceCurrency(value: unknown): value is FinanceCurrency {
  return FINANCE_CURRENCIES.includes(value as FinanceCurrency);
}

export function isAccessoryKind(value: unknown): value is AccessoryKind {
  return ACCESSORY_KINDS.includes(value as AccessoryKind);
}

export function todayISO(timeZone = "America/Bogota") {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function monthKey(isoDate: string) {
  return isoDate.slice(0, 7);
}

export function currentMonthKey() {
  return monthKey(todayISO());
}

export function formatMonthTitle(key: string) {
  const [year, month] = key.split("-").map(Number);
  if (!year || !month) return key;
  const label = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("es-CO", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function formatDay(isoDate: string) {
  const [year, month, day] = isoDate.split("-").map(Number);
  if (!year || !month || !day) return isoDate;
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("es-CO", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function addMonths(isoDate: string, months: number) {
  const [year, month, day] = isoDate.split("-").map(Number);
  if (!year || !month || !day) return isoDate;
  const cursor = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(
    Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const nextDay = Math.min(day, last);
  const y = cursor.getUTCFullYear();
  const m = String(cursor.getUTCMonth() + 1).padStart(2, "0");
  const d = String(nextDay).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function asMoney(value: unknown) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100) / 100;
}

export function asCop(value: unknown) {
  return Math.round(asMoney(value));
}

export function ringCostKey(modelId: ModelId, finishId: FinishId) {
  return `${modelId}__${finishId}`;
}

export function ringQtyKey(modelId: ModelId, finishId: FinishId, size: number) {
  return `${modelId}__${finishId}__${size}`;
}

export function loanInterest(principal: number, rate: number) {
  return asCop(principal * rate);
}

export function loanTotalDue(principal: number, rate: number) {
  return asCop(principal) + loanInterest(principal, rate);
}

export function installmentAmounts(total: number, count: number) {
  const safeCount = Math.max(1, Math.round(count));
  const base = Math.floor(asCop(total) / safeCount);
  const leftover = asCop(total) - base * safeCount;
  return Array.from({ length: safeCount }, (_, index) =>
    index === safeCount - 1 ? base + leftover : base,
  );
}

export function buildLoanSchedule(input: {
  principal: number;
  disbursedAt: string;
  installmentCount?: number;
  graceMonths?: number;
  totalInterestRate?: number;
  previous?: LoanInstallment[];
}): LoanInstallment[] {
  const count = Math.max(1, Math.round(input.installmentCount ?? DEFAULT_LOAN_TERMS.installmentCount));
  const grace = Math.max(0, Math.round(input.graceMonths ?? DEFAULT_LOAN_TERMS.graceMonths));
  const rate = input.totalInterestRate ?? DEFAULT_LOAN_TERMS.totalInterestRate;
  const amounts = installmentAmounts(loanTotalDue(input.principal, rate), count);
  const paid = new Map(
    (input.previous ?? [])
      .filter((row) => row.paidAt)
      .map((row) => [row.number, row.paidAt]),
  );
  return amounts.map((amount, index) => ({
    number: index + 1,
    dueDate: addMonths(input.disbursedAt, grace + index),
    amount,
    paidAt: paid.get(index + 1) ?? null,
  }));
}

export function loanPaidTotal(loan: FinanceLoan) {
  return loan.installments.reduce((sum, row) => sum + (row.paidAt ? row.amount : 0), 0);
}

export function loanOutstanding(loan: FinanceLoan) {
  return loanTotalDue(loan.principal, loan.totalInterestRate) - loanPaidTotal(loan);
}

export function loanMonthlyAmount(loan: Pick<FinanceLoan, "principal" | "totalInterestRate" | "installmentCount">) {
  const amounts = installmentAmounts(
    loanTotalDue(loan.principal, loan.totalInterestRate),
    loan.installmentCount,
  );
  return amounts[0] ?? 0;
}

export function dueInstallmentsInMonth(loans: FinanceLoan[], key = currentMonthKey()) {
  return loans.flatMap((loan) =>
    loan.installments
      .filter((row) => monthKey(row.dueDate) === key)
      .map((installment) => ({ loan, installment })),
  );
}

export function nextUnpaidInstallment(loan: FinanceLoan) {
  return loan.installments.find((row) => !row.paidAt) ?? null;
}

export function formatFinanceMoney(value: number, currency: FinanceCurrency = "COP") {
  return new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency,
    maximumFractionDigits: currency === "COP" ? 0 : 2,
  }).format(Number.isFinite(value) ? value : 0);
}

export function toCop(amount: number, currency: FinanceCurrency, fxRateToCop: number) {
  if (currency === "COP") return asCop(amount);
  const rate = fxRateToCop > 0 ? fxRateToCop : 0;
  return asCop(amount * rate);
}

export type PurchaseTotals = {
  ringQty: number;
  ringCost: number;
  coverQty: number;
  coverCost: number;
  chargerQty: number;
  chargerCost: number;
  otherQty: number;
  otherCost: number;
  extrasCost: number;
  total: number;
  totalCop: number;
};

export function purchaseTotals(order: Pick<
  FinancePurchaseOrder,
  "ringQty" | "ringCost" | "extras" | "currency" | "fxRateToCop"
>): PurchaseTotals {
  let ringQty = 0;
  let ringCost = 0;
  for (const product of catalog) {
    for (const finishId of product.finishes) {
      const unit = asMoney(order.ringCost[ringCostKey(product.id, finishId)]);
      for (const size of product.sizes) {
        const qty = Math.max(0, Math.round(asMoney(order.ringQty[ringQtyKey(product.id, finishId, size)])));
        ringQty += qty;
        ringCost += qty * unit;
      }
    }
  }

  const extras = { coverQty: 0, coverCost: 0, chargerQty: 0, chargerCost: 0, otherQty: 0, otherCost: 0 };
  for (const extra of order.extras) {
    const qty = Math.max(0, Math.round(asMoney(extra.qty)));
    const cost = qty * asMoney(extra.unitCost);
    if (extra.kind === "cover") {
      extras.coverQty += qty;
      extras.coverCost += cost;
    } else if (extra.kind === "charger") {
      extras.chargerQty += qty;
      extras.chargerCost += cost;
    } else {
      extras.otherQty += qty;
      extras.otherCost += cost;
    }
  }

  const extrasCost = extras.coverCost + extras.chargerCost + extras.otherCost;
  const total = ringCost + extrasCost;
  return {
    ringQty,
    ringCost,
    ...extras,
    extrasCost,
    total,
    totalCop: toCop(total, order.currency, order.fxRateToCop),
  };
}

export function emptyPurchaseOrder(partial?: Partial<FinancePurchaseOrder>): Omit<
  FinancePurchaseOrder,
  "id" | "createdAt" | "updatedAt" | "createdBy"
> {
  return {
    title: partial?.title ?? "Primer pedido",
    supplier: partial?.supplier ?? "",
    orderedAt: partial?.orderedAt ?? todayISO(),
    notes: partial?.notes ?? "",
    currency: partial?.currency ?? "USD",
    fxRateToCop: partial?.fxRateToCop ?? 4000,
    ringQty: partial?.ringQty ?? {},
    ringCost: partial?.ringCost ?? {},
    extras: partial?.extras ?? [
      { id: "cover", kind: "cover", label: "Forros", qty: 0, unitCost: 0 },
      { id: "charger", kind: "charger", label: "Cargadores", qty: 0, unitCost: 0 },
    ],
    recordedExpenseIds: partial?.recordedExpenseIds ?? [],
  };
}

export function expenseCountsTowardTotal(expense: FinanceExpense) {
  return Boolean(expense.title.trim() || expense.amountCop > 0 || expense.vendor.trim());
}

export function spentByCategory(expenses: FinanceExpense[]) {
  const base: Record<string, number> = Object.fromEntries(
    EXPENSE_CATEGORIES.map((key) => [key, 0]),
  );
  for (const expense of expenses) {
    if (!expenseCountsTowardTotal(expense)) continue;
    base[expense.category] = (base[expense.category] ?? 0) + expense.amountCop;
  }
  return base;
}

export function finishTitle(finishId: FinishId, modelId?: ModelId) {
  if (modelId) return finishLabel(modelId, finishId);
  return finishes[finishId].title;
}

export { catalog, finishes };
