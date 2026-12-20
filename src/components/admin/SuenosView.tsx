"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BrandLoader } from "@/components/brand/BrandLoader";
import { BODY_MAX, TITLE_MAX, readingMinutes } from "@/commerce/suenosText";
import {
  REJECT_KEYS,
  REPORT_REASON_LABEL,
  REVIEW_LABEL,
  REVIEW_NOTES,
  UNPUBLISH_KEYS,
  type ReviewNoteKey,
} from "@/commerce/suenosNotes";
import { useAdminAuth } from "./AdminAuth";

type Dream = {
  id: string;
  title: string;
  body: string;
  excerpt: string;
  alias: string;
  status: "pending" | "published" | "rejected";
  source: "text" | "voice";
  polished: boolean;
  flagged: boolean;
  editedByStaff: boolean;
  likeCount: number;
  viewCount: number;
  reportCount: number;
  wordCount: number;
  createdAt: number;
  publishedAt: number | null;
  reviewNote: string | null;
  reportReasons: Record<string, number>;
};

type Day = {
  day: string;
  views: number;
  likes: number;
  submissions: number;
  published: number;
  listOpens?: number;
};

type Stats = {
  days: number;
  submissions: number;
  published: number;
  views: number;
  likes: number;
  polishedPct: number;
  voicePct: number;
  viewsPerDream: number;
  pending: number;
  rejected: number;
  approvalPct: number | null;
  avgReviewMinutes: number | null;
  reportsTotal: number;
  reportsByReason: Record<string, number>;
  listOpens: number | null;
  series: Day[];
  topViewed: Dream[];
  topLiked: Dream[];
};

const TABS = [
  { id: "review", label: "Revisión" },
  { id: "published", label: "Publicados" },
  { id: "stats", label: "Analítica" },
] as const;
type Tab = (typeof TABS)[number]["id"];

const RANGES = [7, 30, 90] as const;

const BOOK_FONT = 'Charter, "Iowan Old Style", "Palatino Linotype", Georgia, serif';

const btnDark =
  "h-10 rounded-full bg-[#1d1d1f] px-5 text-[13px] text-white disabled:opacity-35";
const btnLight =
  "h-10 rounded-full bg-[var(--admin-field)] px-5 text-[13px] text-[var(--admin-ink)] disabled:opacity-35";
const btnDanger =
  "h-10 rounded-full px-4 text-[13px] text-[var(--admin-danger)] hover:bg-red-50 disabled:opacity-35";

function ago(ms: number) {
  const mins = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (mins < 60) return `hace ${Math.max(1, mins)} min`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  return `hace ${days} ${days === 1 ? "día" : "días"}`;
}

