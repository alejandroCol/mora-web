"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { BRAND } from "@/brand";
import { giftReceiptRingName, type GiftReceiptRing } from "@/commerce/giftReceipt";
import { drawGiftArt, PENDING_NOTE, type GiftArtAssets, type GiftOrientation } from "./giftArt";
import { GiftEffects, type GiftEffectsHandle } from "./GiftEffects";
import { GiftGarland } from "./GiftGarland";
import { jpegToPdf } from "./giftPdf";
import "./gift.css";

type GiftFiles = { png: File; pngUrl: string; pdf: File; printUrl: string };

const SIZES: Record<GiftOrientation, { image: [number, number]; paper: [number, number] }> = {
  vertical: { image: [1080, 1920], paper: [1240, 1754] },
  horizontal: { image: [1920, 1080], paper: [1754, 1240] },
};
const ORIENTATIONS: GiftOrientation[] = ["vertical", "horizontal"];

async function loadImage(src: string) {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

function toBlob(canvas: HTMLCanvasElement, type: string) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("canvas"))), type, 0.93);
  });
}

async function buildFiles(
  orientation: GiftOrientation,
  assets: GiftArtAssets & { ringName: string; delivered: boolean },
): Promise<GiftFiles> {
  const { image, paper } = SIZES[orientation];
  const canvas = document.createElement("canvas");
  drawGiftArt(canvas, ...image, assets);
  const png = await toBlob(canvas, "image/png");
  drawGiftArt(canvas, ...paper, assets);
  const jpeg = await toBlob(canvas, "image/jpeg");
  const pdf = await jpegToPdf(jpeg, ...paper);
  canvas.width = 0;
  const name = `mora-ring-regalo-${orientation}`;
  return {
    png: new File([png], `${name}.png`, { type: "image/png" }),
    pngUrl: URL.createObjectURL(png),
    pdf: new File([pdf], `${name}.pdf`, { type: "application/pdf" }),
    printUrl: URL.createObjectURL(jpeg),
  };
}

/**
 * En iPhone y iPad la hoja de compartir es la que ofrece «Guardar imagen». El archivo ya está
 * hecho antes del toque: si no, Safari pierde el gesto y no deja compartir.
 */
