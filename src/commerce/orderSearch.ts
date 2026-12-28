import { foldSearch } from "@/crm/search";
import { orderGuides } from "./tracking";
import type { MoraOrder } from "./types";

/** Buscador de pedidos, puro: lo usan el tablero de ventas y el servidor. */

/** Desde cuántos dígitos se compara contra cédula y teléfono. */
const MIN_ID_DIGITS = 4;

const onlyDigits = (value: string) => value.replace(/\D/g, "");

/** `1181`, `#1181`, `MORA-1181` o `mora 1181` → `1181`; vacío si no es un número de pedido. */
function orderNumberDigits(query: string) {
  return query.trim().match(/^(?:mora[\s-]*)?#?\s*(\d+)$/i)?.[1] ?? "";
}

/** Dígitos de una cédula o un teléfono escritos con puntos, espacios o indicativo; vacío si hay letras. */
function idDigits(query: string) {
  const q = query.trim();
  if (!/^\+?[\d\s.\-()]+$/.test(q)) return "";
  const digits = onlyDigits(q);
  // El indicativo de Colombia no siempre quedó guardado con el teléfono.
  const hasCountry = digits.startsWith("57") && (q.startsWith("+") || digits.length === 12);
  const local = hasCountry ? digits.slice(2) : digits;
  return local.length >= MIN_ID_DIGITS ? local : "";
}

/** La búsqueda nombra justo el número de este pedido. */
export function isExactOrderNumber(order: MoraOrder, query: string) {
  const digits = orderNumberDigits(query);
  return Boolean(digits) && onlyDigits(order.orderNumber) === digits;
}

/** Número (también parcial), cédula, teléfono, nombre, correo o guía. Sin texto no coincide nada. */
export function matchesOrderQuery(order: MoraOrder, query: string) {
  const q = foldSearch(query.trim());
  if (!q) return false;

  const number = orderNumberDigits(q);
  if (number && onlyDigits(order.orderNumber).includes(number)) return true;

  const { firstName, lastName, email, phone, documentNumber } = order.customer;
  const id = idDigits(q);
  if (id && [phone, documentNumber].some((value) => onlyDigits(value ?? "").includes(id))) return true;

  const name = foldSearch(`${firstName} ${lastName}`);
  if (q.split(/\s+/).every((word) => name.includes(word))) return true;

  const discarded = (order.discardedGuides ?? []).flatMap((guide) => [guide.number, guide.dropiOrderId]);
  return [
    order.orderNumber,
    email,
    order.shipping.trackingNumber,
    ...orderGuides(order).map((guide) => guide.number),
    ...discarded,
  ].some((value) => foldSearch(value ?? "").includes(q));
}