export function SuenosView() {
  const [tab, setTab] = useState<Tab>("review");
  return (
    <div className="ventas-app">
      <header>
        <p className="text-[11px] uppercase tracking-[0.16em] text-white/35">Alcance</p>
        <h1 className="mt-2 font-display text-4xl tracking-[-0.05em] text-[#f4f1ea]">Sueños.</h1>
        <p className="mt-2 max-w-xl text-sm leading-6 text-white/45">
          Los relatos de la comunidad. Nada se publica sin que alguien del equipo lo lea antes.
        </p>
      </header>
      <div
        role="tablist"
        aria-label="Secciones de Sueños"
        className="flex w-fit rounded-full bg-white p-0.5 text-[13px] shadow-[var(--admin-shadow)]"
      >
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`suenos-tab-${item.id}`}
            aria-controls="suenos-panel"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`h-9 rounded-full px-4 transition-colors ${
              tab === item.id ? "bg-[#1d1d1f] text-white" : "text-[var(--admin-muted)]"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="suenos-panel" aria-labelledby={`suenos-tab-${tab}`} className="grid gap-4">
        {tab === "review" ? <ReviewTab /> : tab === "published" ? <PublishedTab /> : <StatsTab />}
      </div>
    </div>
  );
}

function useDreams(status: "pending" | "published") {
  const { authorizedFetch } = useAdminAuth();
  const [dreams, setDreams] = useState<Dream[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void authorizedFetch(`/api/admin/suenos?status=${status}`)
      .then(async (res) => {
        const data = (await res.json()) as { dreams?: Dream[]; total?: number; error?: string };
        if (cancelled) return;
        if (data.dreams) {
          setDreams(data.dreams);
          setTotal(data.total ?? data.dreams.length);
          setError("");
        } else setError(data.error || "No se pudo abrir la lista.");
      })
      .catch(() => {
        if (!cancelled) setError("No se pudo abrir la lista.");
      });
    return () => {
      cancelled = true;
    };
  }, [authorizedFetch, status, tick]);

  const load = useCallback(() => setTick((value) => value + 1), []);

  return { dreams, setDreams, total, error, reload: load };
}

function useModerate(onDone: (dream: Dream) => void) {
  const { authorizedFetch } = useAdminAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = useCallback(
    async (payload: Record<string, unknown>) => {
      setBusy(true);
      setError("");
      try {
        const res = await authorizedFetch("/api/admin/suenos", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = (await res.json()) as { dream?: Dream; error?: string };
        if (data.dream) onDone(data.dream);
        else setError(data.error || "No se pudo guardar.");
      } catch {
        setError("No se pudo guardar.");
      } finally {
        setBusy(false);
      }
    },
    [authorizedFetch, onDone],
  );
  return { run, busy, error };
}

function Loading({ label }: { label: string }) {
  return (
    <div className="grid min-h-[30vh] place-items-center">
      <BrandLoader label={label} />
    </div>
  );
}

function useDetail(openId: string | null) {
  const { authorizedFetch } = useAdminAuth();
  const [detail, setDetail] = useState<Dream | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!openId) return;
    let cancelled = false;
    void authorizedFetch(`/api/admin/suenos?id=${encodeURIComponent(openId)}`)
      .then(async (res) => {
        const data = (await res.json()) as { dream?: Dream; error?: string };
        if (cancelled) return;
        if (data.dream) setDetail(data.dream);
        else setError(data.error || "No se pudo abrir el sueño.");
      })
      .catch(() => {
        if (!cancelled) setError("No se pudo abrir el sueño.");
      });
    return () => {
      cancelled = true;
    };
  }, [authorizedFetch, openId]);

  const reset = () => {
    setDetail(null);
    setError("");
  };
  return { detail: detail && detail.id === openId ? detail : null, error, reset };
}

function firstLine(body: string) {
  const line = body.split("\n").find((row) => row.trim()) ?? "";
  return line.length > 140 ? `${line.slice(0, 140).trimEnd()}…` : line;
}

function ReportReasons({ dream }: { dream: Dream }) {
  const entries = Object.entries(dream.reportReasons);
  if (dream.reportCount === 0) return null;
  return (
    <p className="text-[12px] text-[var(--admin-danger)]">
      {dream.reportCount} {dream.reportCount === 1 ? "reporte" : "reportes"}
      {entries.length > 0
        ? `: ${entries
            .sort((a, b) => b[1] - a[1])
            .map(([reason, n]) => `${REPORT_REASON_LABEL[reason] ?? reason} (${n})`)
            .join(", ")}`
        : ""}
    </p>
  );
}

function ReviewTab() {
  const { dreams, setDreams, total, error, reload } = useDreams("pending");
  const [openId, setOpenId] = useState<string | null>(null);
  const [after, setAfter] = useState<{ message: string; nextId: string | null } | null>(null);
  const { detail, error: detailError, reset } = useDetail(openId);
  const back = () => {
    setOpenId(null);
    reset();
  };

  const done = useCallback(
    (dream: Dream) => {
      const list = dreams ?? [];
      const index = list.findIndex((row) => row.id === dream.id);
      const next = list[index + 1] ?? list.find((row) => row.id !== dream.id) ?? null;
      setDreams((current) => (current ? current.filter((row) => row.id !== dream.id) : current));
      setOpenId(null);
      reset();
      setAfter({
        message: dream.status === "published" ? `Publicado: «${dream.title}».` : `Rechazado: «${dream.title}».`,
        nextId: next && next.id !== dream.id ? next.id : null,
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dreams, setDreams],
  );

  useEffect(() => {
    if (!after) return;
    const onKey = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null;
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      if (event.key === "Enter" || event.key.toLowerCase() === "n") {
        event.preventDefault();
        if (after.nextId) {
          setOpenId(after.nextId);
          setAfter(null);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [after]);

  if (!dreams) {
    return error ? (
      <p className="text-sm text-[var(--admin-danger)]">{error}</p>
    ) : (
      <Loading label="Abriendo la cola" />
    );
  }

  if (openId) {
    if (detail) {
      return (
        <Reader key={detail.id} dream={detail} mode="review" onBack={back} onDone={done} />
      );
    }
    return detailError ? (
      <div className="space-y-3">
        <p className="text-sm text-[var(--admin-danger)]">{detailError}</p>
        <button type="button" onClick={back} className={btnLight}>
          Volver a la cola
        </button>
      </div>
    ) : (
      <Loading label="Abriendo el relato" />
    );
  }

  return (
    <section className="space-y-3">
      {after ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[1.1rem] bg-white px-4 py-3 text-[13px] shadow-[var(--admin-shadow)]">
          <span>{after.message}</span>
          {after.nextId ? (
            <button
              type="button"
              autoFocus
              onClick={() => {
                setOpenId(after.nextId);
                setAfter(null);
              }}
              className={btnDark}
            >
              Siguiente <span className="ml-1 opacity-60">(Enter)</span>
            </button>
          ) : (
            <span className="text-[var(--admin-muted)]">No quedan más por revisar.</span>
          )}
        </div>
      ) : null}
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[13px] text-[var(--admin-muted)]">
          {dreams.length === 0
            ? "No hay nada por revisar."
            : `${total} por revisar. Primero los reportados y los marcados; luego los más antiguos.`}
          {total > dreams.length ? ` Mostrando ${dreams.length} de ${total}.` : ""}
        </p>
        <button type="button" onClick={() => reload()} className="text-[12px] text-[var(--admin-muted)] underline">
          Actualizar
        </button>
      </div>
      {dreams.map((dream) => (
        <button
          key={dream.id}
          type="button"
          onClick={() => {
            setOpenId(dream.id);
            setAfter(null);
          }}
          className="ventas-row block w-full text-left"
        >
          <div className="flex flex-wrap items-center gap-2">
            {dream.flagged ? <Tag tone="warn">Posibles datos personales</Tag> : null}
            {dream.source === "voice" ? <Tag>Dictado</Tag> : null}
            {dream.polished ? <Tag>Con Morita</Tag> : null}
          </div>
          <p className="mt-2 text-[15px] font-medium tracking-[-0.02em]">{dream.title}</p>
          {dream.excerpt ? (
            <p className="mt-1 text-[13px] leading-5 text-[var(--admin-muted)]" style={{ fontFamily: BOOK_FONT }}>
              {firstLine(dream.excerpt)}
            </p>
          ) : null}
          <p className="mt-1.5 text-[12px] text-[var(--admin-muted)]">
            {dream.alias} · {dream.wordCount} palabras · {ago(dream.createdAt)}
          </p>
          <ReportReasons dream={dream} />
        </button>
      ))}
    </section>
  );
}

function Tag({ children, tone }: { children: React.ReactNode; tone?: "danger" | "warn" }) {
  const cls =
    tone === "danger"
      ? "bg-red-50 text-[var(--admin-danger)]"
      : tone === "warn"
        ? "bg-amber-50 text-[#8a4b08]"
        : "bg-[var(--admin-field)] text-[var(--admin-muted)]";
  return <span className={`rounded-full px-2.5 py-0.5 text-[11px] ${cls}`}>{children}</span>;
}

/** Elige un motivo, muestra el texto exacto que verá la persona y pide confirmar. */
function ReasonPicker({
  verb,
  keys,
  busy,
  onConfirm,
  onCancel,
}: {
  verb: "Rechazar" | "Despublicar";
  keys: ReviewNoteKey[];
  busy: boolean;
  onConfirm: (key: ReviewNoteKey) => void;
  onCancel: () => void;
}) {
  const [key, setKey] = useState<ReviewNoteKey | null>(null);
  return (
    <div className="rounded-[1.1rem] bg-white p-4 shadow-[var(--admin-shadow)]">
      <p className="text-[13px]">Elige el motivo. La persona verá el texto tal cual.</p>
      <div role="radiogroup" aria-label="Motivo" className="mt-3 flex flex-wrap gap-2">
        {keys.map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={key === option}
            onClick={() => setKey(option)}
            className={`h-9 rounded-full px-4 text-[13px] ${
              key === option ? "bg-[#1d1d1f] text-white" : "bg-[var(--admin-field)]"
            }`}
          >
            {REVIEW_LABEL[option]}
          </button>
        ))}
      </div>
      {key ? (
        <p className="mt-3 rounded-xl bg-[var(--admin-field)] px-3 py-2.5 text-[14px] leading-6">
          <span className="block text-[11px] text-[var(--admin-muted)]">La persona verá</span>
          {REVIEW_NOTES[key]}
        </p>
      ) : null}
      <div className="mt-3 flex items-center gap-2">
        <button type="button" disabled={!key || busy} onClick={() => key && onConfirm(key)} className={btnDark}>
          {verb}
        </button>
        <button type="button" disabled={busy} onClick={onCancel} className={btnLight}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

function Reader({
  dream,
  mode,
  onBack,
  onDone,
}: {
  dream: Dream;
  mode: "review" | "published";
  onBack: () => void;
  onDone: (dream: Dream) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(dream.title);
  const [body, setBody] = useState(dream.body);
  const [reject, setReject] = useState(false);
  const { run, busy, error } = useModerate(onDone);

  const readOnly = mode === "published";
  const changed = !readOnly && (title !== dream.title || body !== dream.body);
  const paragraphs = useMemo(() => body.split(/\n+/).filter((p) => p.trim()), [body]);

  const publish = () =>
    void run({
      id: dream.id,
      action: "publish",
      ...(changed ? { title, body } : {}),
    });

  return (
    <section className="space-y-4">
      <button type="button" onClick={onBack} className="text-[13px] text-[var(--admin-muted)] underline">
        {readOnly ? "Volver a publicados" : "Volver a la cola"}
      </button>

      <article className="rounded-[1.1rem] bg-white px-5 py-8 shadow-[var(--admin-shadow)] sm:px-10 sm:py-12">
        <div className="mx-auto max-w-[38rem]">
          <div className="flex flex-wrap items-center gap-2">
            {dream.flagged ? <Tag tone="warn">Posibles datos personales: revisa con cuidado</Tag> : null}
            {dream.source === "voice" ? <Tag>Dictado</Tag> : null}
            {dream.polished ? <Tag>Mejorado con Morita</Tag> : null}
            {dream.editedByStaff ? <Tag>Editado por moderación</Tag> : null}
          </div>
          {dream.reportCount > 0 ? (
            <div className="mt-3 rounded-xl bg-red-50 px-3 py-2">
              <ReportReasons dream={dream} />
            </div>
          ) : null}

          {editing ? (
            <div className="mt-5 space-y-3">
              <label className="block text-[12px] text-[var(--admin-muted)]">
                Título
                <input
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  maxLength={TITLE_MAX}
                  className="mt-1 h-11 w-full rounded-xl bg-[var(--admin-field)] px-3 text-[17px] outline-none"
                  style={{ fontFamily: BOOK_FONT }}
                />
              </label>
              <label className="block text-[12px] text-[var(--admin-muted)]">
                Relato
                <textarea
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                  maxLength={BODY_MAX}
                  rows={16}
                  className="mt-1 w-full rounded-xl bg-[var(--admin-field)] p-3 text-[17px] leading-[1.7] outline-none"
                  style={{ fontFamily: BOOK_FONT }}
                />
              </label>
              <p className="text-[12px] text-[var(--admin-muted)]">
                Si cambias algo, la persona verá «Editado por moderación».
              </p>
            </div>
          ) : (
            <>
              <h2
                className="mt-5 text-[1.9rem] leading-[1.2] tracking-[-0.01em] text-[#1d1d1f]"
                style={{ fontFamily: BOOK_FONT }}
              >
                {title}
              </h2>
              <p className="mt-2 text-[13px] text-[var(--admin-muted)]">
                {dream.alias} · {dream.wordCount} palabras · {readingMinutes(dream.wordCount)} min de lectura
                {readOnly ? ` · ${dream.viewCount} vistas · ${dream.likeCount} likes` : ""}
              </p>
              <div
                className="mt-8 text-[1.15rem] leading-[1.75] text-[#26262a]"
                style={{ fontFamily: BOOK_FONT, hyphens: "auto" }}
                lang="es"
              >
                {paragraphs.map((text, index) => (
                  <p key={index} className={index === 0 ? "" : "mt-[1em] indent-[1.5em]"}>
                    {text}
                  </p>
                ))}
              </div>
            </>
          )}
        </div>
      </article>

      {reject ? (
        <ReasonPicker
          verb={readOnly ? "Despublicar" : "Rechazar"}
          keys={readOnly ? UNPUBLISH_KEYS : REJECT_KEYS}
          busy={busy}
          onCancel={() => setReject(false)}
          onConfirm={(key) =>
            void run({ id: dream.id, action: readOnly ? "unpublish" : "reject", note: key })
          }
        />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {readOnly ? null : (
            <>
              <button type="button" disabled={busy} onClick={publish} className={btnDark}>
                {changed ? "Publicar con mis cambios" : "Publicar"}
              </button>
              <button type="button" disabled={busy} onClick={() => setEditing((value) => !value)} className={btnLight}>
                {editing ? "Ver como se lee" : "Editar"}
              </button>
              {changed ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setTitle(dream.title);
                    setBody(dream.body);
                  }}
                  className={btnLight}
                >
                  Deshacer cambios
                </button>
              ) : null}
            </>
          )}
          <button type="button" disabled={busy} onClick={() => setReject(true)} className={btnDanger}>
            {readOnly ? "Despublicar" : "Rechazar"}
          </button>
        </div>
      )}
      {error ? <p className="text-[13px] text-[var(--admin-danger)]">{error}</p> : null}
    </section>
  );
}

function PublishedTab() {
  const { dreams, setDreams, total, error } = useDreams("published");
  const [onlyReported, setOnlyReported] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const { detail, error: detailError, reset } = useDetail(openId);

  const close = () => {
    setOpenId(null);
    reset();
  };

  const done = useCallback(
    (dream: Dream) => {
      setDreams((list) => (list ? list.filter((row) => row.id !== dream.id) : list));
      setOpenId(null);
      reset();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setDreams],
  );

  if (!dreams) {
    return error ? (
      <p className="text-sm text-[var(--admin-danger)]">{error}</p>
    ) : (
      <Loading label="Abriendo los publicados" />
    );
  }

  if (openId) {
    if (detail) {
      return <Reader key={detail.id} dream={detail} mode="published" onBack={close} onDone={done} />;
    }
    return detailError ? (
      <div className="space-y-3">
        <p className="text-sm text-[var(--admin-danger)]">{detailError}</p>
        <button type="button" onClick={close} className={btnLight}>
          Volver
        </button>
      </div>
    ) : (
      <Loading label="Abriendo el sueño" />
    );
  }

  if (dreams.length === 0) {
    return <p className="text-[13px] text-[var(--admin-muted)]">Aún no hay sueños publicados.</p>;
  }

  const reported = dreams.filter((row) => row.reportCount > 0);
  const shown = onlyReported ? reported : dreams;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-[13px] text-[var(--admin-muted)]">
          {total} publicados; los reportados van primero y después los más recientes.
          {total > dreams.length ? ` Mostrando ${dreams.length} de ${total}.` : ""} Abre uno para leerlo y, si hace falta, despublicarlo.
        </p>
        <div className="flex rounded-full bg-white p-0.5 text-[12px] shadow-[var(--admin-shadow)]">
          <button
            type="button"
            aria-pressed={!onlyReported}
            onClick={() => setOnlyReported(false)}
            className={`h-8 rounded-full px-3 ${!onlyReported ? "bg-[#1d1d1f] text-white" : "text-[var(--admin-muted)]"}`}
          >
            Todos
          </button>
          <button
            type="button"
            aria-pressed={onlyReported}
            onClick={() => setOnlyReported(true)}
            className={`h-8 rounded-full px-3 ${onlyReported ? "bg-[#1d1d1f] text-white" : "text-[var(--admin-muted)]"}`}
          >
            Reportados ({reported.length})
          </button>
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="text-[13px] text-[var(--admin-muted)]">No hay sueños reportados.</p>
      ) : null}
      {shown.map((dream) => (
        <button
          key={dream.id}
          type="button"
          onClick={() => setOpenId(dream.id)}
          className={`ventas-row block w-full text-left ${dream.reportCount > 0 ? "ring-1 ring-red-300" : ""}`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[15px] font-medium tracking-[-0.02em]">{dream.title}</p>
              <p className="mt-1 text-[12px] text-[var(--admin-muted)]">
                {dream.alias} · {dream.publishedAt ? ago(dream.publishedAt) : ""}
                {dream.editedByStaff ? " · editado por moderación" : ""}
              </p>
            </div>
            <dl className="flex gap-5 text-[12px] text-[var(--admin-muted)]">
              <Metric label="Vistas" value={dream.viewCount} />
              <Metric label="Likes" value={dream.likeCount} />
              <Metric label="Reportes" value={dream.reportCount} alert={dream.reportCount > 0} />
            </dl>
          </div>
          <div className="mt-1.5">
            <ReportReasons dream={dream} />
          </div>
        </button>
      ))}
    </section>
  );
}

function Metric({ label, value, alert }: { label: string; value: number; alert?: boolean }) {
  return (
    <div className="text-right">
      <dt>{label}</dt>
      <dd className={`mt-0.5 text-[15px] tabular-nums ${alert ? "font-semibold text-[var(--admin-danger)]" : "text-[var(--admin-ink)]"}`}>
        {value}
      </dd>
    </div>
  );
}

function StatsTab() {
  const { authorizedFetch } = useAdminAuth();
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const [loaded, setLoaded] = useState<{ days: number; stats?: Stats; error?: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void authorizedFetch(`/api/admin/suenos/stats?days=${days}`)
      .then(async (res) => {
        const data = (await res.json()) as { stats?: Stats; error?: string };
        if (cancelled) return;
        setLoaded(
          data.stats
            ? { days, stats: data.stats }
            : { days, error: data.error || "No se pudo abrir la analítica." },
        );
      })
      .catch(() => {
        if (!cancelled) setLoaded({ days, error: "No se pudo abrir la analítica." });
      });
    return () => {
      cancelled = true;
    };
  }, [authorizedFetch, days]);

  const current = loaded && loaded.days === days ? loaded : null;
  const stats = current?.stats ?? null;
  const error = current?.error ?? "";

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {RANGES.map((range) => (
          <button
            key={range}
            type="button"
            aria-pressed={days === range}
            onClick={() => setDays(range)}
            className={`h-10 rounded-full px-4 text-[12px] ${
              days === range ? "bg-white text-[#0e0d14]" : "bg-white/8 text-white/55"
            }`}
          >
            {range} días
          </button>
        ))}
      </div>
      {error ? (
        <p className="text-sm text-[var(--admin-danger)]">{error}</p>
      ) : !stats ? (
        <Loading label="Contando sueños" />
      ) : (
        <StatsBody stats={stats} />
      )}
    </section>
  );
}

function formatMinutes(min: number) {
  if (min < 60) return `${min} min`;
  const hours = min / 60;
  return hours < 48 ? `${Math.round(hours * 10) / 10} h` : `${Math.round(hours / 24)} días`;
}

function StatsBody({ stats }: { stats: Stats }) {
  const maxViews = Math.max(1, ...stats.series.map((day) => day.views));
  return (
    <>
      <div className="ventas-kpis">
        <Kpi label="Enviados" value={String(stats.submissions)} hint={`${stats.pending} esperando revisión`} />
        <Kpi label="Publicados" value={String(stats.published)} hint={`Últimos ${stats.days} días`} />
        <Kpi label="Vistas" value={String(stats.views)} hint={`${stats.viewsPerDream} por sueño publicado`} />
        <Kpi label="Likes" value={String(stats.likes)} hint={`Últimos ${stats.days} días`} />
        <Kpi
          label="Aperturas de la lista"
          value={stats.listOpens === null ? "—" : String(stats.listOpens)}
          hint={stats.listOpens === null ? "Aún sin datos" : `${stats.views} lecturas completas`}
        />
        <Kpi
          label="Tasa de aprobación"
          value={stats.approvalPct === null ? "—" : `${stats.approvalPct}%`}
          hint="Publicados entre decididos"
        />
        <Kpi
          label="Tiempo en revisión"
          value={stats.avgReviewMinutes === null ? "—" : formatMinutes(stats.avgReviewMinutes)}
          hint="Del envío a la decisión"
        />
        <Kpi label="Usaron Morita" value={`${stats.polishedPct}%`} hint="De los enviados" />
        <Kpi label="Dictaron por voz" value={`${stats.voicePct}%`} hint="De los enviados" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-[1.1rem] bg-white p-5 shadow-[var(--admin-shadow)]">
          <h2 className="text-[15px] font-medium tracking-[-0.02em]">Embudo de envíos</h2>
          <ul className="mt-4 space-y-3">
            {[
              { label: "Enviados", value: stats.submissions },
              { label: "Publicados", value: stats.published },
              { label: "Rechazados", value: stats.rejected },
            ].map((row) => (
              <li key={row.label}>
                <div className="flex items-baseline justify-between text-sm">
                  <span>{row.label}</span>
                  <span className="tabular-nums text-[var(--admin-muted)]">{row.value}</span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--admin-field)]">
                  <div
                    className="h-full rounded-full bg-[#1d1d1f]"
                    style={{ width: `${Math.min(100, (row.value / Math.max(1, stats.submissions)) * 100)}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </section>
        <section className="rounded-[1.1rem] bg-white p-5 shadow-[var(--admin-shadow)]">
          <h2 className="text-[15px] font-medium tracking-[-0.02em]">Reportes</h2>
          <p className="mt-1 text-[12px] text-[var(--admin-muted)]">
            {stats.reportsTotal} en sueños publicados o por revisar.
          </p>
          {Object.keys(stats.reportsByReason).length === 0 ? (
            <p className="mt-3 text-[13px] text-[var(--admin-muted)]">Sin reportes.</p>
          ) : (
            <ul className="mt-4 space-y-3">
              {Object.entries(stats.reportsByReason)
                .sort((a, b) => b[1] - a[1])
                .map(([reason, n]) => (
                  <li key={reason}>
                    <div className="flex items-baseline justify-between text-sm">
                      <span>{REPORT_REASON_LABEL[reason] ?? reason}</span>
                      <span className="tabular-nums text-[var(--admin-muted)]">{n}</span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--admin-field)]">
                      <div
                        className="h-full rounded-full bg-[var(--admin-danger)]"
                        style={{ width: `${(n / Math.max(1, ...Object.values(stats.reportsByReason))) * 100}%` }}
                      />
                    </div>
                  </li>
                ))}
            </ul>
          )}
        </section>
      </div>

      <section className="rounded-[1.1rem] bg-white p-5 shadow-[var(--admin-shadow)]">
        <h2 className="text-[15px] font-medium tracking-[-0.02em]">Vistas por día</h2>
        <div className="mt-5 flex h-40 items-end gap-[3px]" role="img"
          aria-label={`Vistas por día, ${stats.series.length} días: ${stats.views} en total, con un máximo de ${maxViews} en un día.`}>
          {stats.series.map((day) => (
            <div key={day.day} className="flex h-full flex-1 flex-col justify-end">
              <div
                className="rounded-t-[3px] bg-[#1d1d1f]"
                style={{ height: `${day.views > 0 ? Math.max(2, (day.views / maxViews) * 100) : 0}%` }}
                title={`${day.day} · ${day.views} vistas · ${day.likes} likes · ${day.submissions} enviados`}
              />
            </div>
          ))}
        </div>
        <div className="mt-2 flex justify-between text-[11px] text-[var(--admin-muted)]">
          <span>{stats.series[0]?.day}</span>
          <span>{stats.series[stats.series.length - 1]?.day}</span>
        </div>
        <p className="mt-3 text-[12px] text-[var(--admin-muted)]">Pasa el cursor por una barra para ver el detalle del día.</p>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <TopTable title="Más vistos" rows={stats.topViewed} value={(d) => d.viewCount} secondary={(d) => `${d.likeCount} likes`} />
        <TopTable title="Más queridos" rows={stats.topLiked} value={(d) => d.likeCount} secondary={(d) => `${d.viewCount} vistas`} />
      </div>
    </>
  );
}

