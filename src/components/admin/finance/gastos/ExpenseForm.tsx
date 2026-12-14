"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  BANK_OUTFLOW_METHOD_LABEL,
  FALLBACK_EXPENSE_CATEGORY,
  formatDay,
  formatFinanceMoney,
  todayISO,
  type BankOutflowView,
  type ExpenseCategoryDef,
  type FinanceExpense,
} from "@/commerce/finance";
import { useAdminAuth } from "../../AdminAuth";
import { fileForUpload } from "../upload";
import { CopInput, errorText, fieldClass, labelClass, Modal } from "./shared";

type Draft = {
  date: string;
  category: string;
  title: string;
  vendor: string;
  amountCop: number;
  notes: string;
  bankOutflowId: string;
  paidWithInvestment: boolean;
  file: File | null;
};

export type ExpenseFormTarget =
  | { kind: "edit"; expense: FinanceExpense }
  | { kind: "new"; outflow?: BankOutflowView };

function initialDraft(target: ExpenseFormTarget): Draft {
  if (target.kind === "edit") {
    const e = target.expense;
    return {
      date: e.date,
      category: e.category,
      title: e.title,
      vendor: e.vendor,
      amountCop: e.amountCop,
      notes: e.notes,
      bankOutflowId: e.bankOutflowId ?? "",
      paidWithInvestment: e.paidWithInvestment === true,
      file: null,
    };
  }
  const o = target.outflow;
  return {
    date: o?.date ?? todayISO(),
    category: FALLBACK_EXPENSE_CATEGORY,
    title: o && o.linkedCop === 0 ? o.concept : "",
    vendor: o?.beneficiary ?? "",
    amountCop: o ? Math.max(0, o.amountCop - o.linkedCop) : 0,
    notes: "",
    bankOutflowId: o?.id ?? "",
    paidWithInvestment: false,
    file: null,
  };
}

function outflowLabel(row: BankOutflowView, ownAmount: number) {
  const free = row.amountCop - row.linkedCop + ownAmount;
  return `${formatDay(row.date)} · ${BANK_OUTFLOW_METHOD_LABEL[row.method]} · ${row.concept} — ${formatFinanceMoney(free)} libres de ${formatFinanceMoney(row.amountCop)}`;
}

