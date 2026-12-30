import { isCourtesyOrder } from "@/commerce/courtesy";
import { isRingLine } from "@/commerce/lines";
import { RING_SOLD_STATUSES } from "@/commerce/rings";
import type { MoraOrder } from "@/commerce/types";
import { finishLabel, isFinishId, isModelId, products, type FinishId, type ModelId } from "@/lib/catalog";

/**
 * Comprobante de regalo: la página navideña que el comprador le comparte a quien recibe el anillo.
 * No tiene nada que ver con `meta.gift` (cortesías del equipo) ni con la colección `gifts`.
 */
export type GiftReceiptRing = { modelId: ModelId; finishId: FinishId };

type GiftReceiptOrder = Pick<MoraOrder, "status" | "items"> & {
  meta?: { gift?: boolean; warranty?: unknown; splitFrom?: unknown };
};

/** Un anillo por línea del pedido. Vacío = este pedido no tiene comprobante de regalo. */
export function giftReceiptRings(order: GiftReceiptOrder): GiftReceiptRing[] {
  if (!RING_SOLD_STATUSES.includes(order.status) || isCourtesyOrder(order)) return [];
  return order.items.flatMap((item) => {
    if (!isRingLine(item) || !isModelId(item.modelId) || !isFinishId(item.finishId)) return [];
    return [{ modelId: item.modelId, finishId: item.finishId }];
  });
}

export function giftReceiptRingName({ modelId, finishId }: GiftReceiptRing) {
  return `Mora ${products[modelId].name} · ${finishLabel(modelId, finishId)}`;
}

/** `index` es la posición dentro de `giftReceiptRings`. */
export function giftReceiptPath(token: string, index = 0) {
  return `/regalo/${token}${index > 0 ? `?a=${index}` : ""}`;
}
