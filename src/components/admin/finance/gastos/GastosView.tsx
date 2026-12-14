"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BrandLoader } from "@/components/brand/BrandLoader";
import {
  BANK_OUTFLOW_METHOD_LABEL,
  BANK_OUTFLOW_STATUS_LABEL,
  bankOutflowStatus,
  categoryLookup,
  formatDay,
  formatFinanceMoney,
  type BankOutflowMethod,
  type BankOutflowStatus,
  type BankOutflowView,
  type FinanceExpense,
  type FinanceLedger,
} from "@/commerce/finance";
import { useAdminAuth } from "../../AdminAuth";
import { ExpenseForm, type ExpenseFormTarget } from "./ExpenseForm";
import { OutflowForm } from "./OutflowForm";
import {
  BANK_OUTFLOW_METHODS,
  BarList,
  Chip,
  METHOD_COLOR,
  monthPeriod,
  periodLabel,
  PeriodPicker,
  Stat,
  type BarRow,
  type Period,
} from "./shared";

type Tab = "gastos" | "salidas";
type PaidFilter = "all" | "outflow" | "none" | "investment";

const STATUS_ORDER: BankOutflowStatus[] = ["unlinked", "partial", "covered"];

function matches(q: string, ...fields: (string | undefined)[]) {
  if (!q) return true;
  const needle = q.toLowerCase();
  return fields.some((field) => field?.toLowerCase().includes(needle));
}

