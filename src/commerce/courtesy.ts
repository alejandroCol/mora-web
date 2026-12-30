/** Pedido que NO es una venta: regalo o reposición por garantía de fábrica. */
export type CourtesyKind = "gift" | "warranty";

type CourtesyOrder = { meta?: { gift?: boolean; warranty?: unknown; splitFrom?: unknown } };

/** `gift` gana si por error vienen ambos. */
export function courtesyKind(order: CourtesyOrder): CourtesyKind | null {
  const meta = order.meta;
  if (!meta) return null;
  if (meta.gift === true) return "gift";
  if (meta.warranty && typeof meta.warranty === "object") return "warranty";
  return null;
}

/** No es venta: cortesía (regalo o garantía) o paquete aparte de otro pedido. */
export function isCourtesyOrder(order: CourtesyOrder): boolean {
  return courtesyKind(order) !== null || Boolean(order.meta?.splitFrom);
}

export function courtesyLabel(order: CourtesyOrder): "Regalo" | "Garantía" | null {
  const kind = courtesyKind(order);
  return kind === "gift" ? "Regalo" : kind === "warranty" ? "Garantía" : null;
}
