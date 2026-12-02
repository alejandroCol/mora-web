import {
  CASE_PRODUCT,
  caseColor,
  caseLineKey,
  isCaseColorId,
  type CaseColorId,
} from "@/lib/cases";
import {
  finishLabel,
  isModelId,
  products,
  type FinishId,
  type ModelId,
} from "@/lib/catalog";
import { COMBO_PRODUCT, comboLineKey, comboTitle, isComboVariantId, type ComboVariantId } from "@/lib/combo";
import { isAccessoryLine, isCaseLine, isComboLine, lineFinishTitle, lineName, lineUnitPrice } from "./lines";
import { isSizePending, PENDING_SIZE } from "./sizing";
import type { CartLine, OrderItem, SizingMethod } from "./types";

export function inventorySku(modelId: ModelId, finishId: FinishId, size: number) {
  return `${modelId}__${finishId}__${size}`;
}

/** El case no tiene talla: una referencia de stock por color. */
export function caseSku(colorId: CaseColorId) {
  return `case__${colorId}`;
}

/** El Combo Regalo es una sola referencia: la caja ya armada. */
export function comboSku(variant: ComboVariantId = COMBO_PRODUCT.variant) {
  return `combo__${variant}`;
}

export type ParsedSku =
  | { modelId: ModelId; finishId: FinishId; size: number | null }
  | { modelId: "case"; finishId: CaseColorId; size: null }
  | { modelId: "combo"; finishId: ComboVariantId; size: null };

export function parseInventorySku(sku: string): ParsedSku | null {
  const parts = sku.split("__");
  if (parts[0] === "case") {
    const colorId = parts[1];
    if (parts.length !== 2 || !isCaseColorId(colorId)) return null;
    return { modelId: "case", finishId: colorId, size: null };
  }
  if (parts[0] === "combo") {
    const variant = parts[1];
    if (parts.length !== 2 || !isComboVariantId(variant)) return null;
    return { modelId: "combo", finishId: variant, size: null };
  }
  const [modelId, finishId, sizeRaw] = parts as [ModelId, FinishId, string?];
  const product = products[modelId];
  if (!product || !product.finishes.includes(finishId)) return null;
  if (parts.length === 2) return { modelId, finishId, size: null };
  const size = Number(sizeRaw);
  if (!Number.isInteger(size) || size <= 0) return null;
  return { modelId, finishId, size };
}

export function stockSku(line: {
  kind?: string;
  modelId: string;
  finishId: string;
  size: number;
  sizing?: SizingMethod;
}) {
  if (isCaseLine(line)) {
    return isCaseColorId(line.finishId) ? caseSku(line.finishId) : null;
  }
  if (isComboLine(line)) {
    return isComboVariantId(line.finishId) ? comboSku(line.finishId) : null;
  }
  if (!isModelId(line.modelId)) return null;
  if (isSizePending(line)) return null;
  const product = products[line.modelId];
  if (!product?.sizes.includes(line.size) || !product.finishes.includes(line.finishId as FinishId)) {
    return null;
  }
  return inventorySku(line.modelId, line.finishId as FinishId, line.size);
}

export function inventoryLabel(sku: string) {
  const parsed = parseInventorySku(sku);
  if (!parsed) return "esa pieza";
  if (parsed.modelId === "case") {
    return `Mora ${CASE_PRODUCT.name} ${caseColor(parsed.finishId).title}`;
  }
  if (parsed.modelId === "combo") return comboTitle();
  const name = `Mora ${products[parsed.modelId].name} ${finishLabel(parsed.modelId, parsed.finishId)}`;
  return parsed.size ? `${name} talla ${parsed.size}` : name;
}

export function cartLineKey(
  modelId: ModelId,
  finishId: FinishId,
  size: number,
  sizing: SizingMethod = "self",
) {
  if (sizing === "kit") return `${modelId}:${finishId}:kit`;
  return `${modelId}:${finishId}:${size}`;
}

export function normalizeCartLine(line: CartLine): CartLine {
  if (isCaseLine(line)) {
    const colorId = isCaseColorId(line.finishId) ? line.finishId : CASE_PRODUCT.colors[0];
    return {
      key: caseLineKey(colorId),
      kind: "case",
      modelId: "case",
      finishId: colorId,
      size: 0,
      sizing: "self",
      qty: Math.max(1, Math.round(line.qty || 1)),
    };
  }
  if (isComboLine(line)) {
    return {
      key: comboLineKey(),
      kind: "combo",
      modelId: "combo",
      finishId: COMBO_PRODUCT.variant,
      size: 0,
      sizing: "self",
      qty: Math.max(1, Math.round(line.qty || 1)),
    };
  }
  if (!isModelId(line.modelId)) {
    return normalizeCartLine({ ...line, kind: "case", modelId: "case" });
  }
  const sizing: SizingMethod = line.sizing ?? "self";
  const size = sizing === "kit" ? line.size || PENDING_SIZE : line.size;
  return {
    ...line,
    kind: "ring",
    modelId: line.modelId,
    sizing,
    size,
    key: cartLineKey(line.modelId, line.finishId as FinishId, size, sizing),
  };
}

/** Por qué una línea (ya normalizada) no se puede vender, o null si todas sirven. */
export function cartLinesError(lines: CartLine[]): string | null {
  for (const line of lines) {
    if (isCaseLine(line)) {
      if (!isCaseColorId(line.finishId)) return "Hay un case inválido.";
      continue;
    }
    if (isComboLine(line)) {
      if (!isComboVariantId(line.finishId)) return "Hay un combo inválido.";
      continue;
    }
    if (!isModelId(line.modelId)) return "Hay un anillo inválido.";
    const product = products[line.modelId];
    if (!product || !product.finishes.includes(line.finishId as FinishId)) {
      return "Hay un anillo inválido.";
    }
    if (isSizePending(line)) continue;
    if (!product.sizes.includes(line.size)) return "Hay una talla inválida.";
  }
  return null;
}

export function lineToOrderItem(line: CartLine): OrderItem {
  const normalized = normalizeCartLine(line);
  if (isAccessoryLine(normalized)) {
    return {
      ...normalized,
      sku: stockSku(normalized) ?? "",
      name: lineName(normalized),
      finishTitle: lineFinishTitle(normalized),
      unitPrice: lineUnitPrice(normalized),
    };
  }
  const model = products[normalized.modelId as ModelId];
  return {
    ...normalized,
    sku: stockSku(normalized) ?? "",
    name: `Mora ${model.name}`,
    finishTitle: finishLabel(normalized.modelId as ModelId, normalized.finishId as FinishId),
    unitPrice: model.price,
  };
}

export function availableUnits(units: number, reserved: number) {
  return Math.max(0, Math.round(units) - Math.round(reserved));
}
