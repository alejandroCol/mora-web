"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  SURVEY_MESSAGE_DEFAULT,
  reviewerName,
  type AdminSurvey,
  type SurveyPublish,
  type SurveySettings,
} from "@/commerce/surveys";
import { BrandLoader } from "@/components/brand/BrandLoader";
import { useAdminAuth } from "./AdminAuth";
import { SurveyMessageCard } from "./SurveyMessageCard";
import { SurveyShareCard } from "./SurveyShareCard";

type Filter = "all" | "pending" | "published";

type AuthorizedFetch = (input: RequestInfo, init?: RequestInit) => Promise<Response>;

function ago(at: number) {
  if (!at) return "";
  const mins = Math.round(Math.max(0, Date.now() - at) / 60_000);
  if (mins < 1) return "ahora";
  if (mins < 60) return `hace ${mins} min`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `hace ${days} d`;
  return new Date(at).toLocaleDateString("es-CO", { day: "numeric", month: "short" });
}

function fold(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export function SurveysView() {
  const { authorizedFetch } = useAdminAuth();
  const [surveys, setSurveys] = useState<AdminSurvey[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [viewing, setViewing] = useState<{ src: string; survey: AdminSurvey } | null>(null);
  const [settings, setSettings] = useState<SurveySettings | null>(null);
  const toastTimer = useRef<number | null>(null);

  const flash = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 2600);
  }, []);

  useEffect(
    () => () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  useEffect(() => {
    let alive = true;
    void authorizedFetch("/api/admin/surveys")
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; surveys?: AdminSurvey[] };
        if (!res.ok || data.ok === false) throw new Error(data.error || "No se pudieron leer las encuestas.");
        return data.surveys ?? [];
      })
      .then(
        (list) => {
          if (alive) setSurveys(list);
        },
        (problem: unknown) => {
          if (!alive) return;
          setSurveys([]);
          setError(problem instanceof Error ? problem.message : "No se pudieron leer las encuestas.");
        },
      );
    return () => {
      alive = false;
    };
  }, [authorizedFetch]);

  useEffect(() => {
    let alive = true;
    void authorizedFetch("/api/admin/surveys/settings")
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; settings?: SurveySettings };
        if (!res.ok || data.ok === false || !data.settings) throw new Error("settings");
        return data.settings;
      })
      .then(
        (next) => {
          if (alive) setSettings(next);
        },
        () => {
          if (alive) setSettings({ message: SURVEY_MESSAGE_DEFAULT, openEnabled: true });
        },
      );
    return () => {
      alive = false;
    };
  }, [authorizedFetch]);

  const saveSettings = useCallback(
    async (patch: Partial<Pick<SurveySettings, "message" | "openEnabled">>) => {
      const res = await authorizedFetch("/api/admin/surveys/settings", {
        method: "PUT",
        body: JSON.stringify(patch),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; settings?: SurveySettings };
      if (!res.ok || data.ok === false || !data.settings) throw new Error(data.error || "No se pudo guardar.");
      setSettings(data.settings);
    },
    [authorizedFetch],
  );

  useEffect(() => {
    if (!viewing) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setViewing(null);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [viewing]);

  const stats = useMemo(() => {
    const list = surveys ?? [];
    const total = list.length;
    const average = total ? list.reduce((sum, item) => sum + item.stars, 0) / total : 0;
    const spread = [5, 4, 3, 2, 1].map((stars) => ({
      stars,
      count: list.filter((item) => item.stars === stars).length,
    }));
    return {
      total,
      average,
      spread,
      published: list.filter((item) => item.publish !== "off").length,
      photos: list.filter((item) => item.hasPhoto).length,
      used: list.filter((item) => item.couponUsed).length,
    };
  }, [surveys]);

  const filtered = useMemo(() => {
    const q = fold(query.trim());
    return (surveys ?? []).filter((item) => {
      if (filter === "pending" && item.publish !== "off") return false;
      if (filter === "published" && item.publish === "off") return false;
      if (!q) return true;
      return fold(`${item.name} ${item.comment} ${item.orderNumber ?? ""} ${item.coupon} ${item.email}`).includes(q);
    });
  }, [surveys, filter, query]);

  async function publish(survey: AdminSurvey, next: SurveyPublish) {
    const previous = survey.publish;
    setBusy(survey.id);
    setError("");
    setSurveys((current) => current?.map((item) => (item.id === survey.id ? { ...item, publish: next } : item)) ?? current);
    try {
      const res = await authorizedFetch(`/api/admin/surveys/${survey.id}`, {
        method: "PATCH",
        body: JSON.stringify({ publish: next }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || data.ok === false) throw new Error(data.error || "No se pudo guardar.");
      flash(
        next === "off"
          ? "Ya no sale en la tienda."
          : previous === "off"
            ? next === "image"
              ? "Publicada con imagen. Sale de primera en Reseñas."
              : "Publicada. Sale de primera en Reseñas."
            : next === "image"
              ? "Ahora se ve con imagen."
              : "Ahora se ve sin imagen.",
      );
    } catch (problem) {
      setSurveys((current) => current?.map((item) => (item.id === survey.id ? { ...item, publish: previous } : item)) ?? current);
      setError(problem instanceof Error ? problem.message : "No se pudo guardar.");
    } finally {
      setBusy(null);
    }
  }

  const filters: { id: Filter; label: string; count: number }[] = [
    { id: "all", label: "Todas", count: stats.total },
    { id: "pending", label: "Sin publicar", count: stats.total - stats.published },
    { id: "published", label: "En la tienda", count: stats.published },
  ];

  return (
    <div className="ventas-app">
      <header>
        <p className="text-[11px] uppercase tracking-[0.16em] text-white/35">Alcance</p>
        <h1 className="mt-2 font-display text-4xl tracking-[-0.05em]">Encuestas.</h1>
        <p className="mt-2 max-w-xl text-sm leading-6 text-white/45">
          Lo que cuentan tus clientes desde el enlace del CRM. Cada respuesta gana un cupón de 10 % de un solo uso.
          Las que publiques salen de primeras en Reseñas de la tienda.
        </p>
      </header>

      <div className="ventas-kpis">
        <Kpi
          label="Promedio"
          value={stats.total ? stats.average.toLocaleString("es-CO", { maximumFractionDigits: 1, minimumFractionDigits: 1 }) : "—"}
          hint={`${stats.total} ${stats.total === 1 ? "respuesta" : "respuestas"}`}
          star={stats.total > 0}
        />
        <Kpi label="En la tienda" value={String(stats.published)} hint="Publicadas" />
        <Kpi label="Con foto" value={String(stats.photos)} hint="Subieron imagen" />
        <Kpi label="Cupones usados" value={String(stats.used)} hint={`de ${stats.total} entregados`} />
      </div>

      {stats.total > 0 ? (
        <div className="admin-sheet srv-spread">
          {stats.spread.map((row) => (
            <div key={row.stars} className="srv-spread-row">
              <span className="srv-spread-label">{row.stars}</span>
              <svg viewBox="0 0 12 12" className="srv-spread-star" aria-hidden>
                <path d="M6 .9 7.5 4.2l3.6.4-2.7 2.4.8 3.5L6 8.7l-3.2 1.8.8-3.5L.9 4.6l3.6-.4Z" />
              </svg>
              <span className="srv-spread-track">
                <span style={{ width: `${Math.round((row.count / stats.total) * 100)}%` }} />
              </span>
              <span className="srv-spread-count">{row.count}</span>
            </div>
          ))}
        </div>
      ) : null}

      <div className="srv-cards">
        <SurveyShareCard
          enabled={settings ? settings.openEnabled : null}
          onToggle={(openEnabled) => saveSettings({ openEnabled })}
          onToast={flash}
        />
        <SurveyMessageCard
          saved={settings ? settings.message : null}
          onSave={(message) => saveSettings({ message })}
          onSaved={flash}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {filters.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setFilter(item.id)}
            className={`rounded-full px-3 py-1.5 text-[12px] transition-colors ${
              filter === item.id ? "bg-[#1d1d1f] text-white" : "bg-white/8 text-white/55"
            }`}
          >
            {item.label}
            <span className="ml-1.5 opacity-60">{item.count}</span>
          </button>
        ))}
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Buscar nombre, comentario o pedido"
          className="ml-auto h-10 w-full max-w-xs rounded-full bg-white/8 px-4 text-[13px] outline-none"
        />
      </div>

      {error ? <p className="text-[13px] text-[var(--admin-danger)]">{error}</p> : null}

      {surveys === null ? (
        <div className="grid min-h-[20vh] place-items-center">
          <BrandLoader label="Cargando encuestas" />
        </div>
      ) : filtered.length === 0 ? (
        <p className="rounded-[1.25rem] bg-white px-5 py-8 text-[14px] text-[var(--admin-muted)] shadow-[var(--admin-shadow)]">
          {surveys.length === 0
            ? "Aún no hay respuestas. En un chat del CRM toca «Encuesta» y envía el enlace."
            : "Nada en este filtro."}
        </p>
      ) : (
        <ul className="grid gap-2">
          {filtered.map((survey) => (
            <SurveyRow
              key={survey.id}
              survey={survey}
              working={busy === survey.id}
              authorizedFetch={authorizedFetch}
              onPublish={(next) => void publish(survey, next)}
              onOpenPhoto={(src) => setViewing({ src, survey })}
            />
          ))}
        </ul>
      )}

      {viewing ? (
        <div className="crm-lightbox" role="dialog" aria-label="Foto de la encuesta" onClick={() => setViewing(null)}>
          <button type="button" className="crm-lightbox-close" aria-label="Cerrar">
            ×
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={viewing.src}
            alt={`Foto de ${viewing.survey.name}`}
            className="crm-lightbox-img srv-zoom"
            onClick={(event) => event.stopPropagation()}
          />
          <p className="crm-lightbox-caption">
            {viewing.survey.name} · {viewing.survey.stars} ★
          </p>
        </div>
      ) : null}

      {toast ? (
        <p className="srv-toast pointer-events-none fixed bottom-[calc(var(--admin-dock)+1rem)] left-1/2 z-50 -translate-x-1/2 rounded-full bg-[#1d1d1f] px-4 py-2 text-[12px] text-white shadow-lg lg:bottom-6">
          {toast}
        </p>
      ) : null}
    </div>
  );
}

