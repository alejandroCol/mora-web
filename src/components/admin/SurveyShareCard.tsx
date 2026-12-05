"use client";

import { useEffect, useRef, useState } from "react";
import {
  SURVEY_COUPON_PERCENT,
  SURVEY_OPEN_PATH,
  SURVEY_OPEN_PER_DAY,
  SURVEY_OPEN_PER_IP_DAY,
} from "@/commerce/surveys";
import { siteUrl } from "@/lib/site";

const OPEN_URL = siteUrl(SURVEY_OPEN_PATH);

async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = value;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

/** El enlace que sirve para todos: historias, grupos, el empaque. Pide el nombre. */
export function SurveyShareCard({
  enabled,
  onToggle,
  onToast,
}: {
  /** `null` mientras carga. */
  enabled: boolean | null;
  onToggle: (next: boolean) => Promise<void>;
  onToast: (message: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [canShare, setCanShare] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => setCanShare(typeof navigator.share === "function"), 0);
    return () => {
      window.clearTimeout(id);
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, []);

  async function copy() {
    if (!(await copyText(OPEN_URL))) {
      onToast("No se pudo copiar. Selecciona el enlace y cópialo.");
      return;
    }
    setCopied(true);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1800);
  }

  async function share() {
    try {
      await navigator.share({
        title: "Cuéntanos cómo te va",
        text: `¿Cómo te va con tu Mora Ring? Cuéntanos en un minuto y te regalamos ${SURVEY_COUPON_PERCENT} % para tu próxima compra.`,
        url: OPEN_URL,
      });
    } catch {
      /* cerró la hoja de compartir */
    }
  }

  async function toggle() {
    if (enabled === null || busy) return;
    setBusy(true);
    try {
      await onToggle(!enabled);
      onToast(enabled ? "Enlace común en pausa. Quien lo abra verá que está en pausa." : "Enlace común activo.");
    } catch (problem) {
      onToast(problem instanceof Error ? problem.message : "No se pudo guardar.");
    } finally {
      setBusy(false);
    }
  }

  const live = enabled !== false;

  return (
    <section className="admin-sheet srv-msg">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-[14px] font-medium">
            Enlace común
            {enabled === null ? null : (
              <span className={`srv-state ${live ? "is-on" : ""}`}>{live ? "Activo" : "En pausa"}</span>
            )}
          </p>
          <p className="mt-0.5 text-[12px] leading-5 text-[var(--admin-muted)]">
            El mismo para todos: historias, grupos o el empaque. Pide el nombre y regala el mismo {SURVEY_COUPON_PERCENT} %.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={live}
          aria-label="Enlace común activo"
          disabled={enabled === null || busy}
          onClick={() => void toggle()}
          className={`relative mt-0.5 h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-40 ${
            live ? "bg-[#1d1d1f]" : "bg-[#d2d2d7]"
          }`}
        >
          <span
            aria-hidden
            className={`absolute left-0 top-0.5 h-6 w-6 rounded-full bg-[#fff] shadow-[0_1px_2px_rgba(0,0,0,0.2)] transition-transform ${
              live ? "translate-x-5" : "translate-x-0.5"
            }`}
          />
        </button>
      </div>

      <div className={`srv-share ${live ? "" : "is-off"}`}>
        <a href={OPEN_URL} target="_blank" rel="noreferrer" className="srv-share-url" title="Abrir el enlace">
          {OPEN_URL.replace(/^https?:\/\//, "")}
        </a>
        <button type="button" onClick={() => void copy()} className={`srv-share-btn ${copied ? "is-done" : ""}`}>
          {copied ? "Copiado" : "Copiar"}
        </button>
        {canShare ? (
          <button type="button" onClick={() => void share()} className="srv-share-btn">
            Compartir
          </button>
        ) : null}
      </div>
      <p className="mt-2 text-[11px] leading-5 text-[var(--admin-muted)]">
        Para cuidar los cupones: hasta {SURVEY_OPEN_PER_IP_DAY} respuestas al día por conexión y {SURVEY_OPEN_PER_DAY} al día en
        total. Las respuestas llegan aquí con la etiqueta «Enlace común».
      </p>
    </section>
  );
}