function TopTable({
  title,
  rows,
  value,
  secondary,
}: {
  title: string;
  rows: Dream[];
  value: (dream: Dream) => number;
  secondary: (dream: Dream) => string;
}) {
  return (
    <section className="rounded-[1.1rem] bg-white p-5 shadow-[var(--admin-shadow)]">
      <h2 className="text-[15px] font-medium tracking-[-0.02em]">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-3 text-[13px] text-[var(--admin-muted)]">Aún no hay sueños publicados.</p>
      ) : (
        <ol className="mt-3 divide-y divide-[var(--admin-line)]">
          {rows.map((dream, index) => (
            <li key={dream.id} className="flex items-baseline gap-3 py-2.5 text-[13px]">
              <span className="w-5 text-[var(--admin-muted)] tabular-nums">{index + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{dream.title}</span>
                <span className="text-[12px] text-[var(--admin-muted)]">{secondary(dream)}</span>
              </span>
              <span className="tabular-nums">{value(dream)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Kpi({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="ventas-kpi">
      <p className="text-[11px] text-[var(--admin-muted)]">{label}</p>
      <p className="mt-2 text-[1.45rem] font-medium tracking-[-0.04em]">{value}</p>
      <p className="mt-1 text-[12px] text-[var(--admin-muted)]">{hint}</p>
    </div>
  );
}