export function GastosView() {
  const { authorizedFetch } = useAdminAuth();
  const [period, setPeriod] = useState<Period>(() => monthPeriod());
  const [ledger, setLedger] = useState<FinanceLedger | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("gastos");
  const [q, setQ] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [paid, setPaid] = useState<PaidFilter>("all");
  const [method, setMethod] = useState<BankOutflowMethod | null>(null);
  const [status, setStatus] = useState<BankOutflowStatus | null>(null);
  const [expenseTarget, setExpenseTarget] = useState<ExpenseFormTarget | null>(null);
  const [outflowEdit, setOutflowEdit] = useState<BankOutflowView | "new" | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await authorizedFetch(`/api/admin/finance/ledger?from=${period.from}&to=${period.to}`);
    const data = (await res.json()) as FinanceLedger & { ok?: boolean; error?: string };
    if (!res.ok || data.ok === false) throw new Error(data.error || "No se pudo abrir.");
    setLedger(data);
    setError("");
  }, [authorizedFetch, period.from, period.to]);

  useEffect(() => {
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch al cambiar el periodo
    setLoading(true);
    load()
      .catch((err) => alive && setError(err instanceof Error ? err.message : "No se pudo abrir."))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [load]);

  const afterSave = useCallback(async () => {
    setExpenseTarget(null);
    setOutflowEdit(null);
    await load().catch((err) => setError(err instanceof Error ? err.message : "No se pudo recargar."));
  }, [load]);

  const expenses = useMemo(() => ledger?.expenses ?? [], [ledger]);
  const outflows = useMemo(() => ledger?.outflows ?? [], [ledger]);
  const categories = useMemo(() => ledger?.categories ?? [], [ledger]);
  const categoryOf = useMemo(() => categoryLookup(categories), [categories]);
  const outflowById = useMemo(
    () => new Map([...outflows, ...(ledger?.referencedOutflows ?? [])].map((row) => [row.id, row])),
    [outflows, ledger],
  );
  const accounts = useMemo(
    () => [...new Set(outflows.map((row) => row.account).filter(Boolean))],
    [outflows],
  );

  /* ─── Totales del periodo ─── */
  const totals = useMemo(() => {
    const spent = expenses.reduce((s, r) => s + r.amountCop, 0);
    const out = outflows.reduce((s, r) => s + r.amountCop, 0);
    const onlyOut = outflows.reduce((s, r) => s + Math.max(0, r.amountCop - r.linkedCop), 0);
    const unbanked = expenses.filter((r) => !r.bankOutflowId);
    return {
      spent,
      out,
      onlyOut,
      onlyOutCount: outflows.filter((r) => r.linkedCop < r.amountCop).length,
      unbanked: unbanked.reduce((s, r) => s + r.amountCop, 0),
      unbankedCount: unbanked.length,
    };
  }, [expenses, outflows]);

  const byCategory: BarRow[] = useMemo(() => {
    const map = new Map<string, BarRow>();
    for (const row of expenses) {
      const def = categoryOf(row.category);
      const item = map.get(def.id) ?? { id: def.id, label: def.label, color: def.color, value: 0, count: 0 };
      item.value += row.amountCop;
      item.count += 1;
      map.set(def.id, item);
    }
    return [...map.values()].sort((a, b) => b.value - a.value);
  }, [expenses, categoryOf]);

  const byMethod: BarRow[] = useMemo(
    () =>
      BANK_OUTFLOW_METHODS.map((id) => {
        const rows = outflows.filter((r) => r.method === id);
        return {
          id,
          label: BANK_OUTFLOW_METHOD_LABEL[id],
          color: METHOD_COLOR[id],
          value: rows.reduce((s, r) => s + r.amountCop, 0),
          count: rows.length,
        };
      }).filter((row) => row.count > 0),
    [outflows],
  );

  const statusCount = useMemo(() => {
    const out: Record<BankOutflowStatus, number> = { unlinked: 0, partial: 0, covered: 0 };
    for (const row of outflows) out[bankOutflowStatus(row)] += 1;
    return out;
  }, [outflows]);

  /* ─── Listas filtradas ─── */
  const expenseRows = expenses.filter(
    (row) =>
      (!category || categoryOf(row.category).id === category) &&
      (paid === "all" ||
        (paid === "outflow"
          ? Boolean(row.bankOutflowId)
          : paid === "investment"
            ? row.paidWithInvestment === true
            : !row.bankOutflowId)) &&
      matches(q, row.title, row.vendor, row.notes, categoryOf(row.category).label),
  );
  const outflowRows = outflows.filter(
    (row) =>
      (!method || row.method === method) &&
      (!status || bankOutflowStatus(row) === status) &&
      matches(q, row.concept, row.beneficiary, row.account, row.reference, row.notes),
  );
  const filtersOn =
    tab === "gastos" ? Boolean(category || paid !== "all" || q) : Boolean(method || status || q);

  function clearFilters() {
    setQ("");
    setCategory(null);
    setPaid("all");
    setMethod(null);
    setStatus(null);
  }

  function toggleSelected(id: string) {
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function stopSelecting() {
    setSelecting(false);
    setSelected(new Set());
  }

  async function markInvestment(value: boolean) {
    if (!selected.size) return;
    setBulkBusy(true);
    try {
      const res = await authorizedFetch("/api/admin/finance/expenses/investment", {
        method: "POST",
        body: JSON.stringify({ ids: [...selected], value }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || data.ok === false) throw new Error(data.error || "No se pudo marcar.");
      stopSelecting();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo marcar.");
    } finally {
      setBulkBusy(false);
    }
  }

  const investmentTotal = expenses.filter((r) => r.paidWithInvestment).reduce((s, r) => s + r.amountCop, 0);

  const outflowForEdit = outflowEdit && outflowEdit !== "new" ? outflowById.get(outflowEdit.id) ?? outflowEdit : null;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-white/35">Gastos</p>
          <h1 className="mt-2 font-display text-4xl tracking-[-0.05em]">Lo que salió, y en qué.</h1>
          <p className="mt-2 max-w-xl text-sm leading-6 text-white/45">
            Una salida de banco es plata que salió de la cuenta. Un gasto es en qué se fue. Pueden ir juntos o
            separados.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href={`/superadmin/gastos/flujo?from=${period.from}&to=${period.to}`}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-white/10 px-5 text-[13px] text-white hover:bg-white/15"
          >
            <svg aria-hidden viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2 11.5 6 7.5l3 3 5-6" />
              <path d="M10.5 4.5H14V8" />
            </svg>
            Flujo de caja
          </Link>
          <button
            type="button"
            onClick={() => setOutflowEdit("new")}
            className="h-10 rounded-full bg-white px-5 text-[13px] text-[#0e0d14]"
          >
            + Salida de banco
          </button>
          <button
            type="button"
            onClick={() => setExpenseTarget({ kind: "new" })}
            className="h-10 rounded-full bg-white/10 px-5 text-[13px] text-white hover:bg-white/15"
          >
            + Gasto
          </button>
        </div>
      </div>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
        <PeriodPicker value={period} onChange={setPeriod} />
        <input
          type="search"
          value={q}
          onChange={(event) => setQ(event.target.value)}
          placeholder="Buscar concepto, proveedor, referencia…"
          className="h-10 w-full rounded-full bg-white/8 px-4 text-[13px] text-white placeholder:text-white/30 sm:w-72"
        />
      </div>

      {error ? <p className="mt-6 text-sm text-red-300">{error}</p> : null}

      {loading && !ledger ? (
        <div className="mt-10 grid min-h-[40vh] place-items-center">
          <BrandLoader label="Abriendo los gastos" />
        </div>
      ) : (
        <div className={`mt-6 frame-in transition-opacity ${loading ? "opacity-50" : ""}`}>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Stat
              label="Gastos"
              value={formatFinanceMoney(totals.spent)}
              hint={`${expenses.length} gasto${expenses.length === 1 ? "" : "s"} · ${periodLabel(period)}${
                investmentTotal ? ` · ${formatFinanceMoney(investmentTotal)} con inversión` : ""
              }`}
            />
            <Stat
              label="Salidas de banco"
              value={formatFinanceMoney(totals.out)}
              hint={`${outflows.length} movimiento${outflows.length === 1 ? "" : "s"} por PSE, transferencia…`}
            />
            <Stat
              label="Solo salida"
              tone="muted"
              value={formatFinanceMoney(totals.onlyOut)}
              hint={
                totals.onlyOutCount
                  ? `${totals.onlyOutCount} salida${totals.onlyOutCount === 1 ? "" : "s"} sin gasto (o con saldo sin clasificar).`
                  : "Todo lo que salió ya está clasificado."
              }
            />
            <Stat
              label="Gasto sin banco"
              tone="muted"
              value={formatFinanceMoney(totals.unbanked)}
              hint={
                totals.unbankedCount
                  ? `${totals.unbankedCount} gasto${totals.unbankedCount === 1 ? "" : "s"} en efectivo, tarjeta o pendientes de vincular.`
                  : "Cada gasto tiene su salida de banco."
              }
            />
          </div>

          <div className="mt-3 grid gap-3 lg:grid-cols-2">
            <section className="rounded-[1.6rem] bg-white/[0.04] p-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-[15px]">Gastos por categoría</h2>
                  <p className="mt-1 text-[12px] text-white/40">Toca una para filtrar la lista.</p>
                </div>
                {category ? (
                  <button type="button" onClick={() => setCategory(null)} className="text-[12px] text-white/45 hover:text-white">
                    Ver todas
                  </button>
                ) : null}
              </div>
              <BarList
                rows={byCategory}
                active={category}
                empty="Sin gastos en este periodo."
                onPick={(id) => {
                  setTab("gastos");
                  setCategory((cur) => (cur === id ? null : id));
                }}
              />
            </section>

            <section className="rounded-[1.6rem] bg-white/[0.04] p-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-[15px]">Salidas por medio</h2>
                  <p className="mt-1 text-[12px] text-white/40">PSE, transferencias y el resto.</p>
                </div>
                {method ? (
                  <button type="button" onClick={() => setMethod(null)} className="text-[12px] text-white/45 hover:text-white">
                    Ver todos
                  </button>
                ) : null}
              </div>
              <BarList
                rows={byMethod}
                active={method}
                empty="Sin salidas de banco en este periodo."
                onPick={(id) => {
                  setTab("salidas");
                  setMethod((cur) => (cur === id ? null : (id as BankOutflowMethod)));
                }}
              />
              {outflows.length ? (
                <div className="mt-4 flex flex-wrap gap-2 border-t border-white/6 pt-4">
                  {STATUS_ORDER.map((id) => (
                    <Chip
                      key={id}
                      active={status === id}
                      label={BANK_OUTFLOW_STATUS_LABEL[id]}
                      count={statusCount[id]}
                      onClick={() => {
                        setTab("salidas");
                        setStatus((cur) => (cur === id ? null : id));
                      }}
                    />
                  ))}
                </div>
              ) : null}
            </section>
          </div>

          {/* ─── Detalle ─── */}
          <div className="mt-10 flex flex-wrap items-center justify-between gap-3">
            <nav className="flex gap-1 rounded-full bg-white/6 p-1">
              {(
                [
                  ["gastos", `Gastos · ${expenses.length}`],
                  ["salidas", `Salidas de banco · ${outflows.length}`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`rounded-full px-4 py-1.5 text-[13px] ${
                    tab === id ? "bg-white text-[#0e0d14]" : "text-white/55 hover:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </nav>
            {filtersOn ? (
              <button type="button" onClick={clearFilters} className="text-[12px] text-white/45 hover:text-white">
                Quitar filtros
              </button>
            ) : null}
          </div>

          {tab === "gastos" ? (
            <>
              <div className="mt-4 flex flex-wrap gap-2">
                <Chip active={paid === "all"} label="Todos" onClick={() => setPaid("all")} />
                <Chip active={paid === "outflow"} label="Con salida de banco" onClick={() => setPaid("outflow")} />
                <Chip active={paid === "none"} label="Sin salida" onClick={() => setPaid("none")} />
                <Chip active={paid === "investment"} label="Con inversión" onClick={() => setPaid("investment")} />
                <span className="mx-1 w-px self-stretch bg-white/10" aria-hidden />
                {byCategory.map((row) => (
                  <Chip
                    key={row.id}
                    active={category === row.id}
                    label={row.label}
                    color={row.color}
                    count={row.count}
                    onClick={() => setCategory((cur) => (cur === row.id ? null : row.id))}
                  />
                ))}
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                {selecting ? (
                  <>
                    <span className="text-[12px] text-white/50">
                      {selected.size} seleccionado{selected.size === 1 ? "" : "s"}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelected(new Set(expenseRows.map((row) => row.id)))}
                      className="h-8 rounded-full px-3 text-[12px] text-white/55 hover:text-white"
                    >
                      Todos en vista
                    </button>
                    <button
                      type="button"
                      disabled={!selected.size || bulkBusy}
                      onClick={() => void markInvestment(true)}
                      className="h-8 rounded-full bg-white px-3 text-[12px] text-[#0e0d14] disabled:opacity-40"
                    >
                      Marcar pagado con inversión
                    </button>
                    <button
                      type="button"
                      disabled={!selected.size || bulkBusy}
                      onClick={() => void markInvestment(false)}
                      className="h-8 rounded-full bg-white/10 px-3 text-[12px] text-white disabled:opacity-40"
                    >
                      Quitar inversión
                    </button>
                    <button
                      type="button"
                      onClick={stopSelecting}
                      className="h-8 rounded-full px-3 text-[12px] text-white/45 hover:text-white"
                    >
                      Cancelar
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSelecting(true)}
                    className="h-8 rounded-full bg-white/8 px-3 text-[12px] text-white/60 hover:text-white"
                  >
                    Seleccionar varios
                  </button>
                )}
              </div>
              <ExpenseList
                selecting={selecting}
                selected={selected}
                onToggle={toggleSelected}
                rows={expenseRows}
                categoryOf={categoryOf}
                outflowById={outflowById}
                onOpen={(expense) => setExpenseTarget({ kind: "edit", expense })}
                onOpenOutflow={(row) => setOutflowEdit(row)}
              />
            </>
          ) : (
            <>
              <div className="mt-4 flex flex-wrap gap-2">
                <Chip active={!method} label="Todos los medios" onClick={() => setMethod(null)} />
                {byMethod.map((row) => (
                  <Chip
                    key={row.id}
                    active={method === row.id}
                    label={row.label}
                    color={row.color}
                    count={row.count}
                    onClick={() => setMethod((cur) => (cur === row.id ? null : (row.id as BankOutflowMethod)))}
                  />
                ))}
                <span className="mx-1 w-px self-stretch bg-white/10" aria-hidden />
                {STATUS_ORDER.map((id) => (
                  <Chip
                    key={id}
                    active={status === id}
                    label={BANK_OUTFLOW_STATUS_LABEL[id]}
                    onClick={() => setStatus((cur) => (cur === id ? null : id))}
                  />
                ))}
              </div>
              <OutflowList rows={outflowRows} onOpen={(row) => setOutflowEdit(row)} />
            </>
          )}
        </div>
      )}

      {expenseTarget ? (
        <ExpenseForm
          key={expenseTarget.kind === "edit" ? expenseTarget.expense.id : expenseTarget.outflow?.id ?? "new"}
          target={expenseTarget}
          categories={categories}
          knownOutflows={[...outflowById.values()]}
          onClose={() => setExpenseTarget(null)}
          onSaved={afterSave}
        />
      ) : null}

      {outflowEdit ? (
        <OutflowForm
          key={outflowForEdit?.id ?? "new"}
          outflow={outflowForEdit}
          categories={categories}
          accounts={accounts}
          linkedExpenses={outflowForEdit ? expenses.filter((row) => row.bankOutflowId === outflowForEdit.id) : []}
          categoryLabel={(id) => categoryOf(id).label}
          onClose={() => setOutflowEdit(null)}
          onSaved={afterSave}
          onAddExpense={(row) => {
            setOutflowEdit(null);
            setExpenseTarget({ kind: "new", outflow: row });
          }}
          onOpenExpense={(expense) => {
            setOutflowEdit(null);
            setExpenseTarget({ kind: "edit", expense });
          }}
        />
      ) : null}
    </div>
  );
}

function Total({ label, value }: { label: string; value: number }) {
  return (
    <p className="mt-4 text-right text-sm text-white/45">
      {label} <span className="tabular-nums text-white/80">{formatFinanceMoney(value)}</span>
    </p>
  );
}

function ExpenseList({
  rows,
  categoryOf,
  outflowById,
  onOpen,
  onOpenOutflow,
  selecting,
  selected,
  onToggle,
}: {
  selecting: boolean;
  selected: Set<string>;
  onToggle: (id: string) => void;
  rows: FinanceExpense[];
  categoryOf: ReturnType<typeof categoryLookup>;
  outflowById: Map<string, BankOutflowView>;
  onOpen: (row: FinanceExpense) => void;
  onOpenOutflow: (row: BankOutflowView) => void;
}) {
  if (!rows.length) {
    return (
      <p className="mt-6 rounded-[1.5rem] bg-white/[0.04] px-5 py-8 text-sm text-white/40">
        No hay gastos con estos filtros.
      </p>
    );
  }
  return (
    <>
      <ul className="mt-6 divide-y divide-white/6 overflow-hidden rounded-[1.5rem] bg-white/[0.04]">
        {rows.map((row) => {
          const def = categoryOf(row.category);
          const outflow = row.bankOutflowId ? outflowById.get(row.bankOutflowId) : undefined;
          return (
            <li
              key={row.id}
              className={`flex items-center gap-3 px-4 py-3.5 hover:bg-white/[0.03] sm:px-5 ${
                selecting && selected.has(row.id) ? "bg-white/[0.06]" : ""
              }`}
            >
              {selecting ? (
                <input
                  type="checkbox"
                  aria-label={`Seleccionar ${row.title || "gasto"}`}
                  checked={selected.has(row.id)}
                  onChange={() => onToggle(row.id)}
                  className="h-4 w-4 shrink-0 accent-white"
                />
              ) : null}
              <button
                type="button"
                onClick={() => (selecting ? onToggle(row.id) : onOpen(row))}
                title={selecting ? undefined : "Editar gasto"}
                className="flex min-w-0 flex-1 items-center gap-3 text-left"
              >
                <span aria-hidden className="h-8 w-1 shrink-0 rounded-full" style={{ background: def.color }} />
                <span className="min-w-0">
                  <span className="block truncate text-[14px]">{row.title || "Sin nombre"}</span>
                  <span className="mt-0.5 block truncate text-[12px] text-white/40">
                    {formatDay(row.date)} · {def.label}
                    {row.vendor ? ` · ${row.vendor}` : ""}
                    {row.attachmentIds.length ? " · 📎" : ""}
                  </span>
                </span>
              </button>
              {row.paidWithInvestment ? (
                <span className="shrink-0 rounded-full bg-[#6a4ce2]/15 px-2.5 py-1 text-[11px] text-[#6a4ce2]">Inversión</span>
              ) : null}
              {outflow ? (
                <button
                  type="button"
                  onClick={() => onOpenOutflow(outflow)}
                  title={`${outflow.concept} · ${formatFinanceMoney(outflow.amountCop)}`}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/8 px-2.5 py-1 text-[11px] text-white/60 hover:text-white"
                >
                  <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: METHOD_COLOR[outflow.method] }} />
                  {BANK_OUTFLOW_METHOD_LABEL[outflow.method]}
                </button>
              ) : row.bankOutflowId ? (
                <span className="shrink-0 text-[11px] text-white/35">Banco</span>
              ) : (
                <span className="hidden shrink-0 text-[11px] text-white/30 sm:inline">Sin salida</span>
              )}
              <span className="shrink-0 text-right font-display sm:w-28 text-lg tabular-nums tracking-[-0.03em]">
                {formatFinanceMoney(row.amountCop)}
              </span>
              {!selecting ? (
                <button
                  type="button"
                  onClick={() => onOpen(row)}
                  aria-label={`Editar ${row.title || "gasto"}`}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/35 hover:bg-white/10 hover:text-white"
                >
                  <svg aria-hidden viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
                    <path d="M10.5 2.5 13.5 5.5 5.5 13.5H2.5V10.5Z" />
                  </svg>
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      <Total label={`${rows.length} en vista ·`} value={rows.reduce((s, r) => s + r.amountCop, 0)} />
    </>
  );
}

function OutflowList({ rows, onOpen }: { rows: BankOutflowView[]; onOpen: (row: BankOutflowView) => void }) {
  if (!rows.length) {
    return (
      <p className="mt-6 rounded-[1.5rem] bg-white/[0.04] px-5 py-8 text-sm text-white/40">
        No hay salidas de banco con estos filtros.
      </p>
    );
  }
  return (
    <>
      <ul className="mt-6 divide-y divide-white/6 overflow-hidden rounded-[1.5rem] bg-white/[0.04]">
        {rows.map((row) => {
          const st = bankOutflowStatus(row);
          return (
            <li key={row.id}>
              <button
                type="button"
                onClick={() => onOpen(row)}
                className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-white/[0.03] sm:px-5"
              >
                <span aria-hidden className="h-8 w-1 shrink-0 rounded-full" style={{ background: METHOD_COLOR[row.method] }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px]">{row.concept}</span>
                  <span className="mt-0.5 block truncate text-[12px] text-white/40">
                    {formatDay(row.date)} · {BANK_OUTFLOW_METHOD_LABEL[row.method]}
                    {row.beneficiary ? ` · ${row.beneficiary}` : ""}
                    {row.account ? ` · ${row.account}` : ""}
                    {row.reference ? ` · Ref ${row.reference}` : ""}
                  </span>
                </span>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] ${
                    st === "covered" ? "bg-white/12 text-white/80" : st === "partial" ? "bg-white/8 text-white/60" : "text-white/35"
                  }`}
                  title={`Gastos vinculados: ${formatFinanceMoney(row.linkedCop)}`}
                >
                  {st === "partial" ? (
                    <>
                      <span className="sm:hidden">Parcial</span>
                      <span className="hidden sm:inline">Gasto {formatFinanceMoney(row.linkedCop)}</span>
                    </>
                  ) : (
                    BANK_OUTFLOW_STATUS_LABEL[st]
                  )}
                </span>
                <span className="shrink-0 text-right font-display sm:w-28 text-lg tabular-nums tracking-[-0.03em]">
                  {formatFinanceMoney(row.amountCop)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <Total label={`${rows.length} en vista ·`} value={rows.reduce((s, r) => s + r.amountCop, 0)} />
    </>
  );
}