export function ExpenseForm({
  target,
  categories,
  knownOutflows,
  onClose,
  onSaved,
}: {
  target: ExpenseFormTarget;
  categories: ExpenseCategoryDef[];
  /** Salidas ya cargadas en la vista (incluye la del gasto si está fuera del rango). */
  knownOutflows: BankOutflowView[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const { authorizedFetch } = useAdminAuth();
  const [draft, setDraft] = useState<Draft>(() => initialDraft(target));
  const [paid, setPaid] = useState<"none" | "outflow">(() => (initialDraft(target).bankOutflowId ? "outflow" : "none"));
  const [open, setOpen] = useState<BankOutflowView[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const editing = target.kind === "edit" ? target.expense : null;
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  // Salidas con saldo libre (últimos meses), cargadas solo cuando hace falta elegir una.
  useEffect(() => {
    if (paid !== "outflow" || open) return;
    let alive = true;
    void authorizedFetch("/api/admin/finance/outflows/open")
      .then((res) => res.json())
      .then((data: { outflows?: BankOutflowView[] }) => {
        if (alive) setOpen(data.outflows ?? []);
      })
      .catch(() => alive && setOpen([]));
    return () => {
      alive = false;
    };
  }, [paid, open, authorizedFetch]);

  const options = (() => {
    const map = new Map<string, BankOutflowView>();
    for (const row of open ?? []) map.set(row.id, row);
    // La salida actual (o la que viene preseleccionada) siempre aparece aunque esté llena.
    for (const row of knownOutflows) if (row.id === draft.bankOutflowId) map.set(row.id, row);
    if (target.kind === "new" && target.outflow) map.set(target.outflow.id, target.outflow);
    return [...map.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
  })();
  // Lo que este mismo gasto ya ocupa en su salida no cuenta contra el saldo libre.
  const ownIn = (id: string) => (editing && editing.bankOutflowId === id ? editing.amountCop : 0);
  const selected = options.find((row) => row.id === draft.bankOutflowId);
  const selectedFree = selected ? selected.amountCop - selected.linkedCop + ownIn(selected.id) : 0;
  const active = categories.filter((row) => !row.archived || row.id === draft.category);

  async function call(url: string, init: RequestInit) {
    const res = await authorizedFetch(url, init);
    const data = (await res.json()) as { ok?: boolean; error?: string; expense?: FinanceExpense };
    if (!res.ok || data.ok === false) throw new Error(data.error || "No se pudo guardar.");
    return data;
  }

  async function save() {
    if (!draft.title.trim()) return setError("Ponle un nombre al gasto.");
    if (!draft.amountCop) return setError("Pon el valor en pesos.");
    if (paid === "outflow" && !draft.bankOutflowId) return setError("Elige la salida de banco.");
    if (paid === "outflow" && selected && draft.amountCop > selectedFree) {
      return setError(`La salida solo tiene ${formatFinanceMoney(selectedFree)} libres.`);
    }
    setBusy(true);
    setError("");
    try {
      const body = {
        date: draft.date,
        category: draft.category,
        title: draft.title.trim(),
        vendor: draft.vendor.trim(),
        amountCop: draft.amountCop,
        notes: draft.notes,
        bankOutflowId: paid === "outflow" ? draft.bankOutflowId : null,
        paidWithInvestment: draft.paidWithInvestment,
      };
      const data = await call(
        editing ? `/api/admin/finance/expenses/${editing.id}?lean=1` : "/api/admin/finance/expenses?lean=1",
        { method: editing ? "PATCH" : "POST", body: JSON.stringify(body) },
      );
      const id = editing?.id ?? data.expense?.id;
      if (draft.file && id) {
        const form = new FormData();
        form.append("file", await fileForUpload(draft.file));
        form.append("expenseId", id);
        await call("/api/admin/finance/files", { method: "POST", body: form });
      }
      await onSaved();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  async function remove() {
    if (!editing || !window.confirm("¿Borrar este gasto? La salida de banco, si tiene, se queda.")) return;
    setBusy(true);
    try {
      await call(`/api/admin/finance/expenses/${editing.id}?lean=1`, { method: "DELETE" });
      await onSaved();
    } catch (err) {
      setError(errorText(err, "No se pudo borrar."));
      setBusy(false);
    }
  }

  return (
    <Modal kicker="Gasto" title={editing ? "Editar gasto" : "Registrar gasto"} onClose={() => !busy && onClose()}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <label className={labelClass}>
            Valor
            <CopInput value={draft.amountCop} onChange={(v) => set("amountCop", v)} ariaLabel="Valor en pesos" autoFocus={!editing} />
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
          Categoría
          <select value={draft.category} onChange={(event) => set("category", event.target.value)} className={`mt-2 ${fieldClass}`}>
            {active.map((row) => (
              <option key={row.id} value={row.id}>
                {row.label}
              </option>
            ))}
          </select>
          <Link href="/superadmin/ajustes#categorias" className="mt-1.5 inline-block normal-case tracking-normal text-white/35 hover:text-white">
            + Crear o editar categorías
          </Link>
        </label>

        <label className={`mt-4 ${labelClass}`}>
          Qué
          <input
            required
            value={draft.title}
            placeholder="Arriendo, flete, pauta de Meta…"
            onChange={(event) => set("title", event.target.value)}
            className={`mt-2 ${fieldClass}`}
          />
        </label>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className={labelClass}>
            A quién
            <input
              value={draft.vendor}
              placeholder="Proveedor"
              onChange={(event) => set("vendor", event.target.value)}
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

        <fieldset className="mt-5 rounded-2xl bg-white/[0.04] p-4">
          <legend className="sr-only">Cómo se pagó</legend>
          <p className="text-[14px]">¿Salió del banco?</p>
          <div className="mt-3 grid grid-cols-2 gap-1 rounded-2xl bg-white/6 p-1">
            {(
              [
                ["none", "No / aún no"],
                ["outflow", "Sí, de una salida"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={paid === id}
                onClick={() => setPaid(id)}
                className={`h-9 rounded-xl text-[12px] ${paid === id ? "bg-white text-[#0e0d14]" : "text-white/60 hover:text-white"}`}
              >
                {label}
              </button>
            ))}
          </div>
          {paid === "outflow" ? (
            <div className="mt-3">
              {open === null ? (
                <p className="text-[12px] text-white/40">Buscando salidas con saldo…</p>
              ) : options.length === 0 ? (
                <p className="text-[12px] leading-5 text-white/40">
                  No hay salidas de banco con saldo libre en los últimos seis meses. Registra primero la salida.
                </p>
              ) : (
                <select
                  aria-label="Salida de banco"
                  value={draft.bankOutflowId}
                  onChange={(event) => set("bankOutflowId", event.target.value)}
                  className={fieldClass}
                >
                  <option value="">Elige la salida…</option>
                  {options.map((row) => (
                    <option key={row.id} value={row.id}>
                      {outflowLabel(row, ownIn(row.id))}
                    </option>
                  ))}
                </select>
              )}
              {selected ? (
                <p className="mt-2 text-[12px] text-white/40">
                  {selected.beneficiary ? `${selected.beneficiary} · ` : ""}
                  {selected.account || "Cuenta sin nombre"}
                  {selected.reference ? ` · Ref ${selected.reference}` : ""}
                </p>
              ) : null}
            </div>
          ) : (
            <p className="mt-3 text-[12px] leading-5 text-white/40">
              Queda como gasto sin salida de banco (efectivo, tarjeta de crédito o pendiente). Lo puedes vincular después.
            </p>
          )}
        </fieldset>

        <label className={`mt-4 flex cursor-pointer items-start gap-3 rounded-2xl p-4 ${draft.paidWithInvestment ? "bg-white/[0.07]" : "bg-white/[0.03]"}`}>
          <input
            type="checkbox"
            checked={draft.paidWithInvestment}
            onChange={(event) => set("paidWithInvestment", event.target.checked)}
            className="mt-0.5 h-4 w-4 accent-white"
          />
          <span>
            <span className="block text-[14px]">Pagado con inversión</span>
            <span className="mt-0.5 block text-[12px] leading-5 text-white/40">
              Plata de socios o capital, no de la caja del negocio. Sigue siendo gasto, pero no resta en el flujo de caja.
            </span>
          </span>
        </label>

        <label className={`mt-4 ${labelClass}`}>
          Factura o soporte
          <input
            type="file"
            accept="image/*,.pdf,application/pdf"
            onChange={(event) => set("file", event.target.files?.[0] ?? null)}
            className="mt-2 block w-full text-[13px] normal-case tracking-normal text-white/70 file:mr-3 file:h-9 file:rounded-full file:border-0 file:bg-white/10 file:px-4 file:text-[12px] file:text-white"
          />
          {editing?.attachmentIds.length ? (
            <span className="mt-2 block normal-case tracking-normal text-white/35">
              Ya tiene {editing.attachmentIds.length} soporte{editing.attachmentIds.length === 1 ? "" : "s"}.
            </span>
          ) : null}
        </label>

        {error ? <p className="mt-4 text-sm text-red-300">{error}</p> : null}

        <button
          type="submit"
          disabled={busy}
          className="mt-6 h-11 w-full rounded-full bg-white text-[13px] text-[#16141f] disabled:opacity-40"
        >
          {busy ? "Guardando…" : editing ? "Guardar cambios" : "Guardar gasto"}
        </button>
        {editing ? (
          <div className="mt-3 text-center">
            <button
              type="button"
              disabled={busy}
              onClick={() => void remove()}
              className="h-9 rounded-full px-3 text-[12px] text-white/40 hover:text-red-200"
            >
              Borrar gasto
            </button>
          </div>
        ) : null}
      </form>
    </Modal>
  );
}
