"use client";

import { useEffect, useRef } from "react";

/**
 * «10%» de Cyber Monday: no arde, se compila. Los píxeles caen como datos y arman la cifra
 * de izquierda a derecha; un haz la barre cada tanto y la deja encendida, y de vez en cuando
 * un fallo de señal corre unas filas de lado. Va en tonos del lila de la casa, de perla a violeta;
 * el cian solo asoma en la lluvia y en el fallo de señal.
 * La cifra es texto de verdad (lectores de pantalla, el brillo de fondo); el lienzo pinta los píxeles.
 */

type Rgb = [number, number, number];

type Pixel = {
  x: number;
  y: number;
  fromX: number;
  fromY: number;
  delay: number;
  row: number;
  /** 0 arriba a la izquierda (lila perla) → 1 abajo a la derecha (violeta). */
  shade: number;
  phase: number;
  heat: number;
  landed: boolean;
};

type Drop = { x: number; y: number; speed: number; len: number; alpha: number; color: Rgb };
type Band = { from: number; to: number; dx: number };

const WHITE: Rgb = [255, 255, 255];
const CYAN: Rgb = [94, 241, 255];
const PEARL: Rgb = [226, 218, 255];
const LILAC: Rgb = [176, 160, 238];
const VIOLET: Rgb = [138, 120, 228];

function lilacOf(shade: number): Rgb {
  return shade < 0.5 ? mix(PEARL, LILAC, shade * 2) : mix(LILAC, VIOLET, (shade - 0.5) * 2);
}

const FALL_S = 0.9;
const FIRST_SCAN_S = 1.9;
const SCAN_EVERY_S = 4.6;
const SCAN_S = 1.15;
const FIRST_GLITCH_S = 3.6;
const GLITCH_EVERY_S = 6.8;
const GLITCH_S = 0.14;
const SPARKS_PER_S = 9;

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function rgba(color: Rgb, alpha: number) {
  return `rgba(${color[0] | 0},${color[1] | 0},${color[2] | 0},${alpha.toFixed(3)})`;
}

function easeOut(t: number) {
  return 1 - (1 - t) ** 3;
}

