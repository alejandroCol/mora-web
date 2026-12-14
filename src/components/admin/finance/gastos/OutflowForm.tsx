"use client";

import { useState } from "react";
import {
  BANK_OUTFLOW_METHOD_LABEL,
  FALLBACK_EXPENSE_CATEGORY,
  formatFinanceMoney,
  todayISO,
  type BankOutflowMethod,
  type BankOutflowView,
  type ExpenseCategoryDef,
  type FinanceExpense,
} from "@/commerce/finance";
import { useAdminAuth } from "../../AdminAuth";
import {
  BANK_OUTFLOW_METHODS,
  CopInput,
  errorText,
  fieldClass,
  labelClass,
  METHOD_COLOR,
  Modal,
} from "./shared";

type Draft = {
  date: string;
  amountCop: number;
  method: BankOutflowMethod;
  concept: string;
  beneficiary: string;
  account: string;
  reference: string;
  notes: string;
  asExpense: boolean;
  category: string;
  paidWithInvestment: boolean;
};

function draftFrom(row?: BankOutflowView, lastAccount = ""): Draft {
  return {
    date: row?.date ?? todayISO(),
    amountCop: row?.amountCop ?? 0,
    method: row?.method ?? "pse",
    concept: row?.concept ?? "",
    beneficiary: row?.beneficiary ?? "",
    account: row?.account ?? lastAccount,
    reference: row?.reference ?? "",
    notes: row?.notes ?? "",
    asExpense: false,
    category: FALLBACK_EXPENSE_CATEGORY,
    paidWithInvestment: false,
  };
}

