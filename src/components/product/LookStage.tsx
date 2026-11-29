"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { useHorizontalSwipe } from "@/lib/useHorizontalSwipe";
import type { GalleryImage } from "@/commerce/types";
import {
  defaultGalleryImages,
  finishLabel,
  products,
  resolveFinish,
  type FinishId,
  type ModelId,
} from "@/lib/catalog";
import { useInsightImage } from "@/insights/client";
import { useMoraStore } from "@/lib/store";

const RingCanvas = dynamic(
  () => import("@/components/ring/RingCanvas").then((mod) => mod.RingCanvas),
  { ssr: false },
);

type LookImage = { id: string; src: string; alt: string };
type StageItem =
  | { id: "ring"; kind: "ring" }
  | { id: string; kind: "photo"; src: string; alt: string };

function matchesFinish(image: GalleryImage, finishId: FinishId) {
  return !image.finishId || image.finishId === finishId;
}

function asLooks(
  modelId: ModelId,
  finishId: FinishId,
  remote: GalleryImage[],
  loaded: boolean,
): LookImage[] {
  const name = `Mora ${products[modelId].name} ${finishLabel(modelId, finishId)}`;
  const source = loaded
    ? remote.filter((item) => matchesFinish(item, finishId) && !item.hidden)
    : defaultGalleryImages(modelId, finishId);
  return source.map((item) => ({
    id: item.id,
    src: item.src,
    alt: name,
  }));
}

