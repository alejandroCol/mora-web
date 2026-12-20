/**
 * Saneado de relatos. Copia fiel de app-backend/src/suenos/text.ts: si cambia allá, cambia aquí.
 * Las longitudes se miden en caracteres reales (code points), no en unidades UTF-16.
 */
export const TITLE_MIN = 3;
export const TITLE_MAX = 80;
export const BODY_MIN = 80;
export const BODY_MAX = 6000;
export const WORDS_PER_MINUTE = 200;

/** Invisibles y de dirección de texto (U+2028/2029, U+061C, U+180E, bidi...). */
const INVISIBLE = new RegExp(
  "[\\u200b\\u200c\\u200e\\u200f\\u2028\\u2029\\u202a-\\u202e\\u2060-\\u2069\\u061c\\u180e\\ufeff\\u00ad]",
  "g",
);
const CONTROL = new RegExp("[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f-\\u009f]", "g");

export const len = (s: string) => Array.from(s).length;

export function cleanBody(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .replace(INVISIBLE, "")
    .replace(CONTROL, "")
    .split("\n")
    .map((line) => line.replace(/ {2,}/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Una sola línea (títulos). */
export function cleanLine(value: unknown): string {
  return cleanBody(value).replace(/\s+/g, " ").trim();
}

export function wordCount(body: string): number {
  return body.split(/\s+/).filter(Boolean).length;
}

export function readingMinutes(words: number): number {
  return Math.max(1, Math.ceil(words / WORDS_PER_MINUTE));
}