export function OutflowForm({
  outflow,
  categories,
  accounts,
  linkedExpenses,
  categoryLabel,
  onClose,
  onSaved,
  onAddExpense,
  onOpenExpense,
}: {
  outflow: BankOutflowView | null;
  categories: ExpenseCategoryDef[];
  /** Cuentas de origen ya usadas: se sugieren al escribir. */
  accounts: string[];
  linkedExpenses: FinanceExpense[];
  categoryLabel: (id: string) => string;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
  /** Abre el formulario de gasto ya vinculado a esta salida, con el saldo libre. */
  onAddExpense: (outflow: BankOutflowView) => void;
  onOpenExpense: (expense: FinanceExpense) => void;
}) {
  const { authorizedFetch } = useAdminAuth();
  const [draft, setDraft] = useState<Draft>(() => draftFrom(outflow ?? undefined, accounts[0] ?? ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isNew = !outflow;
  const active = categories.filter((row) => !row.archived);
  const free = outflow ? Math.max(0, outflow.amountCop - outflow.linkedCop) : 0;
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  async function call(url: string, init: RequestInit) {
    const res = await authorizedFetch(url, init);
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok || data.ok === false) throw new Error(data.error || "No se pudo guardar.");
  }

  async function save() {
    if (!draft.amountCop) return setError("Pon el valor que salió del banco.");
    if (!draft.concept.trim()) return setError("Escribe el concepto.");
    setBusy(true);
    setError("");
    try {
      const body = {
        date: draft.date,
        amountCop: draft.amountCop,
        method: draft.method,
        concept: draft.concept.trim(),
        beneficiary: draft.beneficiary.trim(),
        account: draft.account.trim(),
        reference: draft.reference.trim(),
        notes: draft.notes,
        asExpense:
          isNew && draft.asExpense
            ? { category: draft.category, paidWithInvestment: draft.paidWithInvestment }
            : null,
      };
      await call(isNew ? "/api/admin/finance/outflows" : `/api/admin/finance/outflows/${outflow.id}`, {
        method: isNew ? "POST" : "PATCH",
        body: JSON.stringify(body),
      });
      await onSaved();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  async function remove(withExpenses: boolean) {
    if (!outflow) return;
    const msg = withExpenses
      ? `¿Borrar la salida y sus ${linkedExpenses.length} gasto(s)? No se puede deshacer.`
      : linkedExpenses.length
        ? "¿Borrar la salida? Sus gastos quedan, pero sin salida de banco."
        : "¿Borrar esta salida de banco?";
    if (!window.confirm(msg)) return;
    setBusy(true);
    try {
      await call(`/api/admin/finance/outflows/${outflow.id}${withExpenses ? "?withExpenses=1" : ""}`, {
        method: "DELETE",
      });
      await onSaved();
    } catch (err) {
      setError(errorText(err, "No se pudo borrar."));
      setBusy(false);
    }
  }

  return (
    <Modal kicker="Salida de banco" title={isNew ? "Registrar salida" : "Editar salida"} onClose={() => !busy && onClose()}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="mt-6">
          <p className={labelClass}>Medio</p>
          <div className="mt-2 grid grid-cols-4 gap-1 rounded-2xl bg-white/6 p-1">
            {BANK_OUTFLOW_METHODS.map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={draft.method === id}
                onClick={() => set("method", id)}
                className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-xl text-[12px] ${
                  draft.method === id ? "bg-white text-[#0e0d14]" : "text-white/60 hover:text-white"
                }`}
              >
                <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: METHOD_COLOR[id] }} />
                {BANK_OUTFLOW_METHOD_LABEL[id]}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className={labelClass}>
            Valor
            <CopInput value={draft.amountCop} onChange={(v) => set("amountCop", v)} ariaLabel="Valor en pesos" autoFocus={isNew} />
          </label>
          <label className={labelClass}>
            Fecha
            <input
              type="date"
              required
              value={draft.date}
              onChange={(event) => set("date", event.target.value)}
              className={`mt-2 ${fieldClass}`}
            />
          </label>
        </div>

        <label className={`mt-4 ${labelClass}`}>
          Concepto
          <input
            required
            value={draft.concept}
            placeholder="Pago proveedor, arriendo, nómina…"
            onChange={(event) => set("concept", event.target.value)}
            className={`mt-2 ${fieldClass}`}
          />
        </label>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className={labelClass}>
            A quién
            <input
              value={draft.beneficiary}
              placeholder="Beneficiario"
              onChange={(event) => set("beneficiary", event.target.value)}
              className={`mt-2 ${fieldClass}`}
            />
          </label>
          <label className={labelClass}>
            Cuenta de origen
            <input
              list="mora-bank-accounts"
              value={draft.account}
              placeholder="Bancolombia ahorros…"
              onChange={(event) => set("account", event.target.value)}
              className={`mt-2 ${fieldClass}`}
            />
            <datalist id="mora-bank-accounts">
              {accounts.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className={labelClass}>
            {draft.method === "pse" ? "CUS / referencia" : "Referencia"}
            <input
              value={draft.reference}
              placeholder="Opcional"
              onChange={(event) => set("reference", event.target.value)}
              className={`mt-2 ${fieldClass}`}
            />
          </label>
          <label className={labelClass}>
            Nota
            <input
              value={draft.notes}
              placeholder="Opcional"
              onChange={(event) => set("notes", event.target.value)}
              className={`mt-2 ${fieldClass}`}
            />
          </label>
        </div>

        {isNew ? (
          <div className={`mt-5 rounded-2xl p-4 ${draft.asExpense ? "bg-white/[0.07]" : "bg-white/[0.03]"}`}>
            <label className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={draft.asExpense}
                onChange={(event) => set("asExpense", event.target.checked)}
                className="mt-0.5 h-4 w-4 accent-white"
              />
              <span>
                <span className="block text-[14px]">Registrar también como gasto</span>
                <span className="mt-0.5 block text-[12px] leading-5 text-white/40">
                  Si no lo marcas queda solo como salida de banco (un traslado, un abono, algo que aún no clasificas).
                  Luego puedes vincularle gastos.
                </span>
              </span>
            </label>
            {draft.asExpense ? (
              <label className={`mt-4 ${labelClass}`}>
                Categoría del gasto
                <select
                  value={draft.category}
                  onChange={(event) => set("category", event.target.value)}
                  className={`mt-2 ${fieldClass}`}
                >
                  {active.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {draft.asExpense ? (
              <label className="mt-4 flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={draft.paidWithInvestment}
                  onChange={(event) => set("paidWithInvestment", event.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-white"
                />
                <span>
                  <span className="block text-[14px]">Pagado con inversión</span>
                  <span className="mt-0.5 block text-[12px] leading-5 text-white/40">
                    No resta en el flujo de caja.
                  </span>
                </span>
              </label>
            ) : null}
          </div>
        ) : (
          <section className="mt-5 rounded-2xl bg-white/[0.04] p-4">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-[14px]">Gastos de esta salida</p>
              <p className="text-[12px] text-white/45 tabular-nums">
                {formatFinanceMoney(outflow.linkedCop)} de {formatFinanceMoney(outflow.amountCop)}
              </p>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/8">
              <div
                className="h-full rounded-full bg-white/70"
                style={{ width: `${outflow.amountCop ? Math.min(100, (outflow.linkedCop / outflow.amountCop) * 100) : 0}%` }}
              />
            </div>
            {linkedExpenses.length ? (
              <ul className="mt-3 space-y-1">
                {linkedExpenses.map((row) => (
                  <li key={row.id}>
                    <button
                      type="button"
                      onClick={() => onOpenExpense(row)}
                      className="flex w-full items-baseline justify-between gap-3 rounded-xl px-2 py-1.5 text-left text-[13px] hover:bg-white/[0.05]"
                    >
                      <span className="truncate">
                        {row.title || "Sin nombre"} <span className="text-white/35">· {categoryLabel(row.category)}</span>
                      </span>
                      <span className="shrink-0 tabular-nums text-white/60">{formatFinanceMoney(row.amountCop)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-[12px] text-white/40">Por ahora es solo salida: no hay gastos vinculados.</p>
            )}
            {free > 0 ? (
              <button
                type="button"
                onClick={() => onAddExpense(outflow)}
                className="mt-3 h-9 rounded-full bg-white/10 px-4 text-[12px] text-white hover:bg-white/15"
              >
                + Registrar gasto con los {formatFinanceMoney(free)} libres
              </button>
            ) : null}
          </section>
        )}

        {error ? <p className="mt-4 text-sm text-red-300">{error}</p> : null}

        <button
          type="submit"
          disabled={busy}
          className="mt-6 h-11 w-full rounded-full bg-white text-[13px] text-[#16141f] disabled:opacity-40"
        >
          {busy ? "Guardando…" : isNew ? (draft.asExpense ? "Guardar salida y gasto" : "Guardar salida") : "Guardar cambios"}
        </button>

        {!isNew ? (
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void remove(false)}
              className="h-9 rounded-full px-3 text-[12px] text-white/40 hover:text-red-200"
            >
              {linkedExpenses.length ? "Borrar solo la salida" : "Borrar salida"}
            </button>
            {linkedExpenses.length ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void remove(true)}
                className="h-9 rounded-full px-3 text-[12px] text-white/40 hover:text-red-200"
              >
                Borrar salida y sus gastos
              </button>
            ) : null}
          </div>
        ) : null}
      </form>
    </Modal>
  );
}
