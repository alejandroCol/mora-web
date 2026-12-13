"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type HTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { categoryLookup, todayISO } from "@/commerce/finance";
import type { AnalyticsExpense, AnalyticsSale, SalesAnalyticsPayload } from "@/commerce/salesAnalytics";
import { catalog, finishLabel, finishes, products, type FinishId, type ModelId } from "@/lib/catalog";
import { BrandLoader } from "@/components/brand/BrandLoader";
import { useAdminAuth } from "../AdminAuth";
import "./salesAnalytics.css";

/* ───────────── Rango y fechas ───────────── */

const RANGES = [
  { id: "30", label: "30 días", days: 30 },
  { id: "90", label: "90 días", days: 90 },
  { id: "365", label: "12 meses", days: 365 },
  { id: "all", label: "Todo", days: 0 },
] as const;
type RangeId = (typeof RANGES)[number]["id"];

function shiftDay(iso: string, days: number) {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

function daysBetween(a: string, b: string) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Lunes de la semana del día. */
function weekStart(iso: string) {
  const day = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return shiftDay(iso, -((day + 6) % 7));
}

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

function bucketLabel(key: string, mode: "week" | "month") {
  const [y, m, d] = key.split("-").map(Number);
  if (mode === "month") return `${MONTHS[m - 1]}${m === 1 ? ` ${String(y).slice(2)}` : ""}`;
  return `${d} ${MONTHS[m - 1]}`;
}

function bucketTitle(key: string, mode: "week" | "month") {
  const [y, m, d] = key.split("-").map(Number);
  if (mode === "month") {
    const name = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("es-CO", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
    return name.charAt(0).toUpperCase() + name.slice(1);
  }
  return `Semana del ${d} de ${MONTHS[m - 1]}`;
}

/* ───────────── Formato ───────────── */

const copFull = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 });

function cop(value: number) {
  return copFull.format(Math.round(value));
}

function copShort(value: number) {
  const abs = Math.abs(value);
  const sign = value < 0 ? "−" : "";
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1).replace(".", ",")} M`;
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000)} mil`;
  return `${sign}$${Math.round(abs)}`;
}

function pct(part: number, whole: number, digits = 0) {
  if (!whole) return "0 %";
  return `${((part / whole) * 100).toFixed(digits).replace(".", ",")} %`;
}

function plural(n: number, one: string, many: string) {
  return `${n.toLocaleString("es-CO")} ${n === 1 ? one : many}`;
}

/* ───────────── Tooltip ───────────── */

type Tip = { x: number; y: number; body: ReactNode } | null;
type Bind = (body: ReactNode) => HTMLAttributes<HTMLElement>;

function useTip() {
  const [tip, setTip] = useState<Tip>(null);
  const bind: Bind = (body) => ({
    onMouseEnter: (event: MouseEvent) => setTip({ x: event.clientX, y: event.clientY, body }),
    onMouseMove: (event: MouseEvent) => setTip({ x: event.clientX, y: event.clientY, body }),
    onMouseLeave: () => setTip(null),
    onClick: (event: MouseEvent) => setTip({ x: event.clientX, y: event.clientY, body }),
  });
  const node = tip ? (
    <div
      className="sa-tip"
      role="tooltip"
      style={{
        left: Math.min(Math.max(tip.x, 140), (typeof window !== "undefined" ? window.innerWidth : 1200) - 140),
        top: Math.max(tip.y, 90),
      }}
    >
      {tip.body}
    </div>
  ) : null;
  return { bind, node, clear: () => setTip(null) };
}

function TipRow({ color, label, value }: { color?: string; label: string; value: string }) {
  return (
    <div className="sa-tip-row">
      <span>
        {color ? <i style={{ background: color }} /> : null}
        {label}
      </span>
      <b>{value}</b>
    </div>
  );
}

/* ───────────── Cálculos ───────────── */

const SALES_COLOR = "#257de0";
const SPEND_COLOR = "#f47230";
/** Rampa secuencial azul (validada) para el mapa talla × color. */
const HEAT = ["#eef4fd", "#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"];

type RingKey = `${ModelId}__${FinishId}`;

function summarize(sales: AnalyticsSale[], expenses: AnalyticsExpense[] | null) {
  const revenue = sales.reduce((sum, row) => sum + row.total, 0);
  const spent = expenses ? expenses.reduce((sum, row) => sum + row.a, 0) : 0;
  const rings = sales.reduce((sum, row) => sum + row.rings.reduce((s, r) => s + r.q, 0), 0);
  return { revenue, spent, net: revenue - spent, rings, orders: sales.length };
}

