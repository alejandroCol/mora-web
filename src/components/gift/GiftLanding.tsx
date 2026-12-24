"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { BRAND } from "@/brand";
import { drawGiftArt, loadGiftAssets, type GiftArtAssets, type GiftOrientation } from "./giftArt";
import { GiftEffects, type GiftEffectsHandle } from "./GiftEffects";
import { GiftGarland } from "./GiftGarland";
import { jpegToPdf } from "./giftPdf";
import { ARRIVAL_NOTE, GIFT_ASSETS, ICONS, PILL_TEXT, SPARKLE, THANKS_LINES } from "./giftStyle";
import "./gift.css";

type GiftFiles = { png: File; pngUrl: string; pdf: File; printUrl: string };

const SIZES: Record<GiftOrientation, { image: [number, number]; paper: [number, number] }> = {
  vertical: { image: [1080, 1920], paper: [1240, 1754] },
  horizontal: { image: [1920, 1080], paper: [1754, 1240] },
};
const ORIENTATIONS: GiftOrientation[] = ["vertical", "horizontal"];

function toBlob(canvas: HTMLCanvasElement, type: string) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("canvas"))), type, 0.93);
  });
}

async function buildFiles(
  orientation: GiftOrientation,
  assets: GiftArtAssets,
  delivered: boolean,
): Promise<GiftFiles> {
  const { image, paper } = SIZES[orientation];
  const canvas = document.createElement("canvas");
  drawGiftArt(canvas, ...image, assets, delivered);
  const png = await toBlob(canvas, "image/png");
  drawGiftArt(canvas, ...paper, assets, delivered);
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

function Icon({ name, className }: { name: keyof typeof ICONS; className: string }) {
  const { width, height, paths } = ICONS[name];
  return (
    <svg className={className} viewBox={`0 0 ${width} ${height}`} aria-hidden>
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

export function GiftLanding({ delivered }: { delivered: boolean }) {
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
        const assets = await loadGiftAssets();
        for (const id of ORIENTATIONS) {
          const built = await buildFiles(id, assets, delivered);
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
  }, [delivered, attempt]);

  const ready = files[orientation];

  function celebrate(event: MouseEvent) {
    if ((event.target as Element).closest("button, a, .gift-download")) return;
    effects.current?.burst(event.clientX, event.clientY);
  }

  return (
    <main className="gift-root" onClick={celebrate}>
      <style>{`@page { size: A4 ${orientation === "horizontal" ? "landscape" : "portrait"}; margin: 0; }`}</style>
      <div className="gift-screen">
        <GiftEffects ref={effects} origin={stage} />
        <GiftGarland />

        <header className="gift-hero">
          <article className="gift-paper gift-card">
            <div ref={stage} className="gift-photo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={GIFT_ASSETS.photo} alt="Un Mora Ring puesto en una mano" width={1500} height={2000} />
            </div>

            <div className="gift-copy">
              <span className="gift-logo" role="img" aria-label={BRAND.siteName} />
              <Icon name="gift" className="gift-icon" />
              <h1 className="gift-title">
                <span>¡Te regalaron</span> <span>un Mora Ring!</span>
              </h1>
              {delivered ? null : (
                <>
                  <p className="gift-pill">
                    {PILL_TEXT}
                    <Icon name="truck" className="gift-truck" />
                  </p>
                  <p className="gift-note">{ARRIVAL_NOTE}</p>
                </>
              )}
              <div className="gift-divider">
                <Icon name="bow" className="gift-bow" />
              </div>
              <p className="gift-thanks">
                {THANKS_LINES[0]}
                <br />
                {THANKS_LINES[1]}
              </p>
              <a className="gift-btn is-main gift-jump" href="#comprobante">
                Guardar mi regalo
              </a>
              {[1, 2, 3].map((n) => (
                <svg key={n} className={`gift-spark gift-spark-${n}`} viewBox="-13 -20 26 40" aria-hidden>
                  <path d={SPARKLE} />
                </svg>
              ))}
            </div>
          </article>
          {(["pine", "ribbonTop", "ribbonBottom", "bauble"] as const).map((name) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={name} className={`gift-deco gift-deco-${name}`} src={GIFT_ASSETS[name]} alt="" />
          ))}
        </header>

        <section id="comprobante" className="gift-paper gift-download" aria-labelledby="gift-download-title">
          <h2 id="gift-download-title">Tu comprobante de regalo</h2>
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
              <img src={ready.pngUrl} alt="Comprobante de regalo: ¡Te regalaron un Mora Ring!" />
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