export function LookStage({
  modelId,
  landing,
}: {
  modelId: ModelId;
  landing: FinishId;
}) {
  const { selection } = useMoraStore();
  const model = products[modelId];
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(true);
  }, []);
  const finishId =
    ready && model.finishes.includes(selection.finishId)
      ? selection.finishId
      : landing;
  const [remote, setRemote] = useState<GalleryImage[]>([]);
  const [galleryReady, setGalleryReady] = useState(false);
  const [index, setIndex] = useState(0);
  const [seenFinish, setSeenFinish] = useState(finishId);
  const [prev, setPrev] = useState<number | null>(null);
  if (seenFinish !== finishId) {
    setSeenFinish(finishId);
    setIndex(0);
    setPrev(null);
  }
  const [desktop, setDesktop] = useState(false);
  const [railOut, setRailOut] = useState(false);
  const [fill, setFill] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const railOutRef = useRef(false);
  const fillRef = useRef(false);
  const [ringFailed, setRingFailed] = useState(false);
  const images = asLooks(modelId, finishId, remote, galleryReady);

  // Sin 3D (sin WebGL o sin modelo) la galería arranca en la primera foto: nadie se queda sin anillo.
  const items: StageItem[] = [
    ...(ringFailed && images.length ? [] : [{ id: "ring", kind: "ring" } as const]),
    ...images.map((image) => ({ ...image, kind: "photo" as const })),
  ];
  const onRingFail = useCallback(() => {
    setPrev(null);
    setIndex(0);
    setRingFailed(true);
  }, []);

  useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    const sync = () => setDesktop(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    let alive = true;
    setGalleryReady(false);
    void fetch(`/api/gallery?model=${modelId}`)
      .then(async (res) => (await res.json()) as { images?: GalleryImage[] })
      .then((data) => {
        if (!alive) return;
        setRemote(data.images ?? []);
        setGalleryReady(true);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [modelId]);

  const current = items[index] ?? items[0];
  const leaving = prev != null ? items[prev] : null;
  useInsightImage({
    productId: model.id,
    productName: model.name,
    imageId:
      current?.kind === "ring" ? `ring-${modelId}-${finishId}` : current?.id ?? "",
    imageSrc: current?.kind === "photo" ? current.src : undefined,
    finishId,
    kind: current?.kind === "ring" ? "ring" : "photo",
    label:
      current?.kind === "ring"
        ? `${model.name} · anillo 3D`
        : `${model.name} · ${finishLabel(modelId, finishId)}`,
  });

  const placeRail = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    if (!window.matchMedia("(min-width: 1024px)").matches) {
      railOutRef.current = false;
      fillRef.current = false;
      setRailOut(false);
      setFill(false);
      stage.style.removeProperty("--look-rail-left");
      return;
    }

    const media = stage.querySelector<HTMLElement>(".look-photo, .look-ring canvas");
    const box = stage.getBoundingClientRect();
    const enter = 96;
    const leave = 72;

    let aspect = 1;
    if (media instanceof HTMLImageElement && media.naturalWidth && media.naturalHeight) {
      aspect = media.naturalWidth / media.naturalHeight;
    } else if (media) {
      const drawn = media.getBoundingClientRect();
      if (drawn.height > 1) aspect = drawn.width / drawn.height;
    }

    // A sangre solo si el recorte deja ver casi toda la foto; si no, centrada sobre su propio desenfoque.
    const boxAspect = box.width / Math.max(1, box.height);
    const kept = Math.min(boxAspect / aspect, aspect / boxAspect);
    const nextFill =
      media instanceof HTMLImageElement && kept >= (fillRef.current ? 0.76 : 0.8);
    fillRef.current = nextFill;
    setFill(nextFill);
    const side = nextFill ? 0 : (box.width - Math.min(box.width, box.height * aspect)) / 2;
    const nextOut = railOutRef.current ? side >= leave : side >= enter;

    railOutRef.current = nextOut;
    setRailOut(nextOut);
    stage.style.setProperty("--look-rail-left", `${nextOut ? 0 : Math.max(0, side)}px`);
  }, []);

  const go = useCallback(
    (next: number) => {
      if (!items.length) return;
      const wrapped = (next + items.length) % items.length;
      if (wrapped === index) return;
      setPrev(null);
      setIndex(wrapped);
    },
    [index, items.length],
  );

  const swipe = useHorizontalSwipe(
    () => go(index - 1),
    () => go(index + 1),
    { enabled: items.length > 1 },
  );

  useEffect(() => {
    const ahead = images[index] ?? images[0];
    if (!ahead) return;
    const node = new Image();
    node.src = ahead.src;
  }, [index, images]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") go(index + 1);
      if (event.key === "ArrowLeft") go(index - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, index]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const sync = () => placeRail();
    sync();
    const frame = window.requestAnimationFrame(sync);
    const later = window.setTimeout(sync, 120);
    const observer = new ResizeObserver(sync);
    observer.observe(stage);
    const media = stage.querySelector(".look-photo, .look-ring canvas");
    if (media) observer.observe(media);
    window.addEventListener("resize", sync);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(later);
      observer.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, [index, current?.kind, placeRail]);

  if (!current) return null;

  const leavingPhoto = leaving?.kind === "photo" ? leaving : null;

  return (
    <div
      ref={stageRef}
      className={`look-stage${railOut ? " rail-out" : ""}${fill ? " look-fill" : ""}`}
    >
      <div className="look-frame" {...swipe}>
        {items.length > 1 ? (
          <>
            <button
              type="button"
              className="look-hit look-hit-prev"
              aria-label="Foto anterior"
              onClick={() => go(index - 1)}
            />
            <button
              type="button"
              className="look-hit look-hit-next"
              aria-label="Foto siguiente"
              onClick={() => go(index + 1)}
            />
          </>
        ) : null}

        {leavingPhoto ? (
          <LookSlide
            key={`leave-${leavingPhoto.id}`}
            src={leavingPhoto.src}
            alt=""
            className="look-fade-out"
            hidden
          />
        ) : null}

        {current.kind === "ring" ? (
          <div className={`look-ring ${prev != null ? "look-fade-in" : ""}`}>
            <RingCanvas
              configure
              floatOnly
              modelId={modelId}
              finishId={finishId}
              scale={desktop ? 0.62 : 0.66}
              className="h-full w-full max-w-[34rem]"
              onFail={onRingFail}
            />
          </div>
        ) : (
          <LookSlide
            key={current.id}
            src={current.src}
            alt={current.alt}
            className={prev != null ? "look-fade-in" : ""}
            onReady={placeRail}
          />
        )}
      </div>

      {items.length > 1 ? (
        <nav className="look-rail" aria-label="Fotos del anillo">
          {items.map((item, itemIndex) => {
            const on = itemIndex === index;
            return (
              <button
                key={item.id}
                type="button"
                aria-label={
                  item.kind === "ring"
                    ? `Mora ${model.name} en 3D`
                    : `${item.alt}, foto ${itemIndex + (items[0]?.kind === "ring" ? 0 : 1)}`
                }
                aria-current={on || undefined}
                className={`look-thumb ${on ? "on" : ""}`}
                onClick={() => go(itemIndex)}
              >
                {item.kind === "ring" ? (
                  <span
                    className="look-thumb-ring"
                    style={{ background: resolveFinish(modelId, finishId).swatch }}
                  />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.src} alt="" />
                )}
              </button>
            );
          })}
        </nav>
      ) : null}
    </div>
  );
}

function LookSlide({
  src,
  alt,
  className,
  hidden,
  onReady,
}: {
  src: string;
  alt: string;
  className: string;
  hidden?: boolean;
  onReady?: () => void;
}) {
  return (
    <figure
      className={`look-slide ${className}`}
      aria-hidden={hidden || undefined}
    >
      <div className="look-card">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="look-ambient" src={src} alt="" aria-hidden decoding="async" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className="look-photo"
          src={src}
          alt={alt}
          decoding="async"
          onLoad={onReady}
        />
      </div>
    </figure>
  );
}