function inRange<T extends { d: string }>(rows: T[], from: string, to: string) {
  return rows.filter((row) => row.d >= from && row.d <= to);
}

/* ───────────── Vista ───────────── */

export function SalesAnalyticsView() {
  const { authorizedFetch, can } = useAdminAuth();
  const [data, setData] = useState<SalesAnalyticsPayload | null>(null);
  const [error, setError] = useState("");
  const allowed = can("stats");

  useEffect(() => {
    if (!allowed) return;
    let alive = true;
    void authorizedFetch("/api/admin/sales/analytics")
      .then(async (res) => {
        const body = (await res.json()) as SalesAnalyticsPayload & { ok?: boolean; error?: string };
        if (!alive) return;
        if (!res.ok || body.ok === false) throw new Error(body.error || "No se pudo abrir la analítica.");
        setData(body);
      })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : "No se pudo abrir la analítica.");
      });
    return () => {
      alive = false;
    };
  }, [authorizedFetch, allowed]);

  if (!allowed) {
    return (
      <div className="sa">
        <Link href="/superadmin/ventas" className="sa-back">← Ventas</Link>
        <h1 className="sa-title" style={{ marginTop: 16 }}>Analítica.</h1>
        <p className="sa-sub">Tu rol no ve cifras de la casa. Pídele acceso a un super admin.</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="sa">
        <Link href="/superadmin/ventas" className="sa-back">← Ventas</Link>
        <p className="sa-sub" style={{ color: "var(--sa-bad)" }}>{error}</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="grid min-h-[60vh] place-items-center">
        <BrandLoader label="Sumando ventas y gastos" />
      </div>
    );
  }

  return <SalesAnalyticsDashboard data={data} />;
}

