"use client";

import { useEffect, useState } from "react";
import { EXPENSE_CATEGORY_COLORS, type ExpenseCategoryDef } from "@/commerce/finance";
import { useAdminAuth } from "../AdminAuth";

type Row = ExpenseCategoryDef & { key: string };

type Response = { ok?: boolean; categories?: ExpenseCategoryDef[]; error?: string };

const fieldClass =
  "h-10 w-full rounded-xl bg-white/8 px-3 text-[13px] text-[#f4f1ea] placeholder:text-white/30 outline-none";

function toRows(categories: ExpenseCategoryDef[]): Row[] {
  return categories.map((row) => ({ ...row, key: row.id }));
}

function nextColor(rows: Row[]) {
  const used = new Set(rows.filter((row) => !row.archived).map((row) => row.color));
  return EXPENSE_CATEGORY_COLORS.find((color) => !used.has(color)) ?? EXPENSE_CATEGORY_COLORS[0];
}

/** Ajustes › Categorías de gastos. Lo que se anota en Presupuesto y se compara en Analítica. */
export function ExpenseCategoriesSettings() {
  const { authorizedFetch } = useAdminAuth();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [saved, setSaved] = useState<string>("");
  const [draftLabel, setDraftLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showArchived, setShowArchived] = useState(false);

  useEffect(() => {
    void authorizedFetch("/api/admin/finance/categories")
      .then((res) => res.json())
      .then((data: Response) => {
        if (data.ok && data.categories) {
          setRows(toRows(data.categories));
          setSaved(JSON.stringify(data.categories));
        } else setError(data.error || "No se pudieron leer las categorías.");
      })
      .catch(() => setError("No se pudieron leer las categorías."));
  }, [authorizedFetch]);

  const strip = (list: Row[]): ExpenseCategoryDef[] =>
    list.map((row) => ({
      id: row.id,
      label: row.label,
      hint: row.hint,
      color: row.color,
      archived: row.archived,
      builtIn: row.builtIn,
    }));
  const dirty = rows ? JSON.stringify(strip(rows)) !== saved : false;

  function patch(key: string, change: Partial<Row>) {
    setNotice("");
    setRows((current) => current?.map((row) => (row.key === key ? { ...row, ...change } : row)) ?? null);
  }

  function add() {
    const label = draftLabel.trim();
    if (!label || !rows) return;
    if (rows.some((row) => row.label.trim().toLowerCase() === label.toLowerCase())) {
      setError(`Ya existe «${label}».`);
      return;
    }
    setError("");
    setNotice("");
    setRows([
      ...rows,
      {
        key: `new-${Date.now()}`,
        id: "",
        label,
        hint: "",
        color: nextColor(rows),
        archived: false,
        builtIn: false,
      },
    ]);
    setDraftLabel("");
  }

  /** Al guardar, el servidor decide: sin gastos se borra, con gastos queda archivada. */
  function remove(row: Row) {
    setNotice("");
    setRows((current) => current?.filter((item) => item.key !== row.key) ?? null);
  }

  async function save() {
    if (!rows) return;
    setBusy(true);
    setError("");
    try {
      const res = await authorizedFetch("/api/admin/finance/categories", {
        method: "PUT",
        body: JSON.stringify({ categories: strip(rows) }),
      });
      const data = (await res.json()) as Response;
      if (!res.ok || !data.ok || !data.categories) throw new Error(data.error || "No se pudo guardar.");
      setRows(toRows(data.categories));
      setSaved(JSON.stringify(data.categories));
      setNotice("Guardado. Ya aparecen al anotar un gasto.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar.");
    } finally {
      setBusy(false);
    }
  }

  const active = rows?.filter((row) => !row.archived) ?? [];
  const archived = rows?.filter((row) => row.archived) ?? [];

  return (
    <section id="categorias" className="mt-10 scroll-mt-24">
      <p className="text-[11px] uppercase tracking-[0.16em] text-white/35">Presupuesto</p>
      <h2 className="mt-2 font-display text-2xl tracking-[-0.04em] text-[#f4f1ea]">
        Categorías de gastos.
      </h2>
      <p className="mt-2 text-sm leading-6 text-white/45">
        Con estas anotas cada egreso. En Ventas › Analítica ves cuánto se va en cada una frente a lo
        que vendes.
      </p>

      {!rows ? (
        <p className="mt-6 text-[13px] text-white/40">{error || "Cargando categorías…"}</p>
      ) : (
        <>
          <ul className="mt-6 space-y-2">
            {active.map((row) => (
              <li key={row.key} className="rounded-2xl bg-white/[0.05] px-3 py-3">
                <div className="flex items-center gap-3">
                  <ColorPicker value={row.color} onChange={(color) => patch(row.key, { color })} />
                  <input
                    value={row.label}
                    maxLength={40}
                    aria-label="Nombre de la categoría"
                    onChange={(event) => patch(row.key, { label: event.target.value })}
                    className={fieldClass}
                  />
                  {row.id === "other" ? (
                    <span className="shrink-0 px-2 text-[11px] text-white/35">Fija</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => (row.builtIn ? patch(row.key, { archived: true }) : remove(row))}
                      className="h-9 shrink-0 rounded-full px-3 text-[12px] text-white/45 hover:text-red-300"
                      title={row.builtIn ? "Archivar: deja de ofrecerse, los gastos viejos se conservan." : "Quitar"}
                    >
                      {row.builtIn ? "Archivar" : "Quitar"}
                    </button>
                  )}
                </div>
                <input
                  value={row.hint}
                  maxLength={140}
                  placeholder="Qué va aquí (opcional)"
                  aria-label="Descripción de la categoría"
                  onChange={(event) => patch(row.key, { hint: event.target.value })}
                  className="mt-2 h-9 w-full rounded-xl bg-transparent px-3 pl-11 text-[12px] text-white/50 placeholder:text-white/30 outline-none"
                />
              </li>
            ))}
          </ul>

          <form
            className="mt-3 flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              add();
            }}
          >
            <input
              value={draftLabel}
              maxLength={40}
              placeholder="Nueva categoría: Arriendo, Nómina, Empaques…"
              onChange={(event) => setDraftLabel(event.target.value)}
              className={fieldClass}
            />
            <button
              type="submit"
              disabled={!draftLabel.trim()}
              className="h-10 shrink-0 rounded-full bg-white/8 px-4 text-[12px] text-white/60 disabled:opacity-40"
            >
              Agregar
            </button>
          </form>

          {archived.length ? (
            <div className="mt-4">
              <button
                type="button"
                onClick={() => setShowArchived((value) => !value)}
                className="text-[12px] text-white/40 hover:text-white"
              >
                {showArchived ? "Ocultar" : "Ver"} archivadas ({archived.length})
              </button>
              {showArchived ? (
                <ul className="mt-2 space-y-1">
                  {archived.map((row) => (
                    <li
                      key={row.key}
                      className="flex items-center justify-between rounded-xl bg-white/[0.04] px-3 py-2 text-[13px] text-white/45"
                    >
                      <span className="inline-flex items-center gap-2">
                        <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: row.color }} />
                        {row.label}
                      </span>
                      <button
                        type="button"
                        onClick={() => patch(row.key, { archived: false })}
                        className="text-[12px] text-white/50 hover:text-white"
                      >
                        Restaurar
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          <div className="mt-5 flex items-center gap-3">
            <button
              type="button"
              disabled={!dirty || busy}
              onClick={() => void save()}
              className="h-10 rounded-full bg-[#0e0d14] px-5 text-[13px] text-white disabled:opacity-40"
            >
              {busy ? "Guardando…" : "Guardar categorías"}
            </button>
            {dirty ? (
              <span className="text-[12px] text-white/40">Cambios sin guardar.</span>
            ) : notice ? (
              <span className="text-[12px] text-white/45">{notice}</span>
            ) : null}
          </div>
          {error ? <p className="mt-3 text-[12px] text-red-300">{error}</p> : null}
          <p className="mt-3 text-[12px] leading-5 text-white/35">
            Quitar una categoría con gastos la archiva: sus gastos siguen contando con su nombre.
          </p>
        </>
      )}
    </section>
  );
}

function ColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative shrink-0">
      <button
        type="button"
        aria-label="Color de la categoría"
        onClick={() => setOpen((v) => !v)}
        className="grid h-8 w-8 place-items-center rounded-full bg-white/8"
      >
        <span className="h-4 w-4 rounded-full" style={{ background: value }} />
      </button>
      {open ? (
        <div className="absolute left-0 top-10 z-20 grid w-[10.5rem] grid-cols-5 gap-1.5 rounded-2xl bg-[var(--admin-card,#fff)] p-2 shadow-[0_8px_30px_rgba(0,0,0,0.14)]">
          {EXPENSE_CATEGORY_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={color}
              onClick={() => {
                onChange(color);
                setOpen(false);
              }}
              className={`h-7 w-7 rounded-full ${value === color ? "ring-2 ring-offset-2 ring-black/30" : ""}`}
              style={{ background: color }}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
