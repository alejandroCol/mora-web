import type { StaffRole } from "./roles";
import type { BackorderCoverage, BackorderRow, MoraOrder, OrderItem } from "./types";

/**
 * Talla reservada: el founder pone una talla sin stock. La línea (`item.backorder`) tiene talla y
 * sku pero NO ha descontado inventario: no repone nada al cancelar, devolver, cambiar o dividir.
 * Se descuenta cuando se «cubre» con unidades nuevas, y ahí se quita la marca.
 *
 * Puro y sin importaciones de ejecución: lo prueba `node:test` y lo usan servidor y panel.
 */

export const NO_STOCK_CODE = "no_stock";

export const BACKORDER_LABEL = "Talla reservada (sin stock)";

/** Pregunta al founder tras un `no_stock`. La talla sale del mensaje del servidor. */
export function noStockQuestion(error: string | undefined, fallbackSize: number) {
  const size = /talla (\d+)/i.exec(error ?? "")?.[1] ?? fallbackSize;
  return `No hay stock de talla ${size}. ¿Dejarla reservada?`;
}

/** Reservar y cubrir es solo del founder. */
export function canManageBackorders(role: StaffRole) {
  return role === "founder";
}

/** Líneas que sí salieron del inventario: las únicas que pueden volver a él. */
export function stockedItems<T extends Pick<OrderItem, "backorder">>(items: T[]): T[] {
  return items.filter((item) => !item.backorder);
}

export function hasBackorder(items: Pick<OrderItem, "backorder">[]) {
  return items.some((item) => item.backorder);
}

export function withoutBackorder(item: OrderItem): OrderItem {
  if (!item.backorder) return item;
  const next = { ...item };
  delete next.backorder;
  return next;
}

/**
 * Reparte el stock libre entre las líneas que ahora salen del inventario. `net`: lo que sale menos
 * lo que vuelve, por sku. `candidates`: líneas que se pueden reservar (anillos sin obsequio que
 * estrenan sku), por posición en `items`. Se asigna línea por línea en orden de índice; la que no
 * cabe completa queda reservada y sale de `net`. Obsequios y lo demás de `net` van primero.
 *
 * `short`: primer sku sin stock suficiente, o "". `resolvable`: con reservas alcanza.
 */
export function allocateStock(
  items: Pick<OrderItem, "sku" | "qty">[],
  candidates: number[],
  net: Map<string, number>,
  free: Map<string, number>,
) {
  const reserved: number[] = [];
  const next = new Map(net);
  let short = "";
  let resolvable = true;
  for (const [sku, need] of net) {
    const available = free.get(sku) ?? 0;
    if (need <= 0 || available >= need) continue;
    short ||= sku;
    const lines = candidates.filter((index) => items[index]?.sku === sku).sort((a, b) => a - b);
    const qtyOf = (index: number) => Math.max(1, Math.round(items[index].qty));
    let budget = available - (need - lines.reduce((sum, index) => sum + qtyOf(index), 0));
    if (budget < 0) {
      resolvable = false;
      continue;
    }
    for (const index of lines) {
      const qty = qtyOf(index);
      if (qty <= budget) {
        budget -= qty;
        continue;
      }
      reserved.push(index);
      next.set(sku, (next.get(sku) ?? 0) - qty);
    }
  }
  for (const [sku, qty] of next) if (qty === 0) next.delete(sku);
  return { reserved: reserved.sort((a, b) => a - b), net: next, short, resolvable };
}

/** Pedidos cuyas reservas se pueden cubrir. El paquete aparte se maneja desde el original. */
export function canCoverOrder(order: Pick<MoraOrder, "status" | "meta">) {
  return (
    order.status !== "cancelled" &&
    order.status !== "awaiting_payment" &&
    !order.meta?.splitFrom &&
    !order.meta?.oversold
  );
}

/** Una fila por línea reservada, de la más antigua a la más nueva. `label` lo pone el servidor. */
export function backorderRows(orders: MoraOrder[], label: (sku: string) => string): BackorderRow[] {
  return orders
    .filter(canCoverOrder)
    .flatMap((order) =>
      order.items.flatMap((item, itemIndex) =>
        item.backorder
          ? [
              {
                orderId: order.id,
                orderNumber: order.orderNumber,
                customer: `${order.customer.firstName} ${order.customer.lastName}`.trim(),
                status: order.status,
                itemIndex,
                sku: item.sku,
                label: label(item.sku),
                size: item.size,
                qty: Math.max(1, Math.round(item.qty)),
                at: item.backorder.at,
                by: item.backorder.by,
              },
            ]
          : [],
      ),
    )
    .sort((a, b) => a.at - b.at || a.orderNumber.localeCompare(b.orderNumber) || a.itemIndex - b.itemIndex);
}

/** Qué filas cubre el stock libre: de la más antigua a la más nueva, solo líneas completas. */
export function planCover<T extends { sku: string; qty: number }>(rows: T[], sku: string, free: number): T[] {
  let left = free;
  return rows.filter((row) => {
    if (row.sku !== sku || row.qty > left) return false;
    left -= row.qty;
    return true;
  });
}

/** Resumen por sku para el cuadro y el diálogo de inventario. */
export function backorderCoverage(rows: BackorderRow[], free: Map<string, number>): BackorderCoverage[] {
  return [...new Set(rows.map((row) => row.sku))].map((sku) => {
    const own = rows.filter((row) => row.sku === sku);
    const fits = planCover(own, sku, free.get(sku) ?? 0);
    return {
      sku,
      label: own[0].label,
      free: free.get(sku) ?? 0,
      reservedUnits: own.reduce((sum, row) => sum + row.qty, 0),
      coverableUnits: fits.reduce((sum, row) => sum + row.qty, 0),
      coverableOrderNumbers: [...new Set(fits.map((row) => row.orderNumber))],
    };
  });
}