/** El tablero, sin red: recibe ventas y gastos ya cargados y filtra por periodo en el navegador. */
export function SalesAnalyticsDashboard({ data }: { data: SalesAnalyticsPayload }) {
  const [range, setRange] = useState<RangeId>("90");
  const [table, setTable] = useState(false);
  const tip = useTip();
  const today = todayISO();

  const view = useMemo(() => {
    const expensesAll = data.expenses;
    const firstDay =
      [data.sales[0]?.d, ...(expensesAll ?? []).map((row) => row.d)].filter(Boolean).sort()[0] ?? today;
    const spec = RANGES.find((item) => item.id === range)!;
    const from = spec.days ? shiftDay(today, -(spec.days - 1)) : firstDay;
    const span = daysBetween(from, today) + 1;
    const prevTo = shiftDay(from, -1);
    const prevFrom = shiftDay(from, -span);

    const sales = inRange(data.sales, from, today);
    const expenses = expensesAll ? inRange(expensesAll, from, today) : null;
    const now = summarize(sales, expenses);
    const prev = spec.days
      ? summarize(inRange(data.sales, prevFrom, prevTo), expensesAll ? inRange(expensesAll, prevFrom, prevTo) : null)
      : null;

    /* Serie ventas vs gastos */
    const mode: "week" | "month" = span <= 120 ? "week" : "month";
    const keyOf = (d: string) => (mode === "week" ? weekStart(d) : `${d.slice(0, 7)}-01`);
    const buckets: string[] = [];
    for (let cursor = keyOf(from); cursor <= today; ) {
      buckets.push(cursor);
      if (mode === "week") cursor = shiftDay(cursor, 7);
      else {
        const [y, m] = cursor.split("-").map(Number);
        cursor = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
      }
    }
    const series = new Map(buckets.map((key) => [key, { key, sales: 0, spend: 0, orders: 0 }]));
    for (const row of sales) {
      const bucket = series.get(keyOf(row.d));
      if (bucket) {
        bucket.sales += row.total;
        bucket.orders += 1;
      }
    }
    for (const row of expenses ?? []) {
      const bucket = series.get(keyOf(row.d));
      if (bucket) bucket.spend += row.a;
    }

    /* Gastos por categoría */
    const lookup = categoryLookup(data.categories);
    const byCat = new Map<string, number>();
    for (const row of expenses ?? []) byCat.set(row.c, (byCat.get(row.c) ?? 0) + row.a);
    const categories = [...byCat.entries()]
      .map(([id, amount]) => ({ def: lookup(id), amount }))
      .filter((row) => row.amount > 0)
      .sort((a, b) => b.amount - a.amount);

    /* Anillos */
    const byModel: Record<ModelId, number> = { aero: 0, titan: 0 };
    const byFinish = new Map<RingKey, number>();
    const bySize = new Map<number, number>();
    const cell = new Map<string, number>();
    let pendingSize = 0;
    for (const sale of sales) {
      for (const ring of sale.rings) {
        byModel[ring.m] += ring.q;
        const key = `${ring.m}__${ring.f}` as RingKey;
        byFinish.set(key, (byFinish.get(key) ?? 0) + ring.q);
        if (ring.s > 0) {
          bySize.set(ring.s, (bySize.get(ring.s) ?? 0) + ring.q);
          cell.set(`${key}__${ring.s}`, (cell.get(`${key}__${ring.s}`) ?? 0) + ring.q);
        } else pendingSize += ring.q;
      }
    }
    const finishRows = catalog
      .flatMap((product) => product.finishes.map((f) => ({ m: product.id, f, key: `${product.id}__${f}` as RingKey })))
      .map((row) => ({ ...row, qty: byFinish.get(row.key) ?? 0 }))
      .sort((a, b) => b.qty - a.qty);
    const sizes = [...new Set(catalog.flatMap((product) => product.sizes))].sort((a, b) => a - b);
    for (const size of bySize.keys()) if (!sizes.includes(size)) sizes.push(size);
    sizes.sort((a, b) => a - b);
    const combos = [...cell.entries()]
      .map(([key, qty]) => {
        const [m, f, s] = key.split("__");
        return { m: m as ModelId, f: f as FinishId, s: Number(s), qty };
      })
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 5);

    // Color total (sin importar modelo), para el insight.
    const byColor = new Map<FinishId, number>();
    for (const row of finishRows) byColor.set(row.f, (byColor.get(row.f) ?? 0) + row.qty);

    return {
      from,
      span,
      now,
      prev,
      mode,
      series: [...series.values()],
      categories,
      byModel,
      finishRows,
      sizes,
      bySize,
      cell,
      pendingSize,
      combos,
      byColor,
      sizedTotal: [...bySize.values()].reduce((a, b) => a + b, 0),
    };
  }, [data, range, today]);



  const hasExpenses = data.expenses !== null;
  const { now, prev } = view;
  const ticket = now.orders ? now.revenue / now.orders : 0;
  const prevTicket = prev?.orders ? prev.revenue / prev.orders : 0;
  const rangeLabel = RANGES.find((item) => item.id === range)!.label.toLowerCase();

  return (
    <div className="sa">
      <Link href="/superadmin/ventas" className="sa-back">← Ventas</Link>

      <header className="sa-head">
        <div>
          <p className="sa-kicker">Ventas · Analítica</p>
          <h1 className="sa-title">Lo que entra, lo que sale.</h1>
          <p className="sa-sub">
            Ventas pagadas contra gastos del libro, y qué anillo, color y talla se lleva la gente.
          </p>
        </div>
        <div className="sa-seg" role="group" aria-label="Periodo">
          {RANGES.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={range === item.id}
              onClick={() => {
                tip.clear();
                setRange(item.id);
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      {/* KPIs */}
      <div className="sa-grid sa-kpis sa-fade">
        <Kpi label="Vendido" color={SALES_COLOR} value={copShort(now.revenue)} full={cop(now.revenue)}
          delta={prev ? [now.revenue, prev.revenue] : null} foot={plural(now.orders, "venta", "ventas")} />
        <Kpi label="Gastado" color={SPEND_COLOR} value={hasExpenses ? copShort(now.spent) : "—"} full={hasExpenses ? cop(now.spent) : undefined}
          delta={prev && hasExpenses ? [now.spent, prev.spent] : null} invert
          foot={hasExpenses ? pct(now.spent, now.revenue) + " de lo vendido" : "Requiere Presupuesto"} />
        <Kpi hero label={now.net >= 0 ? "Te queda" : "Vas abajo"} value={hasExpenses ? copShort(now.net) : "—"} full={hasExpenses ? cop(now.net) : undefined}
          delta={prev && hasExpenses ? [now.net, prev.net] : null}
          foot={hasExpenses ? `Margen ${pct(now.net, now.revenue)}` : "Ventas − gastos"} />
        <Kpi label="Anillos vendidos" value={now.rings.toLocaleString("es-CO")}
          delta={prev ? [now.rings, prev.rings] : null} foot={`en ${rangeLabel}`} />
        <Kpi label="Ticket promedio" value={copShort(ticket)} full={cop(ticket)}
          delta={prev && prevTicket ? [ticket, prevTicket] : null} foot="por venta" />
      </div>

      {/* Por cada $100 */}
      {hasExpenses ? (
        <section className="sa-card sa-hundred sa-fade">
          <p className="sa-note" style={{ marginTop: 0 }}>Por cada $100 que vendes</p>
          <p className="sa-hundred-big" style={{ marginTop: 6 }}>
            {now.revenue === 0 ? (
              <>Aún no hay ventas en {rangeLabel}; gastaste <em>{cop(now.spent)}</em>.</>
            ) : now.spent <= now.revenue ? (
              <>
                <em>${Math.round((now.spent / now.revenue) * 100)}</em> se van en gastos y te quedan{" "}
                <strong>${100 - Math.round((now.spent / now.revenue) * 100)}</strong>.
                {view.categories[0] ? (
                  <> Lo que más pesa: {view.categories[0].def.label.toLowerCase()}, ${Math.round((view.categories[0].amount / now.revenue) * 100)}.</>
                ) : null}
              </>
            ) : (
              <>
                Gastas <em>${Math.round((now.spent / now.revenue) * 100)}</em>: {cop(now.spent - now.revenue)} más de lo que entra.
              </>
            )}
          </p>
          {now.revenue > 0 || now.spent > 0 ? (
            <>
              <div className="sa-stack" aria-hidden>
                {view.categories.map((row) => (
                  <div
                    key={row.def.id}
                    style={{ flexBasis: `${(row.amount / Math.max(now.revenue, now.spent)) * 100}%`, background: row.def.color }}
                    {...tip.bind(
                      <>
                        <div className="sa-tip-title">{row.def.label}</div>
                        <TipRow label="Gastado" value={cop(row.amount)} />
                        <TipRow label="De cada $100 vendidos" value={now.revenue ? `$${((row.amount / now.revenue) * 100).toFixed(1).replace(".", ",")}` : "—"} />
                      </>,
                    )}
                  />
                ))}
                {now.net > 0 ? (
                  <div
                    className="sa-keep"
                    style={{ flexBasis: `${(now.net / now.revenue) * 100}%` }}
                    {...tip.bind(
                      <>
                        <div className="sa-tip-title">Te queda</div>
                        <TipRow label="Ventas − gastos" value={cop(now.net)} />
                        <TipRow label="Margen" value={pct(now.net, now.revenue, 1)} />
                      </>,
                    )}
                  />
                ) : null}
              </div>
              <div className="sa-legend">
                {view.categories.map((row) => (
                  <span key={row.def.id}>
                    <i style={{ background: row.def.color }} />
                    {row.def.label} <b>{pct(row.amount, now.revenue || now.spent)}</b>
                  </span>
                ))}
                {now.net > 0 ? (
                  <span>
                    <i className="sa-keep" style={{ background: "repeating-linear-gradient(135deg,#e3f3e7 0 3px,#bfe2c9 3px 6px)" }} />
                    Te queda <b>{pct(now.net, now.revenue)}</b>
                  </span>
                ) : null}
              </div>
            </>
          ) : null}
        </section>
      ) : null}

      {/* Ventas vs gastos + categorías */}
      <div className={`sa-grid ${hasExpenses ? "sa-two" : ""}`}>
        <section className="sa-card sa-fade">
          <div className="sa-card-head">
            <div>
              <h2 className="sa-h2">{hasExpenses ? "Ventas vs gastos" : "Ventas"}</h2>
              <p className="sa-note">Por {view.mode === "week" ? "semana" : "mes"}, en pesos.</p>
            </div>
            <button type="button" className="sa-link" onClick={() => setTable((v) => !v)}>
              {table ? "Ver gráfica" : "Ver tabla"}
            </button>
          </div>
          {table ? (
            <table className="sa-table">
              <thead>
                <tr>
                  <th>{view.mode === "week" ? "Semana" : "Mes"}</th>
                  <th>Ventas</th>
                  {hasExpenses ? <th>Gastos</th> : null}
                  {hasExpenses ? <th>Resultado</th> : null}
                </tr>
              </thead>
              <tbody>
                {view.series.map((row) => (
                  <tr key={row.key}>
                    <td>{bucketTitle(row.key, view.mode)}</td>
                    <td>{cop(row.sales)}</td>
                    {hasExpenses ? <td>{cop(row.spend)}</td> : null}
                    {hasExpenses ? (
                      <td style={{ color: row.sales - row.spend >= 0 ? "var(--sa-good)" : "var(--sa-bad)" }}>
                        {cop(row.sales - row.spend)}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <SalesVsSpend series={view.series} mode={view.mode} withSpend={hasExpenses} bind={tip.bind} />
          )}
          <div className="sa-legend">
            <span><i style={{ background: SALES_COLOR }} />Ventas <b>{cop(now.revenue)}</b></span>
            {hasExpenses ? <span><i style={{ background: SPEND_COLOR }} />Gastos <b>{cop(now.spent)}</b></span> : null}
          </div>
        </section>

        {hasExpenses ? (
          <section className="sa-card sa-fade">
            <div className="sa-card-head">
              <div>
                <h2 className="sa-h2">¿En qué se va la plata?</h2>
                <p className="sa-note">Gastos por categoría, contra lo vendido.</p>
              </div>
              <Link href="/superadmin/ajustes#categorias" className="sa-link">Categorías</Link>
            </div>
            {view.categories.length === 0 ? (
              <p className="sa-empty">
                No hay gastos en {rangeLabel}.{" "}
                <Link href="/superadmin/presupuesto" className="underline">Anotar uno</Link>
              </p>
            ) : (
              <ul className="sa-rows">
                {view.categories.map((row) => (
                  <li
                    key={row.def.id}
                    {...tip.bind(
                      <>
                        <div className="sa-tip-title">{row.def.label}</div>
                        <TipRow label="Gastado" value={cop(row.amount)} />
                        <TipRow label="Del total de gastos" value={pct(row.amount, now.spent, 1)} />
                        <TipRow label="Frente a ventas" value={now.revenue ? pct(row.amount, now.revenue, 1) : "—"} />
                      </>,
                    )}
                  >
                    <div className="sa-row-top">
                      <span className="sa-row-name">
                        <span className="sa-dot" style={{ background: row.def.color }} />
                        <span>{row.def.label}</span>
                      </span>
                      <span className="sa-row-val">
                        {copShort(row.amount)}
                        <small>{pct(row.amount, now.spent)}</small>
                      </span>
                    </div>
                    <div className="sa-track">
                      <div
                        className="sa-fill"
                        style={{ width: `${(row.amount / view.categories[0].amount) * 100}%`, background: row.def.color }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}
      </div>

      {/* Anillos */}
      <div className="sa-section-title">
        <h2>Anillos</h2>
        <p>
          {plural(now.rings, "anillo vendido", "anillos vendidos")} en {rangeLabel}
          {view.pendingSize ? ` · ${view.pendingSize} aún con medidor` : ""}
        </p>
      </div>

      {now.rings === 0 ? (
        <section className="sa-card sa-fade" style={{ marginTop: 14 }}>
          <p className="sa-empty">Sin anillos vendidos en {rangeLabel}. Prueba un periodo más largo.</p>
        </section>
      ) : (
        <>
          <RingInsights view={view} />

          <div className="sa-grid sa-three">
            <section className="sa-card sa-fade">
              <h2 className="sa-h2">Colores que más salen</h2>
              <p className="sa-note">Por modelo y acabado.</p>
              <div className="sa-models">
                {catalog.map((product, index) => (
                  <div className="sa-model" key={product.id}>
                    <p className="sa-model-name">{product.name} · {product.line}</p>
                    <p className="sa-model-val">{view.byModel[product.id].toLocaleString("es-CO")}</p>
                    <p className="sa-model-share">{pct(view.byModel[product.id], now.rings)} de los anillos</p>
                    <div className="sa-split" aria-hidden>
                      <div style={{ flexBasis: `${(view.byModel[product.id] / now.rings) * 100}%`, background: index === 0 ? SALES_COLOR : "#6a4ce2" }} />
                      <div style={{ flex: 1, background: "var(--sa-track)" }} />
                    </div>
                  </div>
                ))}
              </div>
              <ul className="sa-rows">
                {view.finishRows.map((row, index) => (
                  <li
                    key={row.key}
                    {...tip.bind(
                      <>
                        <div className="sa-tip-title">{products[row.m].name} · {finishLabel(row.m, row.f)}</div>
                        <TipRow label="Vendidos" value={row.qty.toLocaleString("es-CO")} />
                        <TipRow label="Del total" value={pct(row.qty, now.rings, 1)} />
                      </>,
                    )}
                  >
                    <div className="sa-row-top">
                      <span className="sa-row-name">
                        <span className="sa-rank">{index + 1}</span>
                        <span className="sa-swatch" style={{ background: finishes[row.f].swatch }} />
                        <span>{finishLabel(row.m, row.f)} <span style={{ color: "var(--sa-muted)" }}>· {products[row.m].name}</span></span>
                      </span>
                      <span className="sa-row-val">
                        {row.qty}
                        <small>{pct(row.qty, now.rings)}</small>
                      </span>
                    </div>
                    <div className="sa-track">
                      <div
                        className="sa-fill"
                        style={{ width: `${(row.qty / Math.max(1, view.finishRows[0].qty)) * 100}%`, background: SALES_COLOR, opacity: row.qty ? 1 : 0 }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            <section className="sa-card sa-fade">
              <h2 className="sa-h2">Tallas</h2>
              <p className="sa-note">
                Anillos con talla confirmada{view.pendingSize ? `; ${view.pendingSize} siguen con medidor` : ""}.
              </p>
              <SizeChart sizes={view.sizes} bySize={view.bySize} total={view.sizedTotal} bind={tip.bind} />

              <h3 className="sa-h2" style={{ marginTop: 30, fontSize: 15 }}>Talla × color</h3>
              <p className="sa-note">Más oscuro, más vendido. Úsalo para el próximo pedido.</p>
              <Heatmap view={view} bind={tip.bind} />
            </section>
          </div>

          {view.combos.length ? (
            <section className="sa-card sa-fade" style={{ marginTop: 14 }}>
              <h2 className="sa-h2">Las combinaciones ganadoras</h2>
              <p className="sa-note">Modelo, color y talla exactos que más se venden.</p>
              <ol className="sa-top">
                {view.combos.map((row, index) => (
                  <li key={`${row.m}-${row.f}-${row.s}`}>
                    <span className="sa-medal">{index + 1}</span>
                    <span className="sa-swatch" style={{ background: finishes[row.f].swatch }} />
                    <span>
                      <b>{products[row.m].name}</b> · {finishLabel(row.m, row.f)} · talla <b>{row.s}</b>
                    </span>
                    <span className="sa-top-n">
                      {row.qty}
                      <small>{pct(row.qty, view.sizedTotal)}</small>
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
        </>
      )}

      {tip.node}
    </div>
  );
}

/* ───────────── Piezas ───────────── */

function Kpi({
  label,
  value,
  full,
  foot,
  delta,
  color,
  hero,
  invert,
}: {
  label: string;
  value: string;
  full?: string;
  foot?: string;
  delta: [number, number] | null;
  color?: string;
  hero?: boolean;
  /** Para gastos: subir es malo. */
  invert?: boolean;
}) {
  let chip: ReactNode = null;
  if (delta) {
    const [now, before] = delta;
    if (before === 0 && now === 0) chip = null;
    else if (before === 0) chip = <span className={`sa-delta ${invert ? "down" : "up"}`}>nuevo</span>;
    else {
      const change = (now - before) / Math.abs(before);
      const flat = Math.abs(change) < 0.005;
      const good = invert ? change < 0 : change > 0;
      chip = (
        <span className={`sa-delta ${flat ? "flat" : good ? "up" : "down"}`} title="Frente al periodo anterior">
          {flat ? "=" : change > 0 ? "↑" : "↓"} {Math.abs(change * 100).toFixed(0)} %
        </span>
      );
    }
  }
  return (
    <article className={`sa-card sa-kpi ${hero ? "is-hero" : ""}`} title={full}>
      <p className="sa-kpi-label">
        {color ? <span className="sa-kpi-dot" style={{ background: color }} /> : null}
        {label}
      </p>
      <p className="sa-kpi-value">{value}</p>
      <p className="sa-kpi-foot">
        {chip}
        {foot}
      </p>
    </article>
  );
}


function niceMax(value: number) {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const n = value / power;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * power;
}

function SalesVsSpend({
  series,
  mode,
  withSpend,
  bind,
}: {
  series: { key: string; sales: number; spend: number; orders: number }[];
  mode: "week" | "month";
  withSpend: boolean;
  bind: Bind;
}) {
  const max = niceMax(Math.max(...series.map((row) => Math.max(row.sales, withSpend ? row.spend : 0)), 0));
  const every = Math.ceil(series.length / 12);
  return (
    <>
      <div className="sa-plot">
        {[1, 0.5, 0].map((step) => (
          <div key={step} className="sa-gridline" style={{ top: `${(1 - step) * 100}%` }}>
            <span>{copShort(max * step)}</span>
          </div>
        ))}
        <div className="sa-cols">
          {series.map((row) => (
            <div key={row.key} className="sa-col">
              <div className="sa-col-bars">
                <div className="sa-bar" style={{ height: `${(row.sales / max) * 100}%`, background: SALES_COLOR, opacity: row.sales ? 1 : 0 }} />
                {withSpend ? (
                  <div className="sa-bar" style={{ height: `${(row.spend / max) * 100}%`, background: SPEND_COLOR, opacity: row.spend ? 1 : 0 }} />
                ) : null}
              </div>
              <div
                className="sa-col-hit"
                {...bind(
                  <>
                    <div className="sa-tip-title">{bucketTitle(row.key, mode)}</div>
                    <TipRow color={SALES_COLOR} label={`Ventas (${row.orders})`} value={cop(row.sales)} />
                    {withSpend ? (
                      <>
                        <TipRow color={SPEND_COLOR} label="Gastos" value={cop(row.spend)} />
                        <hr />
                        <TipRow label="Resultado" value={cop(row.sales - row.spend)} />
                      </>
                    ) : null}
                  </>,
                )}
              />
            </div>
          ))}
        </div>
      </div>
      <div className="sa-axis">
        {series.map((row, index) => (
          <span key={row.key}>{index % every === 0 ? bucketLabel(row.key, mode) : ""}</span>
        ))}
      </div>
    </>
  );
}

function SizeChart({
  sizes,
  bySize,
  total,
  bind,
}: {
  sizes: number[];
  bySize: Map<number, number>;
  total: number;
  bind: Bind;
}) {
  const top = Math.max(0, ...sizes.map((s) => bySize.get(s) ?? 0));
  const max = Math.max(1, top);
  return (
    <>
      <div className="sa-plot is-short">
        <div className="sa-gridline" style={{ top: "100%" }} />
        <div className="sa-cols">
          {sizes.map((size) => {
            const qty = bySize.get(size) ?? 0;
            const isTop = qty > 0 && qty === top;
            return (
              <div key={size} className="sa-col">
                <div className="sa-col-bars" style={{ flexDirection: "column", justifyContent: "flex-end", alignItems: "center" }}>
                  <div className="sa-col-label" style={{ color: isTop ? "var(--sa-ink)" : "var(--sa-muted)" }}>
                    {qty ? qty : ""}
                  </div>
                  <div
                    className="sa-bar"
                    style={{
                      height: `${(qty / max) * 82}%`,
                      background: isTop ? "#1757ac" : SALES_COLOR,
                      opacity: qty ? 1 : 0,
                    }}
                  />
                </div>
                <div
                  className="sa-col-hit"
                  {...bind(
                    <>
                      <div className="sa-tip-title">Talla {size}</div>
                      <TipRow label="Vendidos" value={qty.toLocaleString("es-CO")} />
                      <TipRow label="Del total con talla" value={pct(qty, total, 1)} />
                    </>,
                  )}
                />
              </div>
            );
          })}
        </div>
      </div>
      <div className="sa-axis">
        {sizes.map((size) => {
          const qty = bySize.get(size) ?? 0;
          return (
            <span key={size} className={qty > 0 && qty === top ? "is-top" : ""}>
              {size}
            </span>
          );
        })}
      </div>
    </>
  );
}

/** Lo que necesitan el mapa y los insights de anillos. */
type RingView = {
  finishRows: { m: ModelId; f: FinishId; key: RingKey; qty: number }[];
  sizes: number[];
  cell: Map<string, number>;
  bySize: Map<number, number>;
  byModel: Record<ModelId, number>;
  byColor: Map<FinishId, number>;
  sizedTotal: number;
  pendingSize: number;
  now: { rings: number };
};

function Heatmap({ view, bind }: { view: RingView; bind: Bind }) {
  const rows = view.finishRows.filter((row) => view.sizes.some((s) => (view.cell.get(`${row.key}__${s}`) ?? 0) > 0));
  const max = Math.max(1, ...[...view.cell.values()]);
  if (!rows.length) return <p className="sa-empty">Aún no hay tallas confirmadas.</p>;
  return (
    <>
      <div className="sa-heat">
        <table>
          <thead>
            <tr>
              <th />
              {view.sizes.map((s) => (
                <th key={s}>{s}</th>
              ))}
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const total = view.sizes.reduce((sum, s) => sum + (view.cell.get(`${row.key}__${s}`) ?? 0), 0);
              return (
                <tr key={row.key}>
                  <th className="sa-heat-row" scope="row">
                    <span className="sa-row-name">
                      <span className="sa-swatch" style={{ background: finishes[row.f].swatch, width: 14, height: 14 }} />
                      <span>{products[row.m].name} · {finishLabel(row.m, row.f)}</span>
                    </span>
                  </th>
                  {view.sizes.map((s) => {
                    const qty = view.cell.get(`${row.key}__${s}`) ?? 0;
                    const level = qty ? Math.min(HEAT.length - 1, 1 + Math.floor((qty / max) * (HEAT.length - 2))) : 0;
                    return (
                      <td
                        key={s}
                        style={{ background: qty ? HEAT[level] : "#f6f6f9", color: level >= 4 ? "#fff" : "var(--sa-ink)" }}
                        {...bind(
                          <>
                            <div className="sa-tip-title">{products[row.m].name} · {finishLabel(row.m, row.f)} · talla {s}</div>
                            <TipRow label="Vendidos" value={qty.toLocaleString("es-CO")} />
                          </>,
                        )}
                      >
                        {qty || ""}
                      </td>
                    );
                  })}
                  <td className="sa-heat-total">{total}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="sa-scale">
        <span>Menos</span>
        <span className="sa-scale-bar" />
        <span>Más</span>
      </div>
    </>
  );
}

function RingInsights({ view }: { view: RingView }) {
  const items: { icon: string; text: ReactNode; sub: string }[] = [];

  const colors = [...view.byColor.entries()].sort((a, b) => b[1] - a[1]);
  if (colors[0]?.[1]) {
    const [id, qty] = colors[0];
    items.push({
      icon: "🎨",
      text: <>El color que más sale es <b>{finishes[id].title}</b>.</>,
      sub: `${qty} anillos · ${pct(qty, view.now.rings)} del total`,
    });
  }

  const sizes = [...view.bySize.entries()].sort((a, b) => b[1] - a[1]);
  if (sizes[0]) {
    const [size, qty] = sizes[0];
    const near = (view.bySize.get(size - 1) ?? 0) + qty + (view.bySize.get(size + 1) ?? 0);
    items.push({
      icon: "💍",
      text: <>Tu talla estrella es la <b>{size}</b>.</>,
      sub: `${pct(qty, view.sizedTotal)} sola; con ${size - 1} y ${size + 1}, ${pct(near, view.sizedTotal)}`,
    });
  } else if (view.pendingSize) {
    items.push({
      icon: "📏",
      text: <>Todavía no hay tallas confirmadas.</>,
      sub: `${view.pendingSize} anillos esperan el medidor`,
    });
  }

  const models = catalog.map((p) => ({ p, qty: view.byModel[p.id] })).sort((a, b) => b.qty - a.qty);
  if (models[0]?.qty) {
    const lead = models[0];
    const other = models[1];
    items.push({
      icon: "✨",
      text: (
        <>
          <b>{lead.p.name}</b> lidera{other && other.qty ? <> con {pct(lead.qty, view.now.rings)}</> : null}.
        </>
      ),
      sub: other && other.qty
        ? `${other.p.name} lleva ${other.qty} (${pct(other.qty, view.now.rings)})`
        : `${lead.p.line}: ${lead.qty} anillos`,
    });
  }

  if (!items.length) return null;
  return (
    <div className="sa-insights">
      {items.map((item, index) => (
        <article key={index} className="sa-card sa-insight sa-fade">
          <span className="sa-insight-ico" aria-hidden>{item.icon}</span>
          <div>
            <p>{item.text}</p>
            <small>{item.sub}</small>
          </div>
        </article>
      ))}
    </div>
  );
}
