"use client";

import { useState, type ReactNode } from "react";
import {
  BANK_OUTFLOW_METHODS,
  currentMonthKey,
  formatDay,
  formatFinanceMoney,
  formatMonthTitle,
  monthKey,
  monthRange,
  shiftMonthKey,
  todayISO,
  type BankOutflowMethod,
} from "@/commerce/finance";

export const fieldClass =
  "h-10 w-full rounded-2xl bg-white/8 px-3 text-[13px] text-white placeholder:text-white/25";
export const labelClass = "block text-[11px] uppercase tracking-[0.12em] text-white/40";

/** Medios de pago: paleta categórica de la casa en orden fijo (no cambia con los filtros). */
export const METHOD_COLOR: Record<BankOutflowMethod, string> = {
  pse: "#257de0",
  transfer: "#f47230",
  card: "#00b894",
  other: "#8e8e93",
};
export { BANK_OUTFLOW_METHODS };

/* ─── Periodo ──────────────────────────────────────────────────────────────── */

export type PeriodPreset = "month" | "last90" | "year" | "custom";
export type Period = { preset: PeriodPreset; month: string; from: string; to: string };

export function monthPeriod(month = currentMonthKey()): Period {
  return { preset: "month", month, ...monthRange(month) };
}

export function presetPeriod(preset: PeriodPreset, base: Period): Period {
  const today = todayISO();
  if (preset === "month") return monthPeriod(currentMonthKey());
  if (preset === "last90") {
    const from = new Date(Date.parse(`${today}T00:00:00Z`) - 89 * 86_400_000).toISOString().slice(0, 10);
    return { preset, month: monthKey(today), from, to: today };
  }
  if (preset === "year") return { preset, month: monthKey(today), from: `${today.slice(0, 4)}-01-01`, to: today };
  return { ...base, preset: "custom" };
}

export function periodLabel(period: Period) {
  if (period.preset === "month") return formatMonthTitle(period.month);
  if (period.preset === "last90") return "Últimos 90 días";
  if (period.preset === "year") return `Lo que va de ${period.from.slice(0, 4)}`;
  return `${formatDay(period.from)} – ${formatDay(period.to)}`;
}

export function PeriodPicker({ value, onChange }: { value: Period; onChange: (next: Period) => void }) {
  const isCurrent = value.preset === "month" && value.month === currentMonthKey();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-1 rounded-full bg-white/6 p-1">
        <button
          type="button"
          aria-label="Mes anterior"
          onClick={() => onChange(monthPeriod(shiftMonthKey(value.preset === "month" ? value.month : currentMonthKey(), -1)))}
          className="grid h-8 w-8 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"
        >
          ‹
        </button>
        <span className="min-w-[9.5rem] px-1 text-center text-[13px]">{periodLabel(value)}</span>
        <button
          type="button"
          aria-label="Mes siguiente"
          disabled={isCurrent}
          onClick={() => onChange(monthPeriod(shiftMonthKey(value.preset === "month" ? value.month : currentMonthKey(), 1)))}
          className="grid h-8 w-8 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white disabled:opacity-25"
        >
          ›
        </button>
      </div>
      <nav className="flex flex-wrap gap-1 rounded-full bg-white/6 p-1">
        {(
          [
            ["month", "Este mes"],
            ["last90", "90 días"],
            ["year", "Año"],
            ["custom", "Rango"],
          ] as const
        ).map(([id, label]) => {
          const active = id === "month" ? isCurrent : value.preset === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onChange(presetPeriod(id, value))}
              className={`rounded-full px-3 py-1.5 text-[12px] ${
                active ? "bg-white text-[#0e0d14]" : "text-white/55 hover:text-white"
              }`}
            >
              {label}
            </button>
          );
        })}
      </nav>
      {value.preset === "custom" ? (
        <div className="flex items-center gap-2">
          <input
            type="date"
            aria-label="Desde"
            value={value.from}
            max={value.to}
            onChange={(event) => event.target.value && onChange({ ...value, from: event.target.value })}
            className="h-9 rounded-full bg-white/8 px-3 text-[12px] text-white"
          />
          <span className="text-white/30">–</span>
          <input
            type="date"
            aria-label="Hasta"
            value={value.to}
            min={value.from}
            onChange={(event) => event.target.value && onChange({ ...value, to: event.target.value })}
            className="h-9 rounded-full bg-white/8 px-3 text-[12px] text-white"
          />
        </div>
      ) : null}
    </div>
  );
}

