import assert from "node:assert/strict";
import test from "node:test";
import type { MoraOrder, OrderItem } from "./types";
import {
  allocateStock,
  backorderCoverage,
  backorderRows,
  canManageBackorders,
  planCover,
  stockedItems,
  // @ts-expect-error node:test carga el .ts directo; tsc no admite esa extensión
} from "./backorder.ts";

const item = (sku: string, qty = 1, extra: Partial<OrderItem> = {}) =>
  ({ sku, qty, size: 7, ...extra }) as OrderItem;
const mark = (at: number) => ({ backorder: { at, by: "f" } });
const order = (id: string, items: OrderItem[], extra: Partial<MoraOrder> = {}) =>
  ({ id, orderNumber: id, status: "paid", customer: { firstName: "Ana", lastName: "Paz" }, items, ...extra }) as MoraOrder;

test("solo el founder reserva o cubre", () => {
  assert.equal(canManageBackorders("founder"), true);
  assert.equal(canManageBackorders("superadmin"), false);
  assert.equal(canManageBackorders("vendedor"), false);
});

test("lo reservado no cuenta como salido del inventario", () => {
  assert.deepEqual(stockedItems([item("a"), item("b", 1, mark(1))]).map((row) => row.sku), ["a"]);
});

test("dos líneas y una libre: la primera sale, la segunda queda reservada", () => {
  const result = allocateStock([item("a"), item("a")], [0, 1], new Map([["a", 2]]), new Map([["a", 1]]));
  assert.deepEqual(result.reserved, [1]);
  assert.equal(result.net.get("a"), 1);
  assert.equal(result.short, "a");
});

test("la línea que no cabe completa se reserva entera", () => {
  const result = allocateStock([item("a", 2)], [0], new Map([["a", 2]]), new Map([["a", 1]]));
  assert.deepEqual(result.reserved, [0]);
  assert.equal(result.net.has("a"), false);
});

test("lo que vuelve suma; un obsequio que no cabe no se arregla reservando", () => {
  // Sale 1 (línea) y vuelve 1: no falta nada.
  assert.equal(allocateStock([item("a")], [0], new Map(), new Map()).short, "");
  const result = allocateStock([item("a")], [0], new Map([["a", 2]]), new Map([["a", 0]]));
  assert.equal(result.resolvable, false);
});

test("cubrir: de la más antigua a la más nueva, solo líneas completas", () => {
  const rows = backorderRows(
    [order("2", [item("a", 1, mark(20))]), order("1", [item("a", 2, mark(10))])],
    (sku) => sku,
  );
  assert.deepEqual(rows.map((row) => row.orderNumber), ["1", "2"]);
  assert.deepEqual(planCover(rows, "a", 1).map((row) => row.orderNumber), ["2"]);
  assert.deepEqual(planCover(rows, "a", 3).map((row) => row.orderNumber), ["1", "2"]);
  assert.equal(backorderCoverage(rows, new Map([["a", 2]]))[0].coverableUnits, 2);
});

test("canceladas, paquetes aparte y sobrevendidas no se cubren; despachadas sí", () => {
  const items = [item("a", 1, mark(1))];
  const rows = backorderRows(
    [
      order("x", items, { status: "cancelled" }),
      order("y", items, { meta: { splitFrom: { orderId: "1", orderNumber: "1" } } }),
      order("z", items, { meta: { oversold: true } }),
      order("t", items, { status: "in_transit" }),
      order("d", items, { status: "delivered" }),
    ],
    (sku) => sku,
  );
  assert.deepEqual(rows.map((row) => row.orderNumber), ["d", "t"]);
});
