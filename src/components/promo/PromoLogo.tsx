import type { CSSProperties } from "react";
import "./promo.css";

const LOGOS: Record<string, { src: string; ratio: number }> = {
  "Black Friday": { src: "/promo/black-friday.png", ratio: 735 / 350 },
  "Hora Loca": { src: "/promo/hora-loca.png", ratio: 548 / 277 },
};

/** Letras de 5×7 para el logotipo de Cyber Monday, fila por fila. */
const GLYPHS: Record<string, string[]> = {
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  B: ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
  C: [".###.", "#...#", "#....", "#....", "#....", "#...#", ".###."],
  D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  M: ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
  N: ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"],
  O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  Y: ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
};

const PIXEL_LINES = ["CYBER", "MONDAY"];
const PIXEL_COLS = Math.max(...PIXEL_LINES.map((line) => line.length * 6 - 1));
const PIXEL_ROWS = PIXEL_LINES.length * 9 - 2;

/** Cada píxel con su retraso: se encienden en desorden, siempre el mismo (el servidor y el navegador coinciden). */
const PIXELS = PIXEL_LINES.flatMap((line, lineIndex) => {
  const left = Math.floor((PIXEL_COLS - (line.length * 6 - 1)) / 2);
  return [...line].flatMap((letter, letterIndex) =>
    (GLYPHS[letter] ?? []).flatMap((row, y) =>
      [...row].flatMap((cell, x) =>
        cell === "#" ? [{ x: left + letterIndex * 6 + x, y: lineIndex * 9 + y }] : [],
      ),
    ),
  );
}).map((pixel, index) => ({ ...pixel, delay: 0.2 + ((index * 37) % 97) / 97 * 0.85 }));

function PixelLogo({ label, className }: { label: string; className: string }) {
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${PIXEL_COLS} ${PIXEL_ROWS}`}
      className={`promo-logo promo-logo-pixels ${className}`}
    >
      {PIXELS.map((pixel) => (
        <rect
          key={`${pixel.x}-${pixel.y}`}
          x={pixel.x + 0.07}
          y={pixel.y + 0.07}
          width={0.86}
          height={0.86}
          rx={0.16}
          style={{ "--d": `${pixel.delay.toFixed(2)}s` } as CSSProperties}
        />
      ))}
    </svg>
  );
}

/**
 * El logotipo de la promoción, pintado como máscara: toma el color del texto de quien lo usa.
 * «Black Week» no tiene logotipo propio: va escrito en el mismo bloque de dos renglones.
 * «Cyber Monday» va en píxeles de pantalla, también en el color del texto.
 */
export function PromoLogo({ label, className = "" }: { label: string; className?: string }) {
  if (label === "Cyber Monday") return <PixelLogo label={label} className={className} />;
  const logo = LOGOS[label];
  if (!logo) {
    const [first, ...rest] = label.split(" ");
    return (
      <span className={`promo-logo promo-logo-text ${className}`}>
        {first}
        <br />
        {rest.join(" ")}
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label={label}
      className={`promo-logo ${className}`}
      style={{ "--logo": `url(${logo.src})`, aspectRatio: String(logo.ratio) } as CSSProperties}
    />
  );
}

/**
 * Etiqueta colgante, como la de una joya: lila, con su ojal y su hilo.
 * En Cyber Monday es un chip cian con su LED, y por el hilo baja la señal.
 * `swing` la deja colgando del borde de arriba y la mece al entrar.
 */
export function PromoHangTag({ label, swing = false }: { label: string; swing?: boolean }) {
  return (
    <span className={`promo-hang ${swing ? "promo-hang-swing" : ""}`}>
      <span className="promo-hang-tag">
        <span aria-hidden className="promo-hang-eye" />
        <PromoLogo label={label} />
      </span>
    </span>
  );
}
