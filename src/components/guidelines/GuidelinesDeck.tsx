"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent,
} from "react";
import { isPrivilegedRole } from "@/commerce/roles";
import { AdminAuthProvider, useAdminAuth } from "@/components/admin/AdminAuth";
import { BrandLoader } from "@/components/brand/BrandLoader";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { SLIDES } from "./slides";
import "./guidelines.css";

const W = 1600;
const H = 900;
const LAST = SLIDES.length - 1;

export function GuidelinesDeck() {
  return (
    <AdminAuthProvider>
      <Gate />
    </AdminAuthProvider>
  );
}

const noop = () => () => {};

/** Vista de quien entra con el enlace compartido: sin cuenta y sin volver al panel. */
export function GuidelinesShared() {
  const mounted = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  if (!mounted) {
    return (
      <main className="gl-gate">
        <BrandLoader label="Abriendo la guía" />
      </main>
    );
  }
  return <GuidelinesSlides shared />;
}

function Gate() {
  const { user, loading, me } = useAdminAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user) router.replace("/acceso?next=/guidelines");
  }, [loading, user, router]);

  if (loading || !user) {
    return (
      <main className="gl-gate">
        <BrandLoader label="Entrando" />
      </main>
    );
  }

  if (!me || !isPrivilegedRole(me.role)) {
    return (
      <main className="gl-gate">
        <BrandLogo variant="wordmark" className="gl-gate-logo" />
        <p>Esta guía es solo para super admin.</p>
        <Link href="/superadmin" className="gl-gate-link">
          Volver al panel
        </Link>
      </main>
    );
  }

  return <GuidelinesSlides />;
}

function clamp(i: number) {
  return Math.min(LAST, Math.max(0, i));
}

function readHash() {
  if (typeof window === "undefined") return 0;
  const n = Number.parseInt(window.location.hash.slice(1), 10);
  return Number.isFinite(n) ? clamp(n - 1) : 0;
}

function fit() {
  if (typeof window === "undefined") return 1;
  return Math.min(window.innerWidth / W, window.innerHeight / H);
}

const pad = (n: number) => String(n).padStart(2, "0");

