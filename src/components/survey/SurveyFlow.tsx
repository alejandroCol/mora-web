"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { BRAND } from "@/brand";
import { BrandLogo } from "@/components/brand/BrandLogo";
import {
  STAR_WORDS,
  SURVEY_COMMENT_MAX,
  SURVEY_COMMENT_MIN,
  SURVEY_COUPON_PERCENT,
  SURVEY_NAME_MAX,
  SURVEY_NAME_MIN,
  reviewerName,
  type SurveyInviteView,
} from "@/commerce/surveys";
import { looksLikePhoto, preparePhoto } from "./preparePhoto";

type Done = { coupon: string; firstName: string; emailSent: boolean; couponUsed?: boolean; again?: boolean };

type Reply = { ok?: boolean; error?: string; coupon?: string; firstName?: string; emailSent?: boolean; repeated?: boolean };

export type SurveyMode = { kind: "invite"; invite: SurveyInviteView | null } | { kind: "open"; enabled: boolean };

/** El enlace común no trae código: el cupón se recuerda en este teléfono para no perderlo al volver. */
const OPEN_KEY = "mora-opina-cupon";

function subscribeStorage(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

function readOpenCoupon() {
  try {
    return window.localStorage.getItem(OPEN_KEY);
  } catch {
    return null;
  }
}

function rememberOpenCoupon(done: Done) {
  try {
    window.localStorage.setItem(OPEN_KEY, JSON.stringify({ coupon: done.coupon, firstName: done.firstName }));
  } catch {
    /* modo privado de Safari */
  }
}

export function SurveyFlow({ mode }: { mode: SurveyMode }) {
  const invite = mode.kind === "invite" ? mode.invite : null;
  const [done, setDone] = useState<Done | null>(() =>
    invite?.answered
      ? {
          coupon: invite.answered.coupon,
          firstName: invite.answered.firstName,
          emailSent: false,
          couponUsed: invite.answered.couponUsed,
          again: true,
        }
      : null,
  );
  const stored = useSyncExternalStore(subscribeStorage, readOpenCoupon, () => null);
  const remembered = useMemo<Done | null>(() => {
    if (mode.kind !== "open" || !stored) return null;
    try {
      const data = JSON.parse(stored) as { coupon?: string; firstName?: string };
      return data.coupon ? { coupon: data.coupon, firstName: data.firstName ?? "", emailSent: false, again: true } : null;
    } catch {
      return null;
    }
  }, [mode.kind, stored]);
  const shown = done ?? remembered;

  let body;
  if (shown) body = <Thanks done={shown} />;
  else if (mode.kind === "open")
    body = mode.enabled ? (
      <SurveyForm
        onDone={(result) => {
          rememberOpenCoupon(result);
          setDone(result);
        }}
      />
    ) : (
      <Closed title="Esta encuesta está en pausa." text="Escríbenos y con gusto te escuchamos." />
    );
  else if (mode.invite) body = <SurveyForm invite={mode.invite} onDone={setDone} />;
  else body = <Closed title="Este enlace ya no está activo." text="Escríbenos y te enviamos uno nuevo." />;

  return (
    <main className="opn">
      <div className="opn-wash" aria-hidden />
      <header className="opn-head">
        <Link href="/" aria-label={BRAND.name}>
          <BrandLogo variant="wordmark" className="h-6 w-auto" priority />
        </Link>
      </header>
      {body}
    </main>
  );
}

/** XHR y no fetch: en datos móviles la foto tarda, y fetch no avisa cuánto lleva. */
function postSurvey(url: string, form: FormData, onProgress: (percent: number) => void) {
  return new Promise<Reply>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.timeout = 120_000;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
    };
    xhr.onload = () => {
      try {
        resolve(JSON.parse(xhr.responseText || "{}") as Reply);
      } catch {
        resolve({ ok: false });
      }
    };
    xhr.onerror = () => reject(new Error("network"));
    xhr.ontimeout = () => reject(new Error("timeout"));
    xhr.send(form);
  });
}

function tap() {
  try {
    navigator.vibrate?.(8);
  } catch {
    /* iOS no vibra desde la web */
  }
}