export function CyberFigure({ percent }: { percent: number }) {
  const box = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const host = box.current;
    const glyph = text.current;
    const cv = canvas.current;
    const ctx = cv?.getContext("2d");
    if (!host || !glyph || !cv || !ctx) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let width = 0;
    let height = 0;
    let cell = 4;
    let size = 3;
    let ink = { top: 0, bottom: 0, left: 0, right: 0 };
    let pixels: Pixel[] = [];
    let drops: Drop[] = [];
    let bands: Band[] = [];
    let glitchCycle = -1;
    let frame = 0;
    let last = 0;
    let elapsed = 0;
    // Arranca la primera vez que se ve: el anuncio de más abajo se compila cuando llegas a él.
    let t0 = -1;
    let visible = false;

    const resetDrop = (drop: Drop, anywhere: boolean) => {
      const span = ink.right - ink.left;
      drop.x = Math.round(ink.left - span * 0.08 + Math.random() * span * 1.16);
      drop.len = cell * (3 + Math.random() * 6);
      drop.y = anywhere ? Math.random() * height : -drop.len - Math.random() * height * 0.4;
      drop.speed = (ink.bottom - ink.top) * (0.9 + Math.random() * 1.4);
      drop.alpha = 0.08 + Math.random() * 0.14;
      drop.color = Math.random() < 0.7 ? LILAC : CYAN;
      return drop;
    };

    const measure = () => {
      const area = cv.getBoundingClientRect();
      const mark = glyph.getBoundingClientRect();
      if (area.width < 2 || mark.width < 2) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      width = area.width;
      height = area.height;
      cv.width = Math.round(width * dpr);
      cv.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // La misma cifra, dibujada aparte, para saber qué celdas de la rejilla tienen tinta.
      const style = getComputedStyle(glyph);
      const fontPx = parseFloat(style.fontSize) || 120;
      cell = Math.max(3, Math.round(fontPx / 24));
      size = cell * 0.78;
      const off = document.createElement("canvas");
      off.width = Math.ceil(width);
      off.height = Math.ceil(height);
      const octx = off.getContext("2d", { willReadFrequently: true });
      if (!octx) return;
      octx.font = `${style.fontWeight} ${fontPx}px ${style.fontFamily}`;
      octx.textAlign = "center";
      octx.textBaseline = "alphabetic";
      if ("letterSpacing" in octx) {
        (octx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = style.letterSpacing;
      }
      octx.fillStyle = "#fff";
      const label = glyph.textContent ?? "";
      const metrics = octx.measureText(label);
      const cx = mark.left - area.left + mark.width / 2;
      const cy = mark.top - area.top + mark.height / 2;
      octx.fillText(label, cx, cy + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2);
      const data = octx.getImageData(0, 0, off.width, off.height).data;

      const cells: { x: number; y: number }[] = [];
      const bounds = { top: Infinity, bottom: -Infinity, left: Infinity, right: -Infinity };
      const half = Math.floor(cell / 2);
      for (let y = 0; y + cell <= off.height; y += cell) {
        for (let x = 0; x + cell <= off.width; x += cell) {
          if (data[((y + half) * off.width + x + half) * 4 + 3] < 128) continue;
          cells.push({ x, y });
          bounds.top = Math.min(bounds.top, y);
          bounds.bottom = Math.max(bounds.bottom, y + cell);
          bounds.left = Math.min(bounds.left, x);
          bounds.right = Math.max(bounds.right, x + cell);
        }
      }
      if (!cells.length) return;
      ink = bounds;
      const inkW = Math.max(1, ink.right - ink.left);
      const inkH = Math.max(1, ink.bottom - ink.top);
      pixels = cells.map(({ x, y }) => {
        const delay = ((x - ink.left) / inkW) * 0.4 + Math.random() * 0.5;
        return {
          x,
          y,
          // Cae desde arriba, un poco ladeado: llega como un dato, no como una explosión.
          fromX: x + (Math.random() - 0.5) * inkW * 0.3,
          fromY: ink.top - (0.35 + Math.random() * 0.9) * inkH - (y - ink.top) * 0.4,
          delay,
          row: Math.round(y / cell),
          shade: Math.min(1, ((y - ink.top) / inkH) * 0.65 + ((x - ink.left) / inkW) * 0.35) ** 1.15,
          phase: Math.random() * Math.PI * 2,
          heat: 0,
          // Si se vuelve a medir con la cifra ya armada, los píxeles no destellan otra vez.
          landed: t0 >= 0 && elapsed >= delay + FALL_S,
        };
      });
      drops = Array.from({ length: Math.max(6, Math.round(inkW / 34)) }, () =>
        resetDrop({ x: 0, y: 0, speed: 0, len: 0, alpha: 0, color: CYAN }, true),
      );
      host.setAttribute("data-pixels", "");
      if (still) paint(0, true);
    };

    const paint = (time: number, frozen = false) => {
      const dt = frozen ? 0 : Math.min(0.05, time - last || 0.016);
      last = time;
      elapsed = time;
      ctx.clearRect(0, 0, width, height);
      ctx.globalCompositeOperation = "lighter";

      if (!frozen) {
        for (const drop of drops) {
          drop.y += drop.speed * dt;
          if (drop.y - drop.len > height) resetDrop(drop, false);
          ctx.fillStyle = rgba(drop.color, drop.alpha);
          ctx.fillRect(drop.x, drop.y - drop.len, 1, drop.len);
          ctx.fillStyle = rgba(WHITE, Math.min(1, drop.alpha * 2.4));
          ctx.fillRect(drop.x, drop.y - cell * 0.6, 1, cell * 0.6);
        }
      }

      const scanAt = time - FIRST_SCAN_S;
      const scanPhase = scanAt >= 0 ? scanAt % SCAN_EVERY_S : -1;
      const scanning = !frozen && scanPhase >= 0 && scanPhase < SCAN_S;
      const reach = ink.bottom - ink.top + cell * 6;
      const beamY = ink.top - cell * 3 + (scanPhase / SCAN_S) * reach;
      const beam = cell * 2.6;

      const glitchAt = time - FIRST_GLITCH_S;
      const cycle = glitchAt >= 0 ? Math.floor(glitchAt / GLITCH_EVERY_S) : -1;
      const glitching = !frozen && cycle >= 0 && glitchAt % GLITCH_EVERY_S < GLITCH_S;
      if (glitching && cycle !== glitchCycle) {
        glitchCycle = cycle;
        const rows = Math.max(1, Math.round((ink.bottom - ink.top) / cell));
        const top = Math.round(ink.top / cell);
        bands = Array.from({ length: 2 + Math.floor(Math.random() * 2) }, () => {
          const from = top + Math.floor(Math.random() * rows);
          return {
            from,
            to: from + Math.floor(Math.random() * 3),
            dx: (Math.random() < 0.5 ? -1 : 1) * cell * (1.5 + Math.random() * 4),
          };
        });
      }

      if (!frozen && Math.random() < SPARKS_PER_S * dt && pixels.length) {
        const spark = pixels[Math.floor(Math.random() * pixels.length)]!;
        if (spark.landed) spark.heat = Math.max(spark.heat, 0.9);
      }

      for (const p of pixels) {
        const k = frozen ? 1 : Math.min(1, Math.max(0, (time - p.delay) / FALL_S));
        if (k <= 0) continue;
        const e = easeOut(k);
        let x = p.fromX + (p.x - p.fromX) * e;
        const y = p.fromY + (p.y - p.fromY) * e;
        const base = lilacOf(p.shade);

        if (k < 1) {
          const trail = (p.y - p.fromY) * 0.22 * (1 - e);
          ctx.fillStyle = rgba(base, 0.28 * (1 - k));
          ctx.fillRect(x + size * 0.3, y - trail, size * 0.4, trail);
        } else if (!p.landed) {
          p.landed = true;
          if (!frozen) p.heat = 1;
        }

        p.heat = Math.max(0, p.heat - dt * 1.7);
        if (scanning) {
          const d = Math.abs(y + size / 2 - beamY);
          if (d < beam) p.heat = Math.max(p.heat, 1 - d / beam);
        }

        if (glitching) {
          const band = bands.find((item) => p.row >= item.from && p.row <= item.to);
          if (band) {
            x += band.dx;
            ctx.fillStyle = rgba(LILAC, 0.6);
            ctx.fillRect(x - cell * 0.7, y, size, size);
            ctx.fillStyle = rgba(CYAN, 0.55);
            ctx.fillRect(x + cell * 0.7, y, size, size);
          }
        }

        const glow = frozen ? 1 : 0.8 + 0.2 * Math.sin(time * 1.4 + p.phase);
        const color = mix([base[0] * glow, base[1] * glow, base[2] * glow], WHITE, p.heat * 0.85);
        ctx.fillStyle = rgba(color, k < 1 ? 0.35 + 0.65 * e : 1);
        ctx.fillRect(x, y, size, size);
        if (p.heat > 0.12) {
          ctx.fillStyle = rgba(base, 0.16 * p.heat);
          ctx.fillRect(x - size * 0.7, y - size * 0.7, size * 2.4, size * 2.4);
        }
      }

      if (scanning) {
        const span = ink.right - ink.left;
        const line = ctx.createLinearGradient(ink.left - span * 0.1, 0, ink.right + span * 0.1, 0);
        line.addColorStop(0, rgba(LILAC, 0));
        line.addColorStop(0.28, rgba(LILAC, 0.45));
        line.addColorStop(0.5, rgba(PEARL, 0.7));
        line.addColorStop(0.72, rgba(LILAC, 0.45));
        line.addColorStop(1, rgba(LILAC, 0));
        ctx.fillStyle = line;
        ctx.fillRect(ink.left - span * 0.1, beamY, span * 1.2, 1);
      }
      ctx.globalCompositeOperation = "source-over";
    };

    const draw = (now: number) => {
      frame = window.requestAnimationFrame(draw);
      if (!visible || !pixels.length) return;
      if (t0 < 0) t0 = now;
      paint((now - t0) / 1000);
    };

    measure();
    // La fuente puede terminar de cargar después: la cifra cambia de ancho.
    void document.fonts?.ready.then(measure).catch(() => undefined);
    const resize = new ResizeObserver(measure);
    resize.observe(host);
    const watch = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
    });
    watch.observe(host);
    if (!still) frame = window.requestAnimationFrame(draw);

    return () => {
      window.cancelAnimationFrame(frame);
      resize.disconnect();
      watch.disconnect();
      host.removeAttribute("data-pixels");
    };
  }, [percent]);

  return (
    <div ref={box} className="promo-figure promo-figure-cyber">
      <canvas ref={canvas} className="promo-figure-pixels" aria-hidden />
      <p className="promo-figure-copy">
        <span ref={text} className="promo-figure-number">
          {percent}%
        </span>
        <span className="promo-figure-word">de descuento</span>
      </p>
    </div>
  );
}
