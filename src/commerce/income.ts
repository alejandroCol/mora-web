import { formatDay, isIsoDate } from "@/commerce/finance";

/** Addi deposita el desembolso y el banco puede asentarlo al día siguiente o tras un festivo. */
export const ADDI_BANK_WINDOW_DAYS = 5;
/** El neto de Addi trae centavos; el banco lo redondea al peso. */
export const AMOUNT_TOLERANCE_COP = 2;

export const BANK_INFLOW_SOURCES = ["addi", "bold", "transfer", "cash", "other"] as const;
export type BankInflowSource = (typeof BANK_INFLOW_SOURCES)[number];

export const BANK_INFLOW_SOURCE_LABEL: Record<BankInflowSource, string> = {
  addi: "Addi",
  bold: "Bold",
  transfer: "Transferencia",
  cash: "Efectivo",
  other: "Otro",
};

export function isBankInflowSource(value: unknown): value is BankInflowSource {
  return BANK_INFLOW_SOURCES.includes(value as BankInflowSource);
}

/** Movimiento que entró a la cuenta. */
export type BankInflow = {
  id: string;
  date: string;
  amountCop: number;
  source: BankInflowSource;
  concept: string;
  counterparty: string;
  reference: string;
  notes: string;
  addiPayoutIds: string[];
  matched: boolean;
  /** Cae dentro del periodo que se está mirando. Los pendientes de otros días también viajan en la lista. */
  inRange: boolean;
  createdAt: number;
  updatedAt: number;
};

/** Un desembolso de Addi: lo que el reporte dice que debe caer al banco. */
export type AddiPayout = {
  id: string;
  payDate: string;
  grossCop: number;
  feeCop: number;
  taxCop: number;
  netCop: number;
  lineCount: number;
  saleFrom: string;
  saleTo: string;
  fileName: string;
  inflowId: string;
  matched: boolean;
  inRange: boolean;
  createdAt: number;
  updatedAt: number;
};

/** Una venta dentro del desembolso. */
export type AddiLine = {
  id: string;
  payoutId: string;
  status: string;
  creditId: string;
  document: string;
  orderRef: string;
  saleDate: string;
  payDate: string;
  grossCop: number;
  feeCop: number;
  taxCop: number;
  netCop: number;
  installments: number;
};

export type IncomeBoard = {
  range: { from: string; to: string };
  today: string;
  inflows: BankInflow[];
  payouts: AddiPayout[];
  /** Todo lo registrado, sin filtro de fechas: entradas − salidas de banco. */
  balance: { inCop: number; outCop: number; netCop: number };
  /** Salidas de banco del periodo. */
  periodOutCop: number;
};

export type MatchSuggestion = {
  inflowId: string;
  payoutIds: string[];
  amountCop: number;
  /** Cuadra en valor y fecha, y no hay otro candidato igual. */
  confident: boolean;
};

export type StatementDraft = {
  date: string;
  concept: string;
  amountCop: number;
  reference: string;
  source: BankInflowSource;
};

export function calendarDays(from: string, to: string) {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 9999;
  return Math.round((end - start) / 86_400_000);
}

export function amountsClose(a: number, b: number, slack = AMOUNT_TOLERANCE_COP) {
  return Math.abs(Math.round(a) - Math.round(b)) <= slack;
}

/** Pesos colombianos desde un Excel: 606279.1, 606.279, $1.818.837, -61110. */
export function parseCopAmount(raw: string) {
  const text = raw.trim();
  if (!text) return 0;
  const neg = text.startsWith("-") || /^\(.*\)$/.test(text);
  let t = text.replace(/[^\d,.-]/g, "");
  if (!t || t === "-" || t === "." || t === ",") return 0;
  const lastComma = t.lastIndexOf(",");
  const lastDot = t.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    if (lastComma > lastDot) t = t.replace(/\./g, "").replace(",", ".");
    else t = t.replace(/,/g, "");
  } else if (lastComma >= 0) {
    const frac = t.length - lastComma - 1;
    t = frac > 0 && frac <= 2 ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  } else if (lastDot >= 0) {
    const parts = t.split(".");
    const frac = t.length - lastDot - 1;
    if (parts.length > 2 || (frac === 3 && /^\d{1,3}(\.\d{3})+$/.test(t))) t = t.replace(/\./g, "");
  }
  const n = Number(t);
  if (!Number.isFinite(n)) return 0;
  const rounded = Math.round(Math.abs(n));
  return neg ? -rounded : rounded;
}