/* ─── Piezas ───────────────────────────────────────────────────────────────── */

export function Chip({
  active,
  label,
  color,
  count,
  onClick,
}: {
  active: boolean;
  label: string;
  color?: string;
  count?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] ${
        active ? "bg-white text-[#0e0d14]" : "bg-white/8 text-white/60 hover:text-white"
      }`}
    >
      {color ? <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: color }} /> : null}
      {label}
      {count !== undefined ? <span className={active ? "text-black/40" : "text-white/30"}>{count}</span> : null}
    </button>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "muted" }) {
  return (
    <article className="rounded-[1.5rem] bg-white/[0.04] px-5 py-5">
      <p className="text-[11px] uppercase tracking-[0.14em] text-white/35">{label}</p>
      <p className={`mt-3 font-display text-3xl tracking-[-0.05em] ${tone === "muted" ? "text-white/70" : ""}`}>
        {value}
      </p>
      {hint ? <p className="mt-2 text-[12px] leading-5 text-white/40">{hint}</p> : null}
    </article>
  );
}

export type BarRow = { id: string; label: string; color: string; value: number; count: number };

/** Barras horizontales con nombre y valor en texto (el color solo acompaña la identidad). */
export function BarList({
  rows,
  active,
  onPick,
  empty,
}: {
  rows: BarRow[];
  active?: string | null;
  onPick?: (id: string) => void;
  empty: string;
}) {
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const max = Math.max(1, ...rows.map((row) => row.value));
  if (!rows.length || total <= 0) return <p className="mt-6 text-sm text-white/40">{empty}</p>;
  return (
    <ul className="mt-5 space-y-1">
      {rows.map((row) => {
        const pct = total ? Math.round((row.value / total) * 100) : 0;
        const dim = active && active !== row.id;
        return (
          <li key={row.id}>
            <button
              type="button"
              onClick={() => onPick?.(row.id)}
              title={`${row.label}: ${formatFinanceMoney(row.value)} · ${row.count} registro${row.count === 1 ? "" : "s"} · ${pct}%`}
              className={`block w-full rounded-2xl px-3 py-2.5 text-left transition hover:bg-white/[0.05] ${
                dim ? "opacity-40" : ""
              }`}
            >
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="inline-flex min-w-0 items-center gap-2">
                  <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: row.color }} />
                  <span className="truncate">{row.label}</span>
                  <span className="text-[11px] text-white/30">{row.count}</span>
                </span>
                <span className="shrink-0 tabular-nums text-white/60">
                  {formatFinanceMoney(row.value)} <span className="text-white/30">· {pct}%</span>
                </span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/8">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${(row.value / max) * 100}%`, background: row.color }}
                />
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function Modal({
  kicker,
  title,
  onClose,
  children,
}: {
  kicker: string;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-end bg-black/50 sm:place-items-center sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-[#16141f] p-6 sm:rounded-3xl sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] uppercase tracking-[0.14em] text-white/40">{kicker}</p>
            <h3 className="mt-1 text-2xl tracking-[-0.04em]">{title}</h3>
          </div>
          <button type="button" onClick={onClose} className="text-sm text-white/50 hover:text-white">
            Cerrar
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function digits(value: number) {
  return value ? new Intl.NumberFormat("es-CO").format(value) : "";
}

/** Pesos con separador de miles mientras se escribe. Guarda el número en cada tecla (Enter no lo pierde). */
export function CopInput({
  value,
  onChange,
  ariaLabel,
  autoFocus,
}: {
  value: number;
  onChange: (value: number) => void;
  ariaLabel: string;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState(() => digits(value));
  const [last, setLast] = useState(value);
  if (value !== last) {
    setLast(value);
    setText(digits(value));
  }
  return (
    <div className="relative mt-2">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13px] text-white/35">$</span>
      <input
        aria-label={ariaLabel}
        inputMode="numeric"
        autoFocus={autoFocus}
        value={text}
        placeholder="0"
        onChange={(event) => {
          const n = Number(event.target.value.replace(/\D/g, "").slice(0, 13)) || 0;
          setLast(n);
          setText(digits(n));
          onChange(n);
        }}
        className={`${fieldClass} pl-7 text-right tabular-nums`}
      />
    </div>
  );
}

export function errorText(err: unknown, fallback = "No se pudo guardar.") {
  return err instanceof Error ? err.message : fallback;
}
