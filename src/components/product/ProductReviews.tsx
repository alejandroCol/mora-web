"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PublicReview } from "@/commerce/surveys";
import { productReviews, type ProductReview } from "@/lib/productReviews";

let published: Promise<PublicReview[]> | null = null;

function loadPublished() {
  published ??= fetch("/api/resenas")
    .then((res) => (res.ok ? res.json() : null))
    .then((data: { reviews?: PublicReview[] } | null) => data?.reviews ?? [])
    .catch(() => {
      published = null;
      return [];
    });
  return published;
}

function Stars({ value }: { value: number }) {
  return (
    <span className="review-stars" role="img" aria-label={`${value} de 5 estrellas`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <svg key={n} viewBox="0 0 12 12" aria-hidden className={n <= value ? "" : "review-star-off"}>
          <path d="M6 .9 7.5 4.2l3.6.4-2.7 2.4.8 3.5L6 8.7l-3.2 1.8.8-3.5L.9 4.6l3.6-.4Z" />
        </svg>
      ))}
    </span>
  );
}

/** Como las reseñas de la App Store: la nota grande y tarjetas que se deslizan de lado. */
export function ProductReviews() {
  const [fresh, setFresh] = useState<PublicReview[]>([]);
  const [viewing, setViewing] = useState<ProductReview | null>(null);
  const rail = useRef<HTMLUListElement>(null);
  const touched = useRef(false);

  useEffect(() => {
    let alive = true;
    void loadPublished().then((list) => {
      if (alive) setFresh(list);
    });
    return () => {
      alive = false;
    };
  }, []);

  // El scroll-snap se queda en la tarjeta que ya se veía: las publicadas quedarían escondidas a la izquierda.
  useLayoutEffect(() => {
    if (fresh.length && rail.current && !touched.current) rail.current.scrollLeft = 0;
  }, [fresh]);

  const reviews: ProductReview[] = [...fresh, ...productReviews];
  if (!reviews.length) return null;
  const freshIds = new Set(fresh.map((review) => review.id));
  const average = reviews.reduce((sum, review) => sum + review.stars, 0) / reviews.length;
  const score = average.toLocaleString("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return (
    <section aria-labelledby="reviews-title">
      <h2 id="reviews-title" className="sheet-title">
        Reseñas
      </h2>
      <div className="rev-score">
        <span className="rev-score-num">{score}</span>
        <span className="rev-score-side">
          <Stars value={Math.round(average)} />
          <span>
            de 5 · {reviews.length} {reviews.length === 1 ? "reseña" : "reseñas"}
          </span>
        </span>
      </div>
      <ul
        ref={rail}
        className="rev-rail hide-scroll"
        onPointerDown={() => {
          touched.current = true;
        }}
        onWheel={() => {
          touched.current = true;
        }}
      >
        {reviews.map((review) => (
          <li key={review.id} className={`rev-card ${freshIds.has(review.id) ? "is-new" : ""}`}>
            <div className="rev-top">
              <Stars value={review.stars} />
              <span className="rev-name">{review.name}</span>
            </div>
            {review.title ? <p className="rev-title">{review.title}</p> : null}
            <p className={`rev-text ${review.title ? "" : "mt-2"}`}>{review.text}</p>
            {review.photo ? (
              <button type="button" className="rev-photo-btn" onClick={() => setViewing(review)}>
                <span aria-hidden>
                  <PhotoGlyph />
                </span>
                Ver foto
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {viewing?.photo ? <PhotoViewer review={viewing} onClose={() => setViewing(null)} /> : null}
    </section>
  );
}

/** Foto a pantalla completa. Se cierra con ×, tocando fuera, Esc o deslizando hacia abajo. */
function PhotoViewer({ review, onClose }: { review: ProductReview; onClose: () => void }) {
  const [closing, setClosing] = useState(false);
  const [drag, setDrag] = useState(0);
  const start = useRef<number | null>(null);
  const moved = useRef(false);
  const closeBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(onClose, 200);
    return () => window.clearTimeout(timer);
  }, [closing, onClose]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeBtn.current?.focus({ preventScroll: true });
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setClosing(true);
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      previous?.focus?.({ preventScroll: true });
    };
  }, []);

  const close = () => setClosing(true);

  return createPortal(
    <div
      className={`rev-viewer ${closing ? "is-closing" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={`Foto de ${review.name}`}
      onClick={() => {
        if (!moved.current) close();
      }}
      onPointerDown={(event) => {
        start.current = event.clientY;
        moved.current = false;
      }}
      onPointerMove={(event) => {
        if (start.current == null) return;
        const dy = event.clientY - start.current;
        if (Math.abs(dy) > 8) moved.current = true;
        setDrag(Math.max(0, dy));
      }}
      onPointerUp={() => {
        if (drag > 110) close();
        start.current = null;
        setDrag(0);
      }}
      onPointerCancel={() => {
        start.current = null;
        setDrag(0);
      }}
      style={drag ? { backgroundColor: `rgba(12, 11, 16, ${Math.max(0.35, 0.94 - drag / 400)})` } : undefined}
    >
      <button ref={closeBtn} type="button" className="rev-viewer-close" aria-label="Cerrar" onClick={close}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" strokeLinecap="round" />
        </svg>
      </button>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={review.photo}
        alt={`Foto de ${review.name}`}
        className="rev-viewer-img"
        draggable={false}
        onClick={(event) => event.stopPropagation()}
        style={
          drag
            ? { transform: `translateY(${drag}px) scale(${Math.max(0.85, 1 - drag / 1200)})`, transition: "none" }
            : { transition: "transform 0.3s cubic-bezier(0.22, 1, 0.36, 1)" }
        }
      />
      <p className="rev-viewer-cap" onClick={(event) => event.stopPropagation()}>
        <Stars value={review.stars} />
        {review.name}
      </p>
    </div>,
    document.body,
  );
}

function PhotoGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <rect x="3.5" y="5" width="17" height="14" rx="3" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="m4.5 17 4.8-4.3 3.4 3 2.8-2.4 4 3.7" strokeLinejoin="round" />
    </svg>
  );
}
