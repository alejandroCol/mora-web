"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrandLoader } from "@/components/brand/BrandLoader";
import { formatDay, formatFinanceMoney, todayISO } from "@/commerce/finance";
import {
  BANK_INFLOW_SOURCE_LABEL,
  BANK_INFLOW_SOURCES,
  addiTiming,
  addiTimingLabel,
  amountsClose,
  suggestMatches,
  type AddiLine,
  type AddiPayout,
  type BankInflow,
  type BankInflowSource,
  type IncomeBoard,
  type StatementDraft,
} from "@/commerce/income";
import { useAdminAuth } from "../../AdminAuth";
import {
  Chip,
  CopInput,
  errorText,
  fieldClass,
  labelClass,
  MetricRow,
  Modal,
  monthPeriod,
  PeriodPicker,
  type Period,
} from "../gastos/shared";

type Lane = "open" | "matched" | "bank";
type AddiPreview = {
  fileName: string;
  payouts: { id: string; payDate: string; grossCop: number; netCop: number; lineCount: number; already: boolean }[];
  lines: number;
  imported: number;
  already: number;
  netCop: number;
};

const btn =
  "h-10 rounded-full px-4 text-[13px] disabled:opacity-40";
const solid = `${btn} bg-white text-[#0e0d14]`;
const ghost = `${btn} bg-white/10 text-white hover:bg-white/15`;

function payoutSub(payout: AddiPayout) {
  const bits: string[] = [];
  if (payout.grossCop > payout.netCop) bits.push(`de ${formatFinanceMoney(payout.grossCop)}`);
  if (payout.lineCount > 1) bits.push(`${payout.lineCount} ventas`);
  else if (payout.saleFrom) bits.push(`venta ${formatDay(payout.saleFrom)}`);
  return bits.join(" · ");
}

function inflowSub(inflow: BankInflow) {
  return [inflow.concept, inflow.reference].filter((part) => part && part !== "Abono").join(" · ");
}

