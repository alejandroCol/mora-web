import { liveGuide, unattachedGuides } from "./addressChange";
import type { MoraOrder, ShipmentKind } from "./types";

/**
 * Heka como respaldo cuando Dropi no da precio, y las guías que no se sabe si quedaron creadas.
 * Cada guía se cobra: ante la duda no se ofrece otra.
 */

/** Frase del error cuando la transportadora no confirmó si creó la guía: el panel cierra el selector. */
export const UNCERTAIN_GUIDE_MARK = "La guía pudo quedar creada";

export type UncertainCreate = { provider: "dropi" | "heka"; kind: ShipmentKind };

/** Para el `catch` de la llamada que crea: sin `rejected`, la guía pudo quedar creada (y cobrada). */
export function flagUncertain(error: unknown, provider: UncertainCreate["provider"], kind: ShipmentKind): never {
  const failure = error instanceof Error ? error : new Error("No respondió.");
  if ((failure as { rejected?: boolean }).rejected === true) throw failure;
  throw Object.assign(failure, { uncertain: { provider, kind } satisfies UncertainCreate });
}

/** Por qué este tramo no puede usar el respaldo de Heka: ya tiene guía u orden, o quedó una sin confirmar. */
export function hekaFallbackBlock(order: MoraOrder, kind: ShipmentKind | null): "guide" | "uncertain" | null {
  if (!kind || order.shipments?.[kind]?.dropiOrderId?.trim() || liveGuide(order, kind)) return "guide";
  // Una guía creada que no quedó adjunta también está cobrada.
  return order.meta?.guideUncertain?.[kind] || unattachedGuides(order).length ? "uncertain" : null;
}
