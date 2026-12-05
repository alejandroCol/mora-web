"use client";

import { useEffect, useRef, useState } from "react";
import {
  SURVEY_LINK_SLOT,
  SURVEY_MESSAGE_DEFAULT,
  SURVEY_MESSAGE_MAX,
  SURVEY_NAME_SLOT,
  surveyMessage,
} from "@/commerce/surveys";
import { useAdminAuth } from "./AdminAuth";

const SAMPLE_URL = "https://moraring.com/opina/k7m2p9x4qa";

type Settings = { message: string; updatedAt?: number };

/** El texto que el CRM escribe en el chat al tocar «Encuesta». */
export function SurveyMessageCard({ onSaved }: { onSaved: (message: string) => void }) {
  const { authorizedFetch } = useAdminAuth();
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let alive = true;
    void authorizedFetch("/api/admin/surveys/settings")
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; settings?: Settings };
        if (!res.ok || data.ok === false || !data.settings) throw new Error(data.error || "No se pudo leer el mensaje.");
        return data.settings.message;
      })
      .then(
        (message) => {
          if (alive) setSaved(message);
        },
        (problem: unknown) => {
          if (!alive) return;
          setSaved(SURVEY_MESSAGE_DEFAULT);
          setError(problem instanceof Error ? problem.message : "No se pudo leer el mensaje.");
        },
      );
    return () => {
      alive = false;
    };
  }, [authorizedFetch]);

  useEffect(() => {
    const el = area.current;
    if (!editing || !el) return;
    el.style.height = "0px";
    el.style.height = `${Math.max(96, el.scrollHeight)}px`;
  }, [draft, editing]);

  const current = editing ? draft : (saved ?? "");
  const dirty = editing && draft.trim() !== (saved ?? "").trim();
  const missingLink = !current.includes(SURVEY_LINK_SLOT);
  const preview = surveyMessage({ template: current, firstName: "Laura", url: SAMPLE_URL });
  const [before, after] = splitOnce(preview, SAMPLE_URL);

  function open() {
    setDraft(saved ?? SURVEY_MESSAGE_DEFAULT);
    setError("");
    setEditing(true);
    requestAnimationFrame(() => {
      const el = area.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }

  function insert(slot: string) {
    const el = area.current;
    const start = el?.selectionStart ?? draft.length;
    const end = el?.selectionEnd ?? draft.length;
    const left = draft.slice(0, start);
    const pad = left && !/\s$/.test(left) ? " " : "";
    const next = `${left}${pad}${slot}${draft.slice(end)}`.slice(0, SURVEY_MESSAGE_MAX);
    setDraft(next);
    const caret = Math.min(next.length, start + pad.length + slot.length);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(caret, caret);
    });
  }

  async function save() {
    if (!dirty || saving) return;
    setSaving(true);
    setError("");
    try {
      const res = await authorizedFetch("/api/admin/surveys/settings", {
        method: "PUT",
        body: JSON.stringify({ message: draft }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; settings?: Settings };
      if (!res.ok || data.ok === false || !data.settings) throw new Error(data.error || "No se pudo guardar.");
      setSaved(data.settings.message);
      setEditing(false);
      onSaved("Mensaje guardado. Sale así desde el próximo enlace.");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "No se pudo guardar.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="admin-sheet srv-msg">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-medium">Mensaje del enlace</p>
          <p className="mt-0.5 text-[12px] leading-5 text-[var(--admin-muted)]">
            Lo que se escribe en el chat al tocar «Encuesta». Puedes ajustarlo antes de enviarlo.
          </p>
        </div>
        {!editing && saved !== null ? (
          <button type="button" onClick={open} className="h-9 flex-none rounded-full bg-[var(--admin-field)] px-4 text-[12px]">
            Editar
          </button>
        ) : null}
      </div>

      {saved === null ? (
        <div className="srv-msg-skeleton" aria-hidden />
      ) : (
        <>
          {editing ? (
            <div className="srv-msg-editor">
              <textarea
                ref={area}
                value={draft}
                maxLength={SURVEY_MESSAGE_MAX}
                onChange={(event) => {
                  setDraft(event.target.value);
                  if (error) setError("");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                    event.preventDefault();
                    void save();
                  } else if (event.key === "Escape") {
                    setEditing(false);
                  }
                }}
                aria-label="Mensaje que acompaña al enlace"
                className="admin-input srv-msg-input"
              />
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="mr-0.5 text-[11px] text-[var(--admin-muted)]">Insertar</span>
                <button type="button" className="srv-slot" onClick={() => insert(SURVEY_NAME_SLOT)}>
                  Nombre
                </button>
                <button type="button" className="srv-slot" onClick={() => insert(SURVEY_LINK_SLOT)}>
                  Enlace
                </button>
                <span className="ml-auto text-[11px] tabular-nums text-[var(--admin-muted)]">
                  {draft.length}/{SURVEY_MESSAGE_MAX}
                </span>
              </div>
            </div>
          ) : null}

          <div className="srv-msg-preview">
            <p className="srv-msg-caption">{editing ? "Así se verá" : "Así sale"}</p>
            <div className="admin-bubble-out srv-msg-bubble">
              {before}
              {after !== null ? (
                <>
                  <span className="srv-msg-link">{SAMPLE_URL}</span>
                  {after}
                </>
              ) : null}
            </div>
            <p className="srv-msg-note">
              {[
                current.includes(SURVEY_NAME_SLOT) ? "«Nombre» se cambia por el del cliente; si no lo sabemos, se quita." : "",
                missingLink ? "Sin «Enlace», el enlace va al final." : "",
              ]
                .filter(Boolean)
                .join(" ")}
            </p>
          </div>

          {error ? <p className="mt-2 text-[12px] text-[var(--admin-danger)]">{error}</p> : null}

          {editing ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!dirty || saving}
                onClick={() => void save()}
                className="h-9 rounded-full bg-[#1d1d1f] px-4 text-[12px] text-white transition-opacity disabled:opacity-35"
              >
                {saving ? "Guardando…" : "Guardar"}
              </button>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="h-9 rounded-full px-3 text-[12px] text-[var(--admin-muted)] hover:bg-[var(--admin-field)]"
              >
                Cancelar
              </button>
              {draft.trim() !== SURVEY_MESSAGE_DEFAULT ? (
                <button
                  type="button"
                  onClick={() => {
                    setDraft(SURVEY_MESSAGE_DEFAULT);
                    area.current?.focus();
                  }}
                  className="ml-auto h-9 rounded-full px-3 text-[12px] text-[var(--admin-muted)] hover:bg-[var(--admin-field)]"
                >
                  Restaurar original
                </button>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

function splitOnce(value: string, needle: string): [string, string | null] {
  const at = value.indexOf(needle);
  return at < 0 ? [value, null] : [value.slice(0, at), value.slice(at + needle.length)];
}