async function saveFile(file: File) {
  const apple =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  if (apple && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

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
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

export function GiftLanding({ modelId, finishId, delivered }: GiftReceiptRing & { delivered: boolean }) {
  const ringSrc = `/ring/${modelId}-${finishId}.webp`;
  const ringName = giftReceiptRingName({ modelId, finishId });
  const effects = useRef<GiftEffectsHandle>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [orientation, setOrientation] = useState<GiftOrientation>("vertical");
  const [files, setFiles] = useState<Partial<Record<GiftOrientation, GiftFiles>>>({});
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState<"" | "ok" | "error">("");

  useEffect(() => {
    let cancelled = false;
    const urls: string[] = [];
    void (async () => {
      try {
        const [ring, logo] = await Promise.all([loadImage(ringSrc), loadImage(BRAND.assets.wordmark)]);
        await document.fonts.ready;
        for (const id of ORIENTATIONS) {
          const built = await buildFiles(id, { ring, logo, ringName, delivered });
          urls.push(built.pngUrl, built.printUrl);
          if (cancelled) break;
          setFiles((current) => ({ ...current, [id]: built }));
        }
      } catch (error) {
        console.error("[gift art]", error);
        if (!cancelled) setFailed(true);
      }
      if (cancelled) urls.forEach((url) => URL.revokeObjectURL(url));
    })();
    return () => {
      cancelled = true;
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [ringSrc, ringName, delivered, attempt]);

  const ready = files[orientation];

  function celebrate(event: MouseEvent) {
    if ((event.target as Element).closest("button, a, .gift-card")) return;
    effects.current?.burst(event.clientX, event.clientY);
  }

  return (
    <main className="gift-root" onClick={celebrate}>
      <style>{`@page { size: A4 ${orientation === "horizontal" ? "landscape" : "portrait"}; margin: 0; }`}</style>
      <div className="gift-screen">
        <GiftEffects ref={effects} origin={stage} />
        <GiftGarland />

        <header className="gift-hero">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="gift-logo" src={BRAND.assets.wordmark} alt={BRAND.siteName} />
          <p className="gift-kicker">✦ Feliz Navidad ✦</p>
          <h1 className="gift-title">
            <span>¡Te regalaron</span>
            <strong>un Mora Ring!</strong>
          </h1>

          <div ref={stage} className="gift-stage">
            <div className="gift-rays" />
            <div className="gift-halo" />
            <div className="gift-orbit" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="gift-ring" src={ringSrc} alt={ringName} width={900} height={1000} />
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <i key={n} className={`gift-star gift-star-${n}`} />
            ))}
            <div className="gift-shadow" />
          </div>

          <p className="gift-ring-name">{ringName}</p>
          {delivered ? null : <p className="gift-note">{PENDING_NOTE}</p>}
          <a className="gift-jump" href="#comprobante">
            Guardar mi regalo
          </a>
        </header>

        <section id="comprobante" className="gift-card" aria-labelledby="gift-card-title">
          <h2 id="gift-card-title">Tu comprobante de regalo</h2>
          <p>Guárdalo como imagen o imprímelo para ponerlo debajo del árbol.</p>

          <div className="gift-segment" role="group" aria-label="Formato">
            {ORIENTATIONS.map((id) => (
              <button key={id} type="button" aria-pressed={orientation === id} onClick={() => setOrientation(id)}>
                {id === "vertical" ? "Vertical" : "Horizontal"}
              </button>
            ))}
          </div>

          <div className={`gift-preview is-${orientation}`}>
            {ready ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={ready.pngUrl} alt={`Comprobante de regalo: te regalaron un ${ringName}`} />
            ) : (
              <div role="status">
                <p>{failed ? "No pudimos crear la imagen." : "Envolviendo tu regalo…"}</p>
                {failed ? (
                  <button
                    type="button"
                    className="gift-btn gift-retry"
                    onClick={() => {
                      setFailed(false);
                      setAttempt((n) => n + 1);
                    }}
                  >
                    Reintentar
                  </button>
                ) : null}
              </div>
            )}
          </div>

          <button
            type="button"
            className="gift-btn is-main"
            disabled={!ready}
            onClick={(event) => {
              if (!ready) return;
              const box = event.currentTarget.getBoundingClientRect();
              effects.current?.burst(box.left + box.width / 2, box.top);
              void saveFile(ready.png);
            }}
          >
            Descargar imagen
          </button>
          <div className="gift-btn-row">
            <button type="button" className="gift-btn" disabled={!ready} onClick={() => ready && void saveFile(ready.pdf)}>
              Descargar PDF
            </button>
            <button type="button" className="gift-btn" disabled={!ready} onClick={() => window.print()}>
              Imprimir
            </button>
          </div>
          <button
            type="button"
            className="gift-btn is-ghost"
            onClick={() => void copyText(window.location.href.split("#")[0]).then((ok) => setCopied(ok ? "ok" : "error"))}
          >
            {copied === "ok" ? "¡Link copiado!" : "Copiar link de regalo"}
          </button>
          <p className="gift-hint" role="status">
            {copied === "error"
              ? "No pudimos copiar. Copia la dirección de la barra del navegador."
              : "En el celular también puedes mantener presionada la imagen para guardarla."}
          </p>
        </section>

        <footer className="gift-foot">
          <p>Un anillo. Un estado.</p>
          {/* Carga completa a propósito: al salir de aquí vuelven la analítica y el píxel. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a className="gift-foot-link" href="/">
            moraring.com
          </a>
        </footer>
      </div>

      <div className="gift-print">
        {ready ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={ready.printUrl} alt="" />
        ) : null}
      </div>
    </main>
  );
}
