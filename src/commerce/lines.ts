import { CASE_PRODUCT, caseColor } from "@/lib/cases";
import { finishLabel, finishes, isModelId, products, type FinishId } from "@/lib/catalog";
import { COMBO_PRODUCT, comboTitle } from "@/lib/combo";
import type { CartLine } from "./types";

type Kinded = { kind?: string; modelId?: string };

export function isCaseLine(line: Kinded): boolean {
  return line.kind === "case" || line.modelId === "case";
}

export function isComboLine(line: Kinded): boolean {
  return line.kind === "combo" || line.modelId === "combo";
}

/** Case o Combo Regalo: sin talla, sin medidor, no cuenta como anillo. */
export function isAccessoryLine(line: Kinded): boolean {
  return isCaseLine(line) || isComboLine(line);
}

export function isRingLine(line: Kinded): boolean {
  return !isAccessoryLine(line);
}

export function lineUnitPrice(line: Pick<CartLine, "kind" | "modelId">) {
  if (isCaseLine(line)) return CASE_PRODUCT.price;
  if (isComboLine(line)) return COMBO_PRODUCT.price;
  return isModelId(line.modelId) ? products[line.modelId].price : 0;
}

export function lineName(line: {
  kind?: string;
  modelId?: string;
  name?: string;
}) {
  if (line.name) return line.name;
  if (isCaseLine(line)) return `Mora ${CASE_PRODUCT.name}`;
  if (isComboLine(line)) return comboTitle();
  return isModelId(line.modelId) ? `Mora ${products[line.modelId].name}` : "Mora";
}

export function lineFinishTitle(line: {
  kind?: string;
  modelId?: string;
  finishId?: string;
  finishTitle?: string;
}) {
  if (line.finishTitle) return line.finishTitle;
  if (isCaseLine(line)) return caseColor(line.finishId).title;
  if (isComboLine(line)) return COMBO_PRODUCT.line;
  if (isModelId(line.modelId) && isFinishIdSafe(line.finishId)) {
    return finishLabel(line.modelId, line.finishId);
  }
  return "";
}

export function linePhoto(line: Pick<CartLine, "kind" | "modelId" | "finishId">) {
  if (isCaseLine(line)) return caseColor(line.finishId).src;
  if (isComboLine(line)) return COMBO_PRODUCT.hero.src;
  return "";
}

export function lineSwatch(line: Pick<CartLine, "kind" | "modelId" | "finishId">) {
  if (isCaseLine(line)) return caseColor(line.finishId).swatch;
  if (isComboLine(line)) return COMBO_PRODUCT.swatch;
  if (isFinishIdSafe(line.finishId)) return finishes[line.finishId].swatch;
  return "#ddd";
}

export function cartHasCase(lines: CartLine[]) {
  return lines.some(isCaseLine);
}

export function cartHasCombo(lines: CartLine[]) {
  return lines.some(isComboLine);
}

export function cartHasRing(lines: CartLine[]) {
  return lines.some(isRingLine);
}

function qtyOf(lines: Pick<CartLine, "kind" | "modelId" | "qty">[], test: (line: Kinded) => boolean) {
  return lines.reduce((sum, line) => (test(line) ? sum + Math.max(0, Math.round(line.qty || 0)) : sum), 0);
}

/** Máximo un Combo Regalo por anillo. */
export function comboAllowance(lines: Pick<CartLine, "kind" | "modelId" | "qty">[]) {
  return qtyOf(lines, isRingLine);
}

/**
 * El Combo Regalo no se vende solo: va con un Mora Ring, uno por anillo.
 * Deja el carrito como puede comprarse (sin combos de más). Los regalos del equipo no pasan por aquí.
 */
export function fitCombos<T extends Pick<CartLine, "kind" | "modelId" | "qty">>(lines: T[]): T[] {
  let left = comboAllowance(lines);
  const out: T[] = [];
  for (const line of lines) {
    if (!isComboLine(line)) {
      out.push(line);
      continue;
    }
    const qty = Math.min(Math.max(0, Math.round(line.qty || 0)), left);
    left -= qty;
    if (qty > 0) out.push({ ...line, qty });
  }
  return out;
}

/** Por qué no se puede cobrar el combo de este pedido, o null. */
export function comboWithoutRingError(lines: Pick<CartLine, "kind" | "modelId" | "qty">[]) {
  const combos = qtyOf(lines, isComboLine);
  if (combos === 0) return null;
  const rings = comboAllowance(lines);
  if (rings === 0) return "El Combo Regalo va con un Mora Ring.";
  if (combos > rings) return "Va un Combo Regalo por cada Mora Ring.";
  return null;
}

export function shouldSuggestCase(lines: CartLine[]) {
  return cartHasRing(lines) && !cartHasCase(lines);
}

export function cartCountLabel(count: number, lines: CartLine[]) {
  if (count === 0) return "Vacío";
  const onlyCases = lines.length > 0 && lines.every(isCaseLine);
  if (onlyCases) return count === 1 ? "1 case" : `${count} cases`;
  const onlyCombos = lines.length > 0 && lines.every(isComboLine);
  if (onlyCombos) return count === 1 ? "1 combo" : `${count} combos`;
  const onlyRings = lines.length > 0 && lines.every(isRingLine);
  if (onlyRings) return count === 1 ? "1 anillo" : `${count} anillos`;
  return `${count} ${count === 1 ? "pieza" : "piezas"}`;
}

function isFinishIdSafe(value: unknown): value is FinishId {
  return (
    value === "lilac" ||
    value === "white" ||
    value === "black" ||
    value === "gold" ||
    value === "silver"
  );
}