function SurveyRow({
  survey,
  working,
  authorizedFetch,
  onPublish,
  onOpenPhoto,
}: {
  survey: AdminSurvey;
  working: boolean;
  authorizedFetch: AuthorizedFetch;
  onPublish: (next: SurveyPublish) => void;
  onOpenPhoto: (src: string) => void;
}) {
  const live = survey.publish !== "off";
  const coupon = survey.couponUsed ? "usado" : survey.couponPending ? "en checkout" : "sin usar";
  return (
    <li className={`ventas-row srv-row ${live ? "is-live" : ""}`}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Stars value={survey.stars} />
            <p className="text-[14px] font-medium">{survey.name}</p>
            {live ? (
              <span className="srv-live">En la tienda{survey.publish === "image" ? " · con imagen" : ""}</span>
            ) : null}
          </div>
          <p className="mt-1 text-[12px] text-[var(--admin-muted)]">
            {[
              survey.source === "open" ? "Enlace común" : "",
              survey.orderNumber ? `Pedido ${survey.orderNumber}` : "",
              ago(survey.createdAt),
              live ? `se ve como «${reviewerName(survey.name)}»` : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        {survey.hasPhoto ? <Thumb id={survey.id} authorizedFetch={authorizedFetch} onOpen={onOpenPhoto} /> : null}
      </div>

      <p className="mt-3 whitespace-pre-wrap break-words text-[14px] leading-6">{survey.comment}</p>

      <p className="mt-3 text-[11px] uppercase tracking-[0.08em] text-[var(--admin-muted)]">
        <span className="font-mono normal-case tracking-[0.04em] text-[var(--admin-ink)]">{survey.coupon}</span>
        {` · ${coupon} · ${
          survey.emailSent ? "también por correo" : survey.email ? "correo no salió" : "entregado en pantalla"
        }`}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {live ? (
          <>
            {survey.hasPhoto ? (
              <button
                type="button"
                disabled={working}
                onClick={() => onPublish(survey.publish === "image" ? "text" : "image")}
                className="h-9 rounded-full bg-[var(--admin-field)] px-4 text-[12px] disabled:opacity-40"
              >
                {survey.publish === "image" ? "Mostrar sin imagen" : "Mostrar con imagen"}
              </button>
            ) : null}
            <button
              type="button"
              disabled={working}
              onClick={() => onPublish("off")}
              className="h-9 rounded-full px-4 text-[12px] text-[var(--admin-danger)] hover:bg-red-50 disabled:opacity-40"
            >
              Quitar de la tienda
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={working}
              onClick={() => onPublish("text")}
              className="h-9 rounded-full bg-[#1d1d1f] px-4 text-[12px] text-white disabled:opacity-40"
            >
              Publicar reseña
            </button>
            {survey.hasPhoto ? (
              <button
                type="button"
                disabled={working}
                onClick={() => onPublish("image")}
                className="h-9 rounded-full bg-[var(--admin-field)] px-4 text-[12px] disabled:opacity-40"
              >
                Publicar con imagen
              </button>
            ) : null}
          </>
        )}
        {survey.conversationId ? (
          <Link
            href={`/superadmin/crm?c=${encodeURIComponent(survey.conversationId)}`}
            className="ml-auto h-9 rounded-full px-3 text-[12px] leading-9 text-[var(--admin-muted)] hover:bg-[var(--admin-field)]"
          >
            Ver chat
          </Link>
        ) : null}
      </div>
    </li>
  );
}

const thumbs = new Map<string, Promise<string>>();

function Thumb({ id, authorizedFetch, onOpen }: { id: string; authorizedFetch: AuthorizedFetch; onOpen: (src: string) => void }) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    let pending = thumbs.get(id);
    if (!pending) {
      pending = authorizedFetch(`/api/admin/surveys/${id}/photo`)
        .then((res) => (res.ok ? res.blob() : Promise.reject(new Error("photo"))))
        .then((blob) => URL.createObjectURL(blob));
      pending.catch(() => thumbs.delete(id));
      thumbs.set(id, pending);
    }
    pending.then(
      (url) => alive && setSrc(url),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [authorizedFetch, id]);

  if (failed) return <span className="srv-thumb is-empty">Sin foto</span>;
  return (
    <button type="button" className="srv-thumb" onClick={() => src && onOpen(src)} aria-label="Ver foto completa" disabled={!src}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" />
      ) : null}
    </button>
  );
}