export function IngresosView() {
  const { authorizedFetch } = useAdminAuth();
  const [period, setPeriod] = useState<Period>(() => monthPeriod());
  const [board, setBoard] = useState<IncomeBoard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lane, setLane] = useState<Lane>("open");
  const [busy, setBusy] = useState("");
  const [pickIn, setPickIn] = useState<string | null>(null);
  const [pickPay, setPickPay] = useState<string[]>([]);
  const [manual, setManual] = useState<BankInflow | "new" | null>(null);
  const [statement, setStatement] = useState<{ rows: (StatementDraft & { on: boolean })[] } | null>(null);
  const [addi, setAddi] = useState<{ file: File; preview: AddiPreview } | null>(null);
  const [detail, setDetail] = useState<AddiPayout | null>(null);
  const addiInput = useRef<HTMLInputElement>(null);
  const bankInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const res = await authorizedFetch(`/api/admin/finance/income?from=${period.from}&to=${period.to}`);
    const data = (await res.json()) as IncomeBoard & { ok?: boolean; error?: string };
    if (!res.ok || data.ok === false) throw new Error(data.error || "No se pudo abrir.");
    setBoard(data);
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

  const refresh = useCallback(async () => {
    await load().catch((err) => setError(err instanceof Error ? err.message : "No se pudo recargar."));
  }, [load]);

  const inflows = useMemo(() => board?.inflows ?? [], [board]);
  const payouts = useMemo(() => board?.payouts ?? [], [board]);
  const today = board?.today ?? todayISO();
  const suggestions = useMemo(() => suggestMatches(inflows, payouts), [inflows, payouts]);
  const inflowById = useMemo(() => new Map(inflows.map((row) => [row.id, row])), [inflows]);
  const payoutById = useMemo(() => new Map(payouts.map((row) => [row.id, row])), [payouts]);

  const pairs = suggestions
    .map((suggestion) => ({
      suggestion,
      inflow: inflowById.get(suggestion.inflowId),
      payouts: suggestion.payoutIds
        .map((id) => payoutById.get(id))
        .filter((row): row is AddiPayout => Boolean(row)),
    }))
    .filter((pair) => pair.inflow && pair.payouts.length);
  const suggestedIn = new Set(suggestions.map((row) => row.inflowId));
  const suggestedPay = new Set(suggestions.flatMap((row) => row.payoutIds));
  const loosePay = payouts
    .filter((row) => !row.matched && !suggestedPay.has(row.id))
    .sort((a, b) => a.payDate.localeCompare(b.payDate));
  const looseIn = inflows
    .filter((row) => !row.matched && !suggestedIn.has(row.id))
    .sort((a, b) => (a.date === b.date ? b.amountCop - a.amountCop : b.date.localeCompare(a.date)));
  const ready = pairs.filter((pair) => pair.suggestion.confident);

  const periodIn = inflows.filter((row) => row.inRange).reduce((sum, row) => sum + row.amountCop, 0);
  const addiHere = payouts.filter((row) => row.inRange);
  const matchedHere = addiHere.filter((row) => row.matched);
  const late = payouts.filter((row) => addiTiming(row, today) === "late");
  const waiting = payouts.filter((row) => addiTiming(row, today) === "waiting");
  const lateCop = late.reduce((sum, row) => sum + row.netCop, 0);
  const waitingCop = waiting.reduce((sum, row) => sum + row.netCop, 0);

  const pickedIn = pickIn ? inflowById.get(pickIn) : undefined;
  const pickedPays = pickPay.map((id) => payoutById.get(id)).filter((row): row is AddiPayout => Boolean(row));
  const pickedSum = pickedPays.reduce((sum, row) => sum + row.netCop, 0);

  function togglePay(id: string) {
    setPickPay((cur) => (cur.includes(id) ? cur.filter((item) => item !== id) : [...cur, id]));
  }

  async function run(key: string, task: () => Promise<void>) {
    setBusy(key);
    setError("");
    try {
      await task();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy("");
    }
  }

  async function link(inflowId: string, payoutIds: string[]) {
    await run("link", async () => {
      const res = await authorizedFetch("/api/admin/finance/income/match", {
        method: "POST",
        body: JSON.stringify({ action: "link", inflowId, payoutIds }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || data.ok === false) throw new Error(data.error || "No se pudo unir.");
      setPickIn(null);
      setPickPay([]);
      await refresh();
    });
  }

  async function linkReady() {
    await run("link-many", async () => {
      const res = await authorizedFetch("/api/admin/finance/income/match", {
        method: "POST",
        body: JSON.stringify({
          action: "link-many",
          pairs: ready.map((pair) => ({
            inflowId: pair.suggestion.inflowId,
            payoutIds: pair.suggestion.payoutIds,
          })),
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || data.ok === false) throw new Error(data.error || "No se pudo unir.");
      await refresh();
    });
  }

  async function readAddi(file: File) {
    await run("addi", async () => {
      const body = new FormData();
      body.set("file", file);
      const res = await authorizedFetch("/api/admin/finance/income/addi", { method: "POST", body });
      const data = (await res.json()) as AddiPreview & { ok?: boolean; error?: string };
      if (!res.ok || data.ok === false) throw new Error(data.error || "No pude leer el reporte.");
      setAddi({ file, preview: data });
    });
  }

  async function commitAddi() {
    if (!addi) return;
    await run("addi-save", async () => {
      const body = new FormData();
      body.set("file", addi.file);
      body.set("commit", "1");
      const res = await authorizedFetch("/api/admin/finance/income/addi", { method: "POST", body });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || data.ok === false) throw new Error(data.error || "No se pudo registrar.");
      setAddi(null);
      setLane("open");
      await refresh();
    });
  }

  async function readStatement(file: File) {
    await run("statement", async () => {
      const body = new FormData();
      body.set("file", file);
      const res = await authorizedFetch("/api/admin/finance/income/statement", { method: "POST", body });
      const data = (await res.json()) as { ok?: boolean; error?: string; rows?: StatementDraft[] };
      if (!res.ok || data.ok === false || !data.rows) throw new Error(data.error || "No pude leer el extracto.");
      setStatement({ rows: data.rows.map((row) => ({ ...row, on: true })) });
    });
  }

  async function commitStatement() {
    if (!statement) return;
    const rows = statement.rows.filter((row) => row.on);
    await run("statement-save", async () => {
      const res = await authorizedFetch("/api/admin/finance/income/inflows/batch", {
        method: "POST",
        body: JSON.stringify({ rows }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || data.ok === false) throw new Error(data.error || "No se pudo registrar.");
      setStatement(null);
      setLane("open");
      await refresh();
    });
  }

  const empty = !loading && inflows.length === 0 && payouts.length === 0;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-white/35">Ingresos</p>
          <h1 className="mt-2 font-display text-4xl tracking-[-0.05em]">Lo que entró.</h1>
          <p className="mt-2 max-w-xl text-sm leading-6 text-white/45">
            Extracto y reporte de Addi. Addi suelta el desembolso unos 7 días después de la venta.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => addiInput.current?.click()} disabled={Boolean(busy)} className={ghost}>
            Reporte Addi
          </button>
          <button type="button" onClick={() => bankInput.current?.click()} disabled={Boolean(busy)} className={ghost}>
            Extracto
          </button>
          <button type="button" onClick={() => setManual("new")} className={solid}>
            + Movimiento
          </button>
        </div>
      </div>
      <input
        ref={addiInput}
        type="file"
        accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void readAddi(file);
        }}
      />
      <input
        ref={bankInput}
        type="file"
        accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void readStatement(file);
        }}
      />

      <div className="mt-5">
        <PeriodPicker value={period} onChange={setPeriod} />
      </div>

      {error ? <p className="mt-4 text-sm text-red-300">{error}</p> : null}

      {loading && !board ? (
        <div className="mt-10 grid min-h-[40vh] place-items-center">
          <BrandLoader label="Abriendo ingresos" />
        </div>
      ) : (
        <div className={`mt-4 frame-in transition-opacity ${loading ? "opacity-50" : ""}`}>
          <MetricRow
            items={[
              {
                label: "En el banco",
                value: formatFinanceMoney(board?.balance.netCop ?? 0),
                hint: "entradas − salidas",
              },
              { label: "Entró", value: formatFinanceMoney(periodIn), hint: "en el periodo" },
              { label: "Salió", value: formatFinanceMoney(board?.periodOutCop ?? 0), hint: "en el periodo" },
              {
                label: "Por llegar",
                value: formatFinanceMoney(waitingCop),
                hint: waiting.length ? `${waiting.length} de Addi` : "Nada en camino",
              },
              {
                label: "Falta Addi",
                value: formatFinanceMoney(lateCop),
                hint: late.length ? `${late.length} sin ver en el banco` : "Al día",
                tone: lateCop > 0 ? "alert" : undefined,
              },
              {
                label: "Conciliado",
                value: formatFinanceMoney(matchedHere.reduce((sum, row) => sum + row.netCop, 0)),
                hint: addiHere.length ? `${matchedHere.length} de ${addiHere.length}` : "Sin reporte en el periodo",
              },
            ]}
          />

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <Chip active={lane === "open"} label="Por unir" count={payouts.filter((row) => !row.matched).length} onClick={() => setLane("open")} />
            <Chip active={lane === "matched"} label="Conciliados" count={matchedHere.length} onClick={() => setLane("matched")} />
            <Chip active={lane === "bank"} label="Banco" count={inflows.filter((row) => row.inRange).length} onClick={() => setLane("bank")} />
            {lane === "open" && ready.length > 1 ? (
              <button type="button" disabled={Boolean(busy)} onClick={() => void linkReady()} className={`${solid} ml-auto`}>
                Unir {ready.length} que cuadran
              </button>
            ) : null}
          </div>

          {empty ? (
            <p className="mt-6 rounded-[1.5rem] bg-white/[0.04] px-5 py-8 text-sm text-white/40">
              Sube el reporte de Addi o un extracto para ver qué ya está en la cuenta.
            </p>
          ) : lane === "open" ? (
            <div className="mt-4 space-y-3">
              {pairs.map((pair) =>
                pair.inflow ? (
                  <article
                    key={pair.suggestion.inflowId}
                    className="grid gap-2 rounded-[1.4rem] bg-white/[0.04] p-3 sm:grid-cols-[1fr_auto_1fr] sm:items-center"
                  >
                    <div className="space-y-2">
                      {pair.payouts.map((payout) => (
                        <Face
                          key={payout.id}
                          kicker={formatDay(payout.payDate)}
                          amount={formatFinanceMoney(payout.netCop)}
                          sub={payoutSub(payout)}
                          badge={pair.suggestion.confident ? addiTimingLabel(payout, today) : "Mismo valor"}
                          late={addiTiming(payout, today) === "late"}
                          selected={pickPay.includes(payout.id)}
                          onSelect={() => togglePay(payout.id)}
                          onOpen={() => setDetail(payout)}
                        />
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={() => void link(pair.inflow!.id, pair.payouts.map((row) => row.id))}
                      className="h-10 rounded-full bg-white px-4 text-[13px] text-[#0e0d14] disabled:opacity-40"
                    >
                      Unir
                    </button>
                    <Face
                      kicker={formatDay(pair.inflow.date)}
                      amount={formatFinanceMoney(pair.inflow.amountCop)}
                      sub={inflowSub(pair.inflow) || BANK_INFLOW_SOURCE_LABEL[pair.inflow.source]}
                      badge={BANK_INFLOW_SOURCE_LABEL[pair.inflow.source]}
                      selected={pickIn === pair.inflow.id}
                      onSelect={() => setPickIn(pair.inflow!.id)}
                      onOpen={() => setManual(pair.inflow!)}
                    />
                  </article>
                ) : null,
              )}

              {loosePay.length || looseIn.length ? (
                <div className="grid gap-4 lg:grid-cols-2">
                  <section>
                    <h2 className="px-1 text-[13px] text-white/45">Addi</h2>
                    <ul className="mt-2 space-y-2">
                      {loosePay.length ? (
                        loosePay.map((payout) => (
                          <li key={payout.id}>
                            <Face
                              kicker={formatDay(payout.payDate)}
                              amount={formatFinanceMoney(payout.netCop)}
                              sub={payoutSub(payout)}
                              badge={addiTimingLabel(payout, today)}
                              late={addiTiming(payout, today) === "late"}
                              selected={pickPay.includes(payout.id)}
                              onSelect={() => togglePay(payout.id)}
                              onOpen={() => setDetail(payout)}
                            />
                          </li>
                        ))
                      ) : (
                        <li className="rounded-2xl bg-white/[0.04] px-4 py-6 text-[13px] text-white/35">Addi al día.</li>
                      )}
                    </ul>
                  </section>
                  <section>
                    <h2 className="px-1 text-[13px] text-white/45">Banco</h2>
                    <ul className="mt-2 space-y-2">
                      {looseIn.length ? (
                        looseIn.map((inflow) => (
                          <li key={inflow.id}>
                            <Face
                              kicker={formatDay(inflow.date)}
                              amount={formatFinanceMoney(inflow.amountCop)}
                              sub={inflowSub(inflow) || BANK_INFLOW_SOURCE_LABEL[inflow.source]}
                              badge={BANK_INFLOW_SOURCE_LABEL[inflow.source]}
                              selected={pickIn === inflow.id}
                              onSelect={() => setPickIn((cur) => (cur === inflow.id ? null : inflow.id))}
                              onOpen={() => setManual(inflow)}
                            />
                          </li>
                        ))
                      ) : (
                        <li className="rounded-2xl bg-white/[0.04] px-4 py-6 text-[13px] text-white/35">
                          Sin abonos sueltos.
                        </li>
                      )}
                    </ul>
                  </section>
                </div>
              ) : pairs.length === 0 ? (
                <p className="rounded-[1.5rem] bg-white/[0.04] px-5 py-8 text-sm text-white/40">Nada por unir.</p>
              ) : null}
            </div>
          ) : lane === "matched" ? (
            <ul className="mt-4 space-y-2">
              {matchedHere.length ? (
                matchedHere.map((payout) => {
                  const inflow = inflows.find((row) => row.addiPayoutIds.includes(payout.id));
                  return (
                    <li key={payout.id}>
                      <Face
                        kicker={formatDay(payout.payDate)}
                        amount={formatFinanceMoney(payout.netCop)}
                        sub={inflow ? `Banco ${formatDay(inflow.date)}` : payoutSub(payout)}
                        badge="En el banco"
                        onSelect={() => setDetail(payout)}
                        onOpen={() => setDetail(payout)}
                      />
                    </li>
                  );
                })
              ) : (
                <li className="rounded-[1.5rem] bg-white/[0.04] px-5 py-8 text-sm text-white/40">
                  En este periodo todavía no hay desembolsos unidos al banco.
                </li>
              )}
            </ul>
          ) : (
            <ul className="mt-4 space-y-2">
              {inflows.filter((row) => row.inRange).length ? (
                inflows
                  .filter((row) => row.inRange)
                  .map((inflow) => (
                    <li key={inflow.id}>
                      <Face
                        kicker={formatDay(inflow.date)}
                        amount={formatFinanceMoney(inflow.amountCop)}
                        sub={inflowSub(inflow) || BANK_INFLOW_SOURCE_LABEL[inflow.source]}
                        badge={inflow.matched ? "Unido" : BANK_INFLOW_SOURCE_LABEL[inflow.source]}
                        onSelect={() => setManual(inflow)}
                        onOpen={() => setManual(inflow)}
                      />
                    </li>
                  ))
              ) : (
                <li className="rounded-[1.5rem] bg-white/[0.04] px-5 py-8 text-sm text-white/40">
                  Sin abonos en este periodo.
                </li>
              )}
            </ul>
          )}

          {pickedIn && pickedPays.length ? (
            <div className="fixed bottom-[calc(var(--admin-dock)+1rem)] left-1/2 z-40 flex w-[min(36rem,calc(100%-2rem))] -translate-x-1/2 items-center justify-between gap-3 rounded-full bg-white px-4 py-2 text-[#0e0d14] shadow-[0_12px_40px_rgba(0,0,0,0.35)] lg:bottom-6">
              <p className="min-w-0 truncate text-[13px]">
                {amountsClose(pickedIn.amountCop, pickedSum, Math.max(2, pickedPays.length))
                  ? `${formatFinanceMoney(pickedSum)} cuadra`
                  : `Diferencia ${formatFinanceMoney(Math.abs(pickedIn.amountCop - pickedSum))}`}
              </p>
              <div className="flex shrink-0 gap-2">
                <button type="button" onClick={() => { setPickIn(null); setPickPay([]); }} className="h-9 px-2 text-[13px] text-black/50">
                  Soltar
                </button>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => void link(pickedIn.id, pickedPays.map((row) => row.id))}
                  className="h-9 rounded-full bg-[#0e0d14] px-4 text-[13px] text-white disabled:opacity-40"
                >
                  Unir
                </button>
              </div>
            </div>
          ) : null}
        </div>
      )}

      {manual ? (
        <InflowForm
          key={manual === "new" ? "new" : manual.id}
          inflow={manual === "new" ? null : manual}
          onClose={() => setManual(null)}
          onSaved={async () => {
            setManual(null);
            await refresh();
          }}
        />
      ) : null}

      {statement ? (
        <Modal kicker="Extracto" title={`${statement.rows.filter((row) => row.on).length} abonos`} onClose={() => setStatement(null)}>
          <ul className="mt-5 max-h-[50vh] space-y-1 overflow-y-auto">
            {statement.rows.map((row, index) => (
              <li key={`${row.date}-${row.amountCop}-${index}`}>
                <label className="flex cursor-pointer items-center gap-3 rounded-2xl px-2 py-2 hover:bg-white/[0.04]">
                  <input
                    type="checkbox"
                    checked={row.on}
                    onChange={() =>
                      setStatement((cur) =>
                        cur
                          ? {
                              rows: cur.rows.map((item, at) => (at === index ? { ...item, on: !item.on } : item)),
                            }
                          : cur,
                      )
                    }
                    className="h-4 w-4 accent-white"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px]">{row.concept}</span>
                    <span className="text-[12px] text-white/40">
                      {formatDay(row.date)} · {BANK_INFLOW_SOURCE_LABEL[row.source]}
                    </span>
                  </span>
                  <span className="shrink-0 tabular-nums text-[14px]">{formatFinanceMoney(row.amountCop)}</span>
                </label>
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={Boolean(busy) || !statement.rows.some((row) => row.on)}
            onClick={() => void commitStatement()}
            className={`${solid} mt-5 w-full`}
          >
            Registrar
          </button>
        </Modal>
      ) : null}

      {addi ? (
        <Modal
          kicker="Addi"
          title={addi.preview.imported ? `${addi.preview.imported} desembolsos` : "Ya estaban"}
          onClose={() => setAddi(null)}
        >
          <p className="mt-3 text-[13px] text-white/45">
            {formatFinanceMoney(addi.preview.netCop)}
            {addi.preview.already ? ` · ${addi.preview.already} ya registrados` : ""}
            {addi.preview.lines ? ` · ${addi.preview.lines} ventas` : ""}
          </p>
          <ul className="mt-4 max-h-[50vh] space-y-2 overflow-y-auto">
            {addi.preview.payouts.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-3 rounded-2xl bg-white/[0.04] px-3 py-2.5">
                <span>
                  <span className="block text-[14px]">{formatDay(row.payDate)}</span>
                  <span className="text-[12px] text-white/40">
                    {row.lineCount ? `${row.lineCount} ventas` : "Desembolso"}
                    {row.already ? " · ya estaba" : ""}
                  </span>
                </span>
                <span className="tabular-nums">{formatFinanceMoney(row.netCop)}</span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={Boolean(busy) || addi.preview.imported === 0}
            onClick={() => void commitAddi()}
            className={`${solid} mt-5 w-full`}
          >
            Registrar los nuevos
          </button>
        </Modal>
      ) : null}

      {detail ? (
        <PayoutDetail
          key={detail.id}
          payout={detail}
          inflow={inflows.find((row) => row.id === detail.inflowId || row.addiPayoutIds.includes(detail.id))}
          onClose={() => setDetail(null)}
          onChanged={async () => {
            setDetail(null);
            await refresh();
          }}
        />
      ) : null}
    </div>
  );
}

function Face({
  kicker,
  amount,
  sub,
  badge,
  late,
  selected,
  onSelect,
  onOpen,
}: {
  kicker: string;
  amount: string;
  sub?: string;
  badge?: string;
  late?: boolean;
  selected?: boolean;
  onSelect: () => void;
  onOpen?: () => void;
}) {
  return (
    <div className={`rounded-2xl px-3.5 py-3 ${selected ? "bg-white/12 ring-1 ring-white/30" : "bg-white/[0.045]"}`}>
      <button type="button" onClick={onSelect} className="w-full text-left">
        <span className="flex items-start justify-between gap-3">
          <span className="text-[12px] text-white/45">{kicker}</span>
          {badge ? <span className={`text-[11px] ${late ? "text-amber-200" : "text-white/40"}`}>{badge}</span> : null}
        </span>
        <span className="mt-1 block text-[20px] font-medium tabular-nums tracking-[-0.03em]">{amount}</span>
        {sub ? <span className="mt-0.5 block truncate text-[12px] text-white/40">{sub}</span> : null}
      </button>
      {onOpen ? (
        <button type="button" onClick={onOpen} className="mt-2 text-[12px] text-white/45 hover:text-white">
          Detalle
        </button>
      ) : null}
    </div>
  );
}

function InflowForm({
  inflow,
  onClose,
  onSaved,
}: {
  inflow: BankInflow | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { authorizedFetch } = useAdminAuth();
  const [date, setDate] = useState(inflow?.date ?? todayISO());
  const [amount, setAmount] = useState(inflow?.amountCop ?? 0);
  const [source, setSource] = useState<BankInflowSource>(inflow?.source ?? "addi");
  const [concept, setConcept] = useState(inflow?.concept ?? "");
  const [reference, setReference] = useState(inflow?.reference ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [arm, setArm] = useState(false);

  async function save() {
    setBusy(true);
    setError("");
    try {
      const res = await authorizedFetch(inflow ? `/api/admin/finance/income/inflows/${inflow.id}` : "/api/admin/finance/income/inflows", {
        method: inflow ? "PATCH" : "POST",
        body: JSON.stringify({ date, amountCop: amount, source, concept, reference }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || data.ok === false) throw new Error(data.error || "No se pudo guardar.");
      await onSaved();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  async function remove() {
    if (!inflow) return;
    setBusy(true);
    setError("");
    try {
      const res = await authorizedFetch(`/api/admin/finance/income/inflows/${inflow.id}`, { method: "DELETE" });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || data.ok === false) throw new Error(data.error || "No se pudo borrar.");
      await onSaved();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  async function unlink() {
    if (!inflow) return;
    setBusy(true);
    setError("");
    try {
      const res = await authorizedFetch("/api/admin/finance/income/match", {
        method: "POST",
        body: JSON.stringify({ action: "unlink", inflowId: inflow.id }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || data.ok === false) throw new Error(data.error || "No se pudo separar.");
      await onSaved();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <Modal kicker="Banco" title={inflow ? "Movimiento" : "Nuevo movimiento"} onClose={onClose}>
      <label className="mt-5 block">
        <span className={labelClass}>Fecha</span>
        <input type="date" value={date} onChange={(event) => setDate(event.target.value)} className={`${fieldClass} mt-2`} />
      </label>
      <label className="mt-4 block">
        <span className={labelClass}>Valor</span>
        <CopInput value={amount} onChange={setAmount} ariaLabel="Valor del abono" />
      </label>
      <div className="mt-4 flex flex-wrap gap-2">
        {BANK_INFLOW_SOURCES.map((id) => (
          <Chip key={id} active={source === id} label={BANK_INFLOW_SOURCE_LABEL[id]} onClick={() => setSource(id)} />
        ))}
      </div>
      <label className="mt-4 block">
        <span className={labelClass}>Concepto</span>
        <input value={concept} onChange={(event) => setConcept(event.target.value)} placeholder="Addi, Bold, transferencia…" className={`${fieldClass} mt-2`} />
      </label>
      <label className="mt-4 block">
        <span className={labelClass}>Referencia</span>
        <input value={reference} onChange={(event) => setReference(event.target.value)} className={`${fieldClass} mt-2`} />
      </label>
      {error ? <p className="mt-3 text-sm text-red-300">{error}</p> : null}
      <button type="button" disabled={busy || amount <= 0 || !date} onClick={() => void save()} className={`${solid} mt-5 w-full`}>
        Guardar
      </button>
      {inflow?.matched ? (
        <button type="button" disabled={busy} onClick={() => void unlink()} className="mt-2 h-10 w-full text-[13px] text-white/50 hover:text-white">
          Separar de Addi
        </button>
      ) : null}
      {inflow ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => (arm ? void remove() : setArm(true))}
          className="mt-1 h-10 w-full text-[13px] text-red-300/80 hover:text-red-200"
        >
          {arm ? "Sí, borrar" : "Borrar"}
        </button>
      ) : null}
    </Modal>
  );
}

function PayoutDetail({
  payout,
  inflow,
  onClose,
  onChanged,
}: {
  payout: AddiPayout;
  inflow?: BankInflow;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const { authorizedFetch } = useAdminAuth();
  const [lines, setLines] = useState<AddiLine[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [arm, setArm] = useState(false);

  useEffect(() => {
    let alive = true;
    authorizedFetch(`/api/admin/finance/income/addi/${payout.id}`)
      .then(async (res) => {
        const data = (await res.json()) as { ok?: boolean; error?: string; lines?: AddiLine[] };
        if (!res.ok || data.ok === false) throw new Error(data.error || "No se pudo abrir.");
        if (alive) setLines(data.lines ?? []);
      })
      .catch((err) => alive && setError(err instanceof Error ? err.message : "No se pudo abrir."));
    return () => {
      alive = false;
    };
  }, [authorizedFetch, payout.id]);

  async function remove() {
    setBusy(true);
    setError("");
    try {
      const res = await authorizedFetch(`/api/admin/finance/income/addi/${payout.id}`, { method: "DELETE" });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || data.ok === false) throw new Error(data.error || "No se pudo quitar.");
      await onChanged();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  async function unlink() {
    if (!inflow) return;
    setBusy(true);
    try {
      const res = await authorizedFetch("/api/admin/finance/income/match", {
        method: "POST",
        body: JSON.stringify({ action: "unlink", inflowId: inflow.id }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || data.ok === false) throw new Error(data.error || "No se pudo separar.");
      await onChanged();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  const lag =
    payout.saleFrom && payout.payDate
      ? Math.round((Date.parse(`${payout.payDate}T00:00:00Z`) - Date.parse(`${payout.saleFrom}T00:00:00Z`)) / 86_400_000)
      : null;

  return (
    <Modal kicker="Addi" title={formatFinanceMoney(payout.netCop)} onClose={onClose}>
      <p className="mt-2 text-[13px] text-white/45">
        Paga {formatDay(payout.payDate)}
        {lag != null && lag >= 0 ? ` · ${lag} días después de la venta` : ""}
        {inflow ? ` · banco ${formatDay(inflow.date)}` : ""}
      </p>
      <div className="mt-4 grid grid-cols-3 gap-2">
        <Mini label="Venta" value={formatFinanceMoney(payout.grossCop)} />
        <Mini label="Tarifa" value={formatFinanceMoney(payout.feeCop)} />
        <Mini label="IVA" value={formatFinanceMoney(payout.taxCop)} />
      </div>
      {lines === null && !error ? <p className="mt-4 text-[13px] text-white/35">Abriendo las ventas…</p> : null}
      {lines?.length ? (
        <ul className="mt-4 max-h-[40vh] divide-y divide-white/6 overflow-y-auto">
          {lines.map((line) => (
            <li key={line.id} className="flex items-center justify-between gap-3 py-2.5">
              <span className="min-w-0">
                <span className="block truncate text-[14px]">
                  {line.document || line.creditId || "Venta"}
                  {line.installments ? ` · ${line.installments} cuotas` : ""}
                </span>
                <span className="block truncate text-[12px] text-white/40">
                  {line.saleDate ? formatDay(line.saleDate) : ""}
                  {line.orderRef ? ` · ${line.orderRef}` : ""}
                  {line.status ? ` · ${line.status}` : ""}
                </span>
              </span>
              <span className="shrink-0 text-right tabular-nums">
                <span className="block text-[14px]">{formatFinanceMoney(line.netCop)}</span>
                {line.grossCop !== line.netCop ? (
                  <span className="block text-[11px] text-white/35">{formatFinanceMoney(line.grossCop)}</span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="mt-3 text-sm text-red-300">{error}</p> : null}
      {inflow ? (
        <button type="button" disabled={busy} onClick={() => void unlink()} className="mt-4 h-10 w-full text-[13px] text-white/50 hover:text-white">
          Separar del banco
        </button>
      ) : null}
      <button
        type="button"
        disabled={busy}
        onClick={() => (arm ? void remove() : setArm(true))}
        className="mt-1 h-10 w-full text-[13px] text-red-300/80 hover:text-red-200"
      >
        {arm ? "Sí, quitar" : "Quitar desembolso"}
      </button>
    </Modal>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-white/[0.045] px-3 py-2">
      <p className="text-[10px] uppercase tracking-[0.12em] text-white/35">{label}</p>
      <p className="mt-1 truncate text-[13px] tabular-nums">{value}</p>
    </div>
  );
}