/** Sin `invite` es el enlace común: pide el nombre. */
function SurveyForm({ invite, onDone }: { invite?: SurveyInviteView; onDone: (done: Done) => void }) {
  const open = !invite;
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState("");
  const [name, setName] = useState("");
  const nameRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [missing, setMissing] = useState<"stars" | "comment" | "name" | null>(null);
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const starsRef = useRef<HTMLDivElement>(null);
  const inputId = useId();
  const rated = stars > 0;
  const happy = stars >= 4;
  const cleanName = name.trim().replace(/\s+/g, " ");

  useEffect(() => {
    const url = photo?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [photo]);

  useEffect(() => {
    if (!missing) return;
    const timer = window.setTimeout(() => setMissing(null), 1400);
    return () => window.clearTimeout(timer);
  }, [missing]);

  useEffect(() => {
    const el = commentRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.max(116, Math.min(el.scrollHeight, 240))}px`;
  }, [comment]);

  function rate(value: number) {
    const first = stars === 0;
    tap();
    setStars(value);
    setError("");
    if (!first) return;
    // En el celular no se abre el teclado solo: se acerca el comentario para que se vea el siguiente paso.
    window.setTimeout(() => {
      const el = commentRef.current;
      if (!el) return;
      if (window.matchMedia("(pointer: fine)").matches) el.focus({ preventScroll: true });
      else el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 420);
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    if (!looksLikePhoto(file)) {
      setError("Elige una foto de tu galería o tómala con la cámara.");
      return;
    }
    setError("");
    setPreparing(true);
    try {
      const blob = await preparePhoto(file);
      setPhoto({ blob, url: URL.createObjectURL(blob) });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "No pudimos abrir esa foto. Prueba con otra.");
    } finally {
      setPreparing(false);
    }
  }

  async function submit() {
    if (sending || preparing) return;
    if (!stars) {
      setError("Toca las estrellas para calificar.");
      setMissing("stars");
      starsRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (comment.trim().length < SURVEY_COMMENT_MIN) {
      setError("Cuéntanos un poco más, con unas palabras basta.");
      setMissing("comment");
      commentRef.current?.focus();
      return;
    }
    if (open && (cleanName.length < SURVEY_NAME_MIN || !/\p{L}/u.test(cleanName))) {
      setError("¿Cómo te llamas? Así firmamos tu reseña.");
      setMissing("name");
      nameRef.current?.focus();
      return;
    }
    setSending(true);
    setProgress(0);
    setError("");
    try {
      const form = new FormData();
      form.set("stars", String(stars));
      form.set("comment", comment.trim());
      if (open) form.set("name", cleanName);
      if (photo) form.set("photo", photo.blob, photo.blob.type === "image/png" ? "foto.png" : "foto.jpg");
      const endpoint = invite ? `/api/opina/${encodeURIComponent(invite.code)}` : "/api/opina";
      const data = await postSurvey(endpoint, form, setProgress);
      if (!data.ok || !data.coupon) {
        setError(data.error || "No pudimos enviar tu respuesta. Inténtalo de nuevo.");
        return;
      }
      tap();
      window.scrollTo({ top: 0, behavior: "smooth" });
      onDone({
        coupon: data.coupon,
        firstName: data.firstName || invite?.firstName || "",
        emailSent: Boolean(data.emailSent),
        again: data.repeated,
      });
    } catch {
      setError("Se cortó la conexión. Revisa tu internet e inténtalo de nuevo; tu respuesta sigue aquí.");
    } finally {
      setSending(false);
    }
  }

  const busyLabel = photo && progress > 0 && progress < 99 ? `Subiendo tu foto · ${progress} %` : "Enviando…";

  return (
    <form
      className="opn-sheet opn-enter"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="opn-body">
        <p className="opn-kicker">{invite?.firstName ? `Hola, ${invite.firstName}` : "Hola"}</p>
        <h1 className="opn-title">¿Cómo te va con tu Mora Ring?</h1>
        <p className="opn-sub">
          Un minuto y te regalamos <strong>{SURVEY_COUPON_PERCENT} %</strong> para tu próxima compra.
        </p>
        {invite?.orderNumber ? <p className="opn-order">Pedido {invite.orderNumber}</p> : null}

        <div ref={starsRef} className={`opn-rate ${missing === "stars" ? "is-missing" : ""}`}>
          <StarPicker value={stars} onChange={rate} />
          <p className="opn-rate-word" aria-live="polite">
            <span key={stars} className={stars ? "opn-word-in" : ""}>
              {stars ? STAR_WORDS[stars] : "Toca una estrella"}
            </span>
          </p>
        </div>

        <div className={`opn-reveal ${rated ? "is-open" : ""}`} aria-hidden={!rated} inert={!rated}>
          <div className="opn-reveal-inner">
            <label className={`opn-field ${missing === "comment" ? "is-missing" : ""}`}>
              <span className="opn-label">{happy ? "¿Qué es lo que más te gusta?" : "¿Qué podemos mejorar?"}</span>
              <textarea
                ref={commentRef}
                value={comment}
                maxLength={SURVEY_COMMENT_MAX}
                enterKeyHint="done"
                onChange={(event) => {
                  setComment(event.target.value);
                  if (error) setError("");
                }}
                placeholder={happy ? "Cómo duermes, la batería, lo cómodo que es…" : "Lo que no te convenció. Lo leemos todo."}
                className="opn-textarea"
              />
              {comment.length > SURVEY_COMMENT_MAX - 120 ? (
                <span className="opn-count">{SURVEY_COMMENT_MAX - comment.length}</span>
              ) : null}
            </label>

            {photo ? (
              <div className="opn-photo is-set">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photo.url} alt="Tu foto" className="opn-photo-img" />
                <div className="min-w-0 flex-1">
                  <p className="opn-photo-title">Foto lista</p>
                  <label htmlFor={inputId} className="opn-photo-link">
                    Cambiar
                  </label>
                </div>
                <button type="button" className="opn-photo-x" aria-label="Quitar foto" onClick={() => setPhoto(null)}>
                  <CloseGlyph />
                </button>
              </div>
            ) : (
              <label htmlFor={inputId} className={`opn-photo ${preparing ? "is-busy" : ""}`} aria-disabled={preparing}>
                <span className="opn-photo-ico" aria-hidden>
                  {preparing ? <span className="opn-spin" /> : <CameraGlyph />}
                </span>
                <span className="min-w-0 text-left">
                  <span className="opn-photo-title">{preparing ? "Preparando tu foto…" : "Agrega una foto"}</span>
                  <span className="opn-photo-hint">Opcional · de tu galería o con la cámara</span>
                </span>
              </label>
            )}
            {/* Visible para el navegador (no display:none): iOS y los navegadores internos abren mejor el selector desde un label. */}
            <input
              id={inputId}
              type="file"
              accept="image/*"
              className="opn-file"
              tabIndex={-1}
              disabled={preparing || sending}
              onChange={(event) => {
                void pick(event.target.files?.[0]);
                event.target.value = "";
              }}
            />

            {open ? (
              <label className={`opn-field ${missing === "name" ? "is-missing" : ""}`}>
                <span className="opn-label">Tu nombre</span>
                <input
                  ref={nameRef}
                  value={name}
                  maxLength={SURVEY_NAME_MAX}
                  autoComplete="name"
                  autoCapitalize="words"
                  enterKeyHint="send"
                  placeholder="Nombre y apellido"
                  onChange={(event) => {
                    setName(event.target.value);
                    if (error) setError("");
                  }}
                  className="opn-input"
                />
                <span className="opn-hint">
                  {cleanName.length >= SURVEY_NAME_MIN
                    ? `Si la publicamos, firma «${reviewerName(cleanName)}».`
                    : "Así firmamos tu reseña si la publicamos."}
                </span>
              </label>
            ) : null}
          </div>
        </div>
      </div>

      <div className="opn-dock">
        <p className={`opn-error ${error ? "is-on" : ""}`} role="alert">
          {error}
        </p>
        <button type="submit" className={`opn-cta ${rated ? "" : "is-quiet"}`} disabled={sending || preparing}>
          {sending ? (
            <>
              <span className="opn-spin is-light" aria-hidden /> {busyLabel}
            </>
          ) : (
            `Enviar y recibir mi ${SURVEY_COUPON_PERCENT} %`
          )}
        </button>
        {open ? null : <p className="opn-fine">Podemos mostrar tu comentario en la tienda con tu nombre.</p>}
      </div>
    </form>
  );
}

function StarPicker({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const [hover, setHover] = useState(0);
  const shown = hover || value;

  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      event.preventDefault();
      onChange(Math.min(5, (value || 0) + 1));
    } else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      event.preventDefault();
      onChange(Math.max(1, (value || 2) - 1));
    }
  }

  return (
    <div
      className="opn-stars"
      role="radiogroup"
      aria-label="Calificación de 1 a 5 estrellas"
      onKeyDown={onKey}
      onPointerLeave={() => setHover(0)}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} ${n === 1 ? "estrella" : "estrellas"} · ${STAR_WORDS[n]}`}
          tabIndex={value ? (value === n ? 0 : -1) : n === 1 ? 0 : -1}
          className={`opn-star ${n <= shown ? "is-on" : ""} ${n <= value ? "is-set" : ""}`}
          style={{ transitionDelay: hover ? "0ms" : `${(n - 1) * 45}ms`, animationDelay: `${(n - 1) * 45}ms` }}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") setHover(n);
          }}
          onClick={() => {
            setHover(0);
            onChange(n);
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M12 2.6c.38 0 .72.21.89.55l2.38 4.83 5.33.77c.82.12 1.15 1.13.55 1.71l-3.86 3.76.91 5.31c.14.82-.72 1.44-1.45 1.06L12 18.08l-4.77 2.51c-.73.38-1.59-.24-1.45-1.06l.91-5.31-3.86-3.76c-.6-.58-.27-1.59.55-1.71l5.33-.77 2.38-4.83c.17-.34.51-.55.89-.55Z" />
          </svg>
        </button>
      ))}
    </div>
  );
}

