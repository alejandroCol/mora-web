"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BrandLoader } from "@/components/brand/BrandLoader";
import {
  formatFinanceMoney,
  isIsoDate,
  monthKey,
  monthRange,
  type CashFlow,
} from "@/commerce/finance";
import { useAdminAuth } from "../../AdminAuth";
import { BarList, monthPeriod, periodLabel, PeriodPicker, type BarRow, type Period } from "./shared";

/** Si el rango es un mes completo, se muestra como mes (con ‹ ›); si no, como rango. */
function periodFrom(from?: string, to?: string): Period {
  if (!isIsoDate(from) || !isIsoDate(to)) return monthPeriod();
  const key = monthKey(from);
  const full = monthRange(key);
  if (full.from === from && full.to === to) return monthPeriod(key);
  return { preset: "custom", month: key, from, to };
}

function pct(part: number, whole: number) {
  if (!whole) return "—";
  return `${((part / whole) * 100).toLocaleString("es-CO", { maximumFractionDigits: 1 })}%`;
}

export function CashFlowView({ initialFrom, initialTo }: { initialFrom?: string; initialTo?: string }) {
  const { authorizedFetch } = useAdminAuth();
  const router = useRouter();
  const [period, setPeriod] = useState<Period>(() => periodFrom(initialFrom, initialTo));
  const [flow, setFlow] = useState<CashFlow | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const res = await authorizedFetch(`/api/admin/finance/cashflow?from=${period.from}&to=${period.to}`);
    const data = (await res.json()) as CashFlow & { ok?: boolean; error?: string };
    if (!res.ok || data.ok === false) throw new Error(data.error || "No se pudo calcular.");
    setFlow(data);
    setError("");
  }, [authorizedFetch, period.from, period.to]);

  useEffect(() => {
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch al cambiar el periodo
    setLoading(true);
    load()
      .catch((err) => alive && setError(err instanceof Error ? err.message : "No se pudo calcular."))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [load]);

  function changePeriod(next: Period) {
    setPeriod(next);
    // El enlace queda con el periodo: se puede compartir o volver a él.
    router.replace(`/superadmin/gastos/flujo?from=${next.from}&to=${next.to}`, { scroll: false });
  }

  const outRows: BarRow[] = flow
    ? [
        ...flow.out.byCategory.map((row) => ({
          id: row.id,
          label: row.label,
          color: row.color,
          value: row.amountCop,
          count: row.count,
        })),
        ...(flow.out.unclassifiedOutflowCop > 0
          ? [
              {
                id: "__unclassified",
                label: "Salidas de banco sin gasto",
                color: "#8e8e93",
                value: flow.out.unclassifiedOutflowCop,
                count: flow.out.unclassifiedOutflows,
              },
            ]
          : []),
      ]
    : [];

  const scale = flow ? Math.max(1, flow.sales.totalCop, flow.feesCop + flow.out.totalCop) : 1;

  return (
    <div>
      <Link
        href={`/superadmin/gastos`}
        className="inline-flex items-center gap-1 text-[12px] text-white/45 hover:text-white"
      >
        ‹ Gastos
      </Link>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-white/35">Flujo de caja</p>
          <h1 className="mt-2 font-display text-4xl tracking-[-0.05em]">Lo que entró, menos lo que salió.</h1>
          <p className="mt-2 max-w-xl text-sm leading-6 text-white/45">
            Vendido en el periodo, menos la comisión de cada medio de pago y las salidas de caja. Lo pagado con
            inversión no resta.
          </p>
        </div>
      </div>

      <div className="mt-8">
        <PeriodPicker value={period} onChange={changePeriod} />
      </div>

      {error ? <p className="mt-6 text-sm text-red-300">{error}</p> : null}

      {loading && !flow ? (
        <div className="mt-10 grid min-h-[40vh] place-items-center">
          <BrandLoader label="Sumando la caja" />
        </div>
      ) : flow ? (
        <div className={`mt-6 frame-in transition-opacity ${loading ? "opacity-50" : ""}`}>
          <section className="rounded-[1.6rem] bg-white/[0.04] p-5 sm:p-6">
            <p className="text-[11px] uppercase tracking-[0.14em] text-white/35">Flujo neto · {periodLabel(period)}</p>
            <p
              className={`mt-3 font-display text-5xl tabular-nums tracking-[-0.05em] ${
                flow.netCop < 0 ? "text-[#ec4647]" : ""
              }`}
            >
              {flow.netCop < 0 ? "−" : ""}
              {formatFinanceMoney(Math.abs(flow.netCop))}
            </p>
            <p className="mt-2 text-[12px] text-white/40">
              {flow.sales.totalCop
                ? `Queda ${pct(flow.netCop, flow.sales.totalCop)} de lo vendido.`
                : "Sin ventas en este periodo."}
            </p>

            <ul className="mt-6 space-y-4">
              <FlowRow
                sign="+"
                label="Vendido"
                hint={`${flow.sales.orders} venta${flow.sales.orders === 1 ? "" : "s"}`}
                value={flow.sales.totalCop}
                scale={scale}
                color="#00b894"
              />
              <FlowRow
                sign="−"
                label="Comisiones"
                hint={`${pct(flow.feesCop, flow.sales.totalCop)} de lo vendido`}
                value={flow.feesCop}
                scale={scale}
                color="#f2a600"
              />
              <FlowRow
                sign="−"
                label="Salidas de caja"
                hint="Gastos sin inversión + salidas de banco sin gasto"
                value={flow.out.totalCop}
                scale={scale}
                color="#ec4647"
              />
            </ul>
            <div className="mt-5 flex items-baseline justify-between border-t border-white/8 pt-4 text-sm">
              <span>= Flujo neto</span>
              <span className="font-display text-xl tabular-nums tracking-[-0.03em]">
                {flow.netCop < 0 ? "−" : ""}
                {formatFinanceMoney(Math.abs(flow.netCop))}
              </span>
            </div>
          </section>

          <div className="mt-3 grid gap-3 lg:grid-cols-2">
            <section className="rounded-[1.6rem] bg-white/[0.04] p-5">
              <h2 className="text-[15px]">Ventas y comisiones por medio</h2>
              <p className="mt-1 text-[12px] text-white/40">
                Tarifas de{" "}
                <Link href="/superadmin/anillos" className="underline decoration-white/20 hover:text-white">
                  Mis anillos
                </Link>
                : % con su IVA + fijo por cobro.
              </p>
              {flow.sales.byMethod.length ? (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-[13px]">
                    <thead>
                      <tr className="text-left text-[11px] uppercase tracking-[0.1em] text-white/35">
                        <th className="py-2 font-normal">Medio</th>
                        <th className="py-2 text-right font-normal">Vendido</th>
                        <th className="py-2 text-right font-normal">Comisión</th>
                        <th className="py-2 text-right font-normal">Real</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/6">
                      {flow.sales.byMethod.map((row) => (
                        <tr key={row.method}>
                          <td className="py-2.5">
                            {row.label}
                            <span className="block text-[11px] text-white/35">
                              {row.orders} venta{row.orders === 1 ? "" : "s"} ·{" "}
                              {row.feeRate.toLocaleString("es-CO", { maximumFractionDigits: 2 })}%
                              {row.fixedCop ? ` + ${formatFinanceMoney(row.fixedCop)}` : ""}
                            </span>
                          </td>
                          <td className="py-2.5 text-right tabular-nums">{formatFinanceMoney(row.totalCop)}</td>
                          <td className="py-2.5 text-right tabular-nums text-white/60">
                            {row.feeCop ? `−${formatFinanceMoney(row.feeCop)}` : "—"}
                          </td>
                          <td className="py-2.5 text-right tabular-nums text-white/45">{pct(row.feeCop, row.totalCop)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="mt-6 text-sm text-white/40">Sin ventas en este periodo.</p>
              )}
            </section>

            <section className="rounded-[1.6rem] bg-white/[0.04] p-5">
              <h2 className="text-[15px]">Salidas de caja</h2>
              <p className="mt-1 text-[12px] text-white/40">Por categoría. No incluye lo pagado con inversión.</p>
              <BarList rows={outRows} empty="Sin salidas de caja en este periodo." />
            </section>
          </div>

          <section className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[1.6rem] bg-white/[0.04] p-5">
            <div>
              <h2 className="text-[15px]">Pagado con inversión</h2>
              <p className="mt-1 text-[12px] text-white/40">
                {flow.investment.count
                  ? `${flow.investment.count} gasto${flow.investment.count === 1 ? "" : "s"} que no restan en la caja.`
                  : "Ningún gasto del periodo está marcado como pagado con inversión."}
              </p>
            </div>
            <div className="flex items-center gap-4">
              <span className="font-display text-2xl tabular-nums tracking-[-0.04em] text-white/70">
                {formatFinanceMoney(flow.investment.amountCop)}
              </span>
              <Link
                href="/superadmin/gastos"
                className="h-9 rounded-full bg-white/10 px-4 text-[12px] leading-9 text-white hover:bg-white/15"
              >
                Marcar gastos
              </Link>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}

function FlowRow({
  sign,
  label,
  hint,
  value,
  scale,
  color,
}: {
  sign: "+" | "−";
  label: string;
  hint: string;
  value: number;
  scale: number;
  color: string;
}) {
  return (
    <li title={`${label}: ${formatFinanceMoney(value)}`}>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span>
          <span className="inline-block w-4 text-white/40">{sign}</span>
          {label}
          <span className="ml-2 text-[11px] text-white/35">{hint}</span>
        </span>
        <span className="shrink-0 tabular-nums">{formatFinanceMoney(value)}</span>
      </div>
      <div className="mt-2 ml-4 h-1.5 overflow-hidden rounded-full bg-white/8">
        <div className="h-full rounded-full" style={{ width: `${(value / scale) * 100}%`, background: color }} />
      </div>
    </li>
  );
}