function Stars({ value }: { value: number }) {
  return (
    <span className="srv-stars" role="img" aria-label={`${value} de 5 estrellas`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <svg key={n} viewBox="0 0 12 12" aria-hidden className={n <= value ? "" : "is-off"}>
          <path d="M6 .9 7.5 4.2l3.6.4-2.7 2.4.8 3.5L6 8.7l-3.2 1.8.8-3.5L.9 4.6l3.6-.4Z" />
        </svg>
      ))}
    </span>
  );
}

function Kpi({ label, value, hint, star }: { label: string; value: string; hint: string; star?: boolean }) {
  return (
    <div className="ventas-kpi">
      <p className="text-[11px] text-[var(--admin-muted)]">{label}</p>
      <p className="mt-1 flex items-center gap-1.5 text-[22px] font-semibold tracking-[-0.03em]">
        {value}
        {star ? (
          <svg viewBox="0 0 12 12" className="h-4 w-4 fill-[#ff9f0a]" aria-hidden>
            <path d="M6 .9 7.5 4.2l3.6.4-2.7 2.4.8 3.5L6 8.7l-3.2 1.8.8-3.5L.9 4.6l3.6-.4Z" />
          </svg>
        ) : null}
      </p>
      <p className="mt-1 text-[11px] text-[var(--admin-muted)]">{hint}</p>
    </div>
  );
}