/** Navegadores internos (Instagram, algunos Android) no dejan usar el portapapeles moderno. */
async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    area.setSelectionRange(0, value.length);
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

function Thanks({ done }: { done: Done }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  async function copy() {
    const ok = await copyText(done.coupon);
    setFailed(!ok);
    if (!ok) return;
    tap();
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2200);
  }

  return (
    <section className="opn-sheet opn-done opn-enter" aria-live="polite">
      <div className="opn-body">
        <span className="opn-check" aria-hidden>
          <svg viewBox="0 0 52 52">
            <circle cx="26" cy="26" r="24" />
            <path d="M15.5 27.2 22.6 34l14-15.4" />
          </svg>
        </span>
        <h1 className="opn-title">{done.firstName ? `¡Gracias, ${done.firstName}!` : "¡Gracias!"}</h1>
        <p className="opn-sub">
          {done.again ? "Ya nos habías contado. Aquí sigue tu regalo." : "Lo que nos cuentas nos ayuda muchísimo. Este es tu regalo:"}
        </p>

        <div className="opn-ticket">
          <p className="opn-ticket-kicker">{SURVEY_COUPON_PERCENT} % en tu próxima compra</p>
          <button type="button" className="opn-ticket-code" onClick={() => void copy()} aria-label={`Copiar ${done.coupon}`}>
            {done.coupon}
          </button>
          <p className="opn-ticket-note">
            {done.couponUsed ? "Ya lo usaste. ¡Gracias por tu compra!" : done.emailSent ? "Un solo uso · también te llegó al correo" : "Un solo uso"}
          </p>
        </div>
        <p className="opn-fine">Pégalo en «¿Tienes un código de descuento?» al pagar.</p>
      </div>

      <div className="opn-dock">
        {failed ? <p className="opn-error is-on">No se pudo copiar. Mantén presionado el código y cópialo.</p> : null}
        {done.couponUsed ? null : (
          <button type="button" onClick={() => void copy()} className={`opn-cta ${copied ? "is-done" : ""}`}>
            {copied ? (
              <>
                <CheckGlyph /> Copiado
              </>
            ) : (
              "Copiar código"
            )}
          </button>
        )}
        <Link href="/" className="opn-ghost">
          Ir a la tienda
        </Link>
      </div>
    </section>
  );
}

function Closed({ title, text }: { title: string; text: string }) {
  return (
    <section className="opn-sheet opn-done opn-enter">
      <div className="opn-body">
        <h1 className="opn-title">{title}</h1>
        <p className="opn-sub">{text}</p>
      </div>
      <div className="opn-dock">
        <a href={BRAND.contact.whatsapp} className="opn-cta">
          Escribir por WhatsApp
        </a>
        <Link href="/" className="opn-ghost">
          Ir a la tienda
        </Link>
      </div>
    </section>
  );
}

function CameraGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
      <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.3l1.4-2h5.6l1.4 2h1.3A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5v-8Z" strokeLinejoin="round" />
      <circle cx="12" cy="12.5" r="3.4" />
    </svg>
  );
}

function CloseGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M7 7l10 10M17 7 7 17" strokeLinecap="round" />
    </svg>
  );
}

function CheckGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
      <path d="m5 12.5 4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