/** `2026-12-09`, `9/12/2026` o el serial de Excel. */
export function parseLooseDate(raw: string) {
  const text = raw.trim();
  if (!text) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  if (/^\d+(\.\d+)?$/.test(text)) {
    const serial = Number(text);
    if (serial >= 20_000 && serial <= 80_000) {
      const ms = Date.UTC(1899, 11, 30) + Math.round(serial) * 86_400_000;
      const iso = new Date(ms).toISOString().slice(0, 10);
      return isIsoDate(iso) ? iso : "";
    }
  }
  const dmy = text.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})/);
  if (!dmy) return "";
  const day = dmy[1].padStart(2, "0");
  const month = dmy[2].padStart(2, "0");
  let year = dmy[3];
  if (year.length === 2) year = `${Number(year) > 50 ? "19" : "20"}${year}`;
  const iso = `${year}-${month}-${day}`;
  return isIsoDate(iso) ? iso : "";
}

export function guessInflowSource(concept: string): BankInflowSource {
  const text = concept.toLowerCase();
  if (text.includes("addi")) return "addi";
  if (/\bbold\b|wompi|payu/.test(text)) return "bold";
  if (text.includes("transfer")) return "transfer";
  if (text.includes("efectivo")) return "cash";
  return "other";
}

export type AddiTiming = "matched" | "waiting" | "late";

export function addiTiming(payout: Pick<AddiPayout, "matched" | "payDate">, today: string): AddiTiming {
  if (payout.matched) return "matched";
  return payout.payDate > today ? "waiting" : "late";
}

export function addiTimingLabel(payout: Pick<AddiPayout, "matched" | "payDate">, today: string) {
  const timing = addiTiming(payout, today);
  if (timing === "matched") return "En el banco";
  if (timing === "waiting") return `Llega ${formatDay(payout.payDate)}`;
  return "Falta en el banco";
}

function canSuggest(inflow: Pick<BankInflow, "matched" | "source">) {
  return !inflow.matched && inflow.source !== "bold" && inflow.source !== "cash";
}

function nearPayDate(inflowDate: string, payDate: string) {
  return Math.abs(calendarDays(payDate, inflowDate)) <= ADDI_BANK_WINDOW_DAYS;
}

/**
 * Parejas obvias primero (un solo candidato). Si hay varios del mismo valor,
 * se proponen en orden de fecha para unirlos de un toque, marcados para revisar.
 */
export function suggestMatches(inflows: BankInflow[], payouts: AddiPayout[]): MatchSuggestion[] {
  const freeIn = inflows.filter(canSuggest);
  const freeP = payouts.filter((row) => !row.matched && row.netCop > 0);
  const usedIn = new Set<string>();
  const usedP = new Set<string>();
  const out: MatchSuggestion[] = [];

  for (const payout of freeP) {
    const hits = freeIn.filter(
      (row) => !usedIn.has(row.id) && amountsClose(row.amountCop, payout.netCop) && nearPayDate(row.date, payout.payDate),
    );
    if (hits.length !== 1) continue;
    const rivals = freeP.filter(
      (row) =>
        row.id !== payout.id &&
        !usedP.has(row.id) &&
        amountsClose(row.netCop, payout.netCop) &&
        nearPayDate(hits[0].date, row.payDate),
    );
    if (rivals.length) continue;
    usedIn.add(hits[0].id);
    usedP.add(payout.id);
    out.push({ inflowId: hits[0].id, payoutIds: [payout.id], amountCop: payout.netCop, confident: true });
  }

  const byDate = new Map<string, AddiPayout[]>();
  for (const payout of freeP) {
    if (usedP.has(payout.id)) continue;
    const list = byDate.get(payout.payDate) ?? [];
    list.push(payout);
    byDate.set(payout.payDate, list);
  }
  for (const [payDate, group] of byDate) {
    if (group.length < 2) continue;
    const sum = group.reduce((total, row) => total + row.netCop, 0);
    const slack = Math.max(AMOUNT_TOLERANCE_COP, group.length);
    const hits = freeIn.filter(
      (row) => !usedIn.has(row.id) && amountsClose(row.amountCop, sum, slack) && nearPayDate(row.date, payDate),
    );
    if (hits.length !== 1) continue;
    usedIn.add(hits[0].id);
    for (const row of group) usedP.add(row.id);
    out.push({
      inflowId: hits[0].id,
      payoutIds: group.map((row) => row.id),
      amountCop: sum,
      confident: true,
    });
  }

  const leftP = freeP.filter((row) => !usedP.has(row.id)).sort((a, b) => a.payDate.localeCompare(b.payDate));
  const leftIn = freeIn.filter((row) => !usedIn.has(row.id)).sort((a, b) => a.date.localeCompare(b.date));
  const taken = new Set<string>();
  for (const payout of leftP) {
    const hit = leftIn.find(
      (row) => !taken.has(row.id) && amountsClose(row.amountCop, payout.netCop) && nearPayDate(row.date, payout.payDate),
    );
    if (!hit) continue;
    taken.add(hit.id);
    out.push({ inflowId: hit.id, payoutIds: [payout.id], amountCop: payout.netCop, confident: false });
  }
  return out;
}