export function GuidelinesSlides({ shared = false }: { shared?: boolean }) {
  const [index, setIndex] = useState(readHash);
  const [dir, setDir] = useState<"next" | "prev">("next");
  const [scale, setScale] = useState(fit);
  const [grid, setGrid] = useState(false);
  const [idle, setIdle] = useState(false);
  const [full, setFull] = useState(false);
  const idleTimer = useRef(0);
  const swipe = useRef<{ x: number; y: number } | null>(null);

  function go(target: number) {
    const next = clamp(target);
    if (next === index) return;
    setDir(next > index ? "next" : "prev");
    setIndex(next);
  }

  function wake() {
    setIdle(false);
    window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setIdle(true), 2600);
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.();
  }

  useEffect(() => {
    const onResize = () => setScale(fit());
    const onHash = () => setIndex(readHash());
    const onFull = () => setFull(Boolean(document.fullscreenElement));
    window.addEventListener("resize", onResize);
    window.addEventListener("hashchange", onHash);
    document.addEventListener("fullscreenchange", onFull);
    idleTimer.current = window.setTimeout(() => setIdle(true), 3200);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("hashchange", onHash);
      document.removeEventListener("fullscreenchange", onFull);
      window.clearTimeout(idleTimer.current);
    };
  }, []);

  useEffect(() => {
    window.history.replaceState(null, "", `#${index + 1}`);
  }, [index]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if ((event.key === " " || event.key === "Enter") && tag === "BUTTON") return;
      switch (event.key) {
        case "ArrowRight":
        case "ArrowDown":
        case "PageDown":
        case " ":
          event.preventDefault();
          go(index + 1);
          break;
        case "ArrowLeft":
        case "ArrowUp":
        case "PageUp":
          event.preventDefault();
          go(index - 1);
          break;
        case "Home":
          go(0);
          break;
        case "End":
          go(LAST);
          break;
        case "f":
        case "F":
          toggleFullscreen();
          break;
        case "g":
        case "G":
          setGrid((open) => !open);
          break;
        case "Escape":
          setGrid(false);
          break;
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function onPointerDown(event: PointerEvent) {
    wake();
    if (event.pointerType === "mouse") return;
    swipe.current = { x: event.clientX, y: event.clientY };
  }

  function onPointerUp(event: PointerEvent) {
    const start = swipe.current;
    swipe.current = null;
    if (!start || grid) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy)) return;
    go(dx < 0 ? index + 1 : index - 1);
  }

  const slide = SLIDES[index];
  const Current = slide.Render;

  return (
    <main
      className={`gl-deck ${idle && !grid ? "is-idle" : ""}`}
      onPointerMove={wake}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
    >
      <div
        className="gl-stage"
        style={{ width: W, height: H, transform: `translate(-50%, -50%) scale(${scale})` }}
        aria-roledescription="diapositiva"
        aria-label={`${index + 1} de ${SLIDES.length}: ${slide.label}`}
      >
        <div key={index} className="gl-frame gl-live" data-dir={dir}>
          <Current />
        </div>
        {index > 0 && index < LAST ? (
          <footer className={`gl-folio gl-folio-${slide.tone}`}>
            <span>
              <BrandLogo variant="mark" className="gl-folio-mark" />
              Mora Ring · Guía para creadores
            </span>
            <span>
              {pad(index + 1)} / {pad(SLIDES.length)}
            </span>
          </footer>
        ) : null}
      </div>

      <nav className="gl-controls" aria-label="Diapositivas">
        <button type="button" className="gl-ctl" onClick={() => go(index - 1)} disabled={index === 0} aria-label="Anterior">
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M15 6l-6 6 6 6" />
          </svg>
        </button>
        <div className="gl-progress">
          {SLIDES.map((item, i) => (
            <button
              key={item.id}
              type="button"
              className={i === index ? "on" : i < index ? "seen" : ""}
              onClick={() => go(i)}
              aria-label={`${i + 1}. ${item.label}`}
              title={item.label}
            />
          ))}
        </div>
        <button type="button" className="gl-ctl" onClick={() => go(index + 1)} disabled={index === LAST} aria-label="Siguiente">
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M9 6l6 6-6 6" />
          </svg>
        </button>
        <span className="gl-count">
          {pad(index + 1)} <i>/ {pad(SLIDES.length)}</i>
        </span>
        <span className="gl-ctl-sep" aria-hidden />
        <button type="button" className="gl-ctl" onClick={() => setGrid(true)} aria-label="Ver todas (G)" title="Ver todas (G)">
          <svg viewBox="0 0 24 24" aria-hidden>
            <rect x="4" y="5" width="7" height="6" rx="1.5" />
            <rect x="13" y="5" width="7" height="6" rx="1.5" />
            <rect x="4" y="13" width="7" height="6" rx="1.5" />
            <rect x="13" y="13" width="7" height="6" rx="1.5" />
          </svg>
        </button>
        <button
          type="button"
          className="gl-ctl"
          onClick={toggleFullscreen}
          aria-label={full ? "Salir de pantalla completa (F)" : "Pantalla completa (F)"}
          title={full ? "Salir de pantalla completa (F)" : "Pantalla completa (F)"}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            {full ? (
              <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
            ) : (
              <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
            )}
          </svg>
        </button>
        {shared ? null : (
          <Link href="/superadmin/creadores" className="gl-ctl gl-ctl-text">
            Panel
          </Link>
        )}
      </nav>

      <p className="gl-rotate">Gira el celular para verla grande.</p>

      {grid ? (
        <div className="gl-overview" role="dialog" aria-modal="true" aria-label="Todas las diapositivas">
          <button type="button" className="gl-overview-dim" aria-label="Cerrar" onClick={() => setGrid(false)} />
          <div className="gl-overview-sheet">
            <header>
              <p>Guía para creadores</p>
              <button type="button" className="gl-ctl" onClick={() => setGrid(false)} aria-label="Cerrar">
                <svg viewBox="0 0 24 24" aria-hidden>
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            </header>
            <div className="gl-overview-grid">
              {SLIDES.map((item, i) => {
                const Thumb = item.Render;
                const open = () => {
                  go(i);
                  setGrid(false);
                };
                return (
                  <div
                    key={item.id}
                    role="button"
                    tabIndex={0}
                    className={`gl-thumb ${i === index ? "on" : ""}`}
                    onClick={open}
                    onKeyDown={(event: ReactKeyboardEvent) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        open();
                      }
                    }}
                  >
                    <span className="gl-thumb-view" aria-hidden inert>
                      <span className="gl-thumb-canvas">
                        <Thumb />
                      </span>
                    </span>
                    <span className="gl-thumb-label">
                      <b>{pad(i + 1)}</b>
                      {item.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
