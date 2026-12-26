import assert from "node:assert/strict";
import test from "node:test";
import type { OrderItem } from "./types";
// @ts-expect-error node:test carga el .ts directo; tsc no admite esa extensión
import { samePiece } from "./orderEdit.ts";

const piece = (modelId: OrderItem["modelId"], finishId: OrderItem["finishId"], sku = "") => ({ modelId, finishId, sku });

test("con medidor, otro color es otra pieza", () => {
  assert.equal(samePiece(piece("titan", "silver"), piece("titan", "gold")), false);
});

test("con medidor, mismo modelo y color es la misma pieza", () => {
  assert.equal(samePiece(piece("titan", "silver"), piece("titan", "silver")), true);
});

test("con medidor, mismo color en otro modelo es otra pieza", () => {
  assert.equal(samePiece(piece("titan", "silver"), piece("aero", "silver")), false);
});

test("mismo SKU es la misma pieza", () => {
  const sku = "titan__silver__8";
  assert.equal(samePiece(piece("titan", "silver", sku), piece("titan", "silver", sku)), true);
});

test("otra talla es otra pieza", () => {
  assert.equal(
    samePiece(piece("titan", "silver", "titan__silver__8"), piece("titan", "silver", "titan__silver__9")),
    false,
  );
});

test("pasar de medidor a talla, o al revés, es otra pieza", () => {
  const sized = piece("titan", "silver", "titan__silver__8");
  const pending = piece("titan", "silver");
  assert.equal(samePiece(pending, sized), false);
  assert.equal(samePiece(sized, pending), false);
});
