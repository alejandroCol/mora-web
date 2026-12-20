import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error node:test carga el .ts directo; tsc no admite esa extensión
import { cleanBody, cleanLine, len, readingMinutes } from "./suenosText.ts";

test("cleanLine deja el título en una línea, sin invisibles ni bidi", () => {
  assert.equal(cleanLine("  Volar\n sobre‮ el mar​  "), "Volar sobre elmar");
});

test("cleanBody normaliza NFC y limita renglones en blanco", () => {
  assert.equal(cleanBody("é\r\n\r\n\r\n\r\nfin؜᠎"), "é\n\nfin");
});

test("cleanBody conserva el ZWJ de los emoji compuestos", () => {
  assert.equal(cleanBody("a\u{1F468}\u200d\u{1F469}b"), "a\u{1F468}\u200d\u{1F469}b");
});

test("len cuenta code points", () => {
  assert.equal(len("a\u{1F319}b"), 3);
});

test("readingMinutes redondea hacia arriba", () => {
  assert.equal(readingMinutes(0), 1);
  assert.equal(readingMinutes(201), 2);
});
