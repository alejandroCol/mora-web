import assert from "node:assert/strict";
import test from "node:test";
import type { MoraOrder } from "./types";
import {
  addonDeclaredCop,
  addonFollows,
  addonLinesError,
  addonOrderId,
  addonPackageItems,
  addonPriceError,
  addonRequestLines,
  addonRollsBack,
  canShipWithParent,
  mergeAddonLines,
  needsPaymentReference,
  recentAddonDuplicate,
  sameQuantities,
  validAddonRequestId,
  // @ts-expect-error node:test carga el .ts directo; tsc no admite esa extensión
} from "./addonSale.ts";
// @ts-expect-error node:test carga el .ts directo; tsc no admite esa extensión
import { buildInvoiceLines } from "../invoices/tax.ts";

const order = (patch: Record<string, unknown> = {}) =>
  ({
    status: "paid",
    orderNumber: "MORA-2",
    shipping: { ciudad: "Cali" },
    items: [{ key: "case:mint" }],
    ...patch,
  }) as unknown as MoraOrder;

const child = (status = "paid", withShipment = true) =>
  order({ status, meta: { addonOf: { orderId: "p1", orderNumber: "MORA-1", withShipment } } });

test("el id de la hija es determinista y el id de solicitud se valida", () => {
  assert.equal(addonOrderId("p1", "abc12345"), addonOrderId("p1", "abc12345"));
  assert.equal(validAddonRequestId("abc12345"), true);
  assert.equal(validAddonRequestId("a/b-12345"), false);
  assert.equal(validAddonRequestId(undefined), false);
});

test("valor cobrado: entero, mayor que cero y hasta el catálogo", () => {
  assert.equal(addonPriceError(50000, 60000), null);
  assert.equal(addonPriceError(60000, 60000), null);
  assert.equal(addonPriceError(1000, 60000), null);
  for (const bad of [0, -1, 999, 10.5, Number.NaN, 60001]) assert.notEqual(addonPriceError(bad, 60000), null);
});

test("referencia obligatoria solo en enlaces y créditos", () => {
  assert.equal(needsPaymentReference("bold"), true);
  assert.equal(needsPaymentReference("addi"), true);
  assert.equal(needsPaymentReference("sistecredito"), true);
  assert.equal(needsPaymentReference("transferencia"), false);
});

test("va con el envío solo si la original está pagada y sin guía", () => {
  assert.equal(canShipWithParent(order()), true);
  assert.equal(canShipWithParent(order({ status: "in_transit" })), false);
  assert.equal(canShipWithParent(order({ shipping: { trackingNumber: "123" } })), false);
  assert.equal(canShipWithParent(order({ shipments: { sizer: { hekaGuideId: "9" } } })), false);
  assert.equal(canShipWithParent(order({ shipments: { rings: { dropiOrderId: "9" } } })), false);
  assert.equal(canShipWithParent(child()), false);
});

test("la hija sigue a la original solo hacia adelante y si va en su paquete", () => {
  assert.equal(addonFollows(child(), "p1", "in_transit"), true);
  assert.equal(addonFollows(child("in_transit"), "p1", "delivered"), true);
  assert.equal(addonFollows(child("delivered"), "p1", "delivered"), false);
  assert.equal(addonFollows(child("cancelled"), "p1", "delivered"), false);
  assert.equal(addonFollows(child("paid", false), "p1", "in_transit"), false);
  assert.equal(addonFollows(child(), "otro", "in_transit"), false);
  assert.equal(addonFollows(child(), "p1", "sizer_transit"), false);
});

test("contenido del paquete: solo hijas vivas que van con la original", () => {
  const rows = addonPackageItems("p1", [child(), child("cancelled"), child("paid", false)]);
  assert.equal(rows.length, 1);
});

test("duplicado: misma referencia, cantidad y total, viva y de hace menos de 15 minutos", () => {
  const now = 1_000_000_000;
  const item = { sku: "case__mint", qty: 1 };
  const made = (patch: Record<string, unknown> = {}) =>
    order({ createdAt: now - 60_000, items: [item], totals: { total: 50000 }, ...patch });
  assert.ok(recentAddonDuplicate([made()], [item], 50000, now));
  for (const other of [
    made({ status: "cancelled" }),
    made({ createdAt: now - 16 * 60_000 }),
    made({ items: [{ sku: "case__rose", qty: 1 }] }),
    made({ items: [{ sku: "case__mint", qty: 2 }] }),
    made({ totals: { total: 40000 } }),
  ]) {
    assert.equal(recentAddonDuplicate([other], [item], 50000, now), undefined);
  }
});

test("líneas repetidas se suman por key antes de mirar los topes", () => {
  const merged = mergeAddonLines([
    { key: "case:mint", qty: 3 },
    { key: "aero:lilac:7", qty: 1 },
    { key: "case:mint", qty: 3 },
  ]);
  assert.deepEqual(merged, [
    { key: "case:mint", qty: 6 },
    { key: "aero:lilac:7", qty: 1 },
  ]);
  assert.notEqual(addonLinesError(merged), null);
});

test("límites de la lista: no vacía, hasta 10 referencias y 5 por línea", () => {
  const rows = (n: number, qty = 1) => Array.from({ length: n }, () => ({ qty }));
  assert.equal(addonLinesError(rows(10, 5)), null);
  for (const bad of [[], rows(11), rows(1, 0), rows(1, 6), rows(1, 1.5)]) assert.notEqual(addonLinesError(bad), null);
});

test("el contrato anterior con `line` sigue valiendo", () => {
  const line = { key: "case:mint", qty: 1 };
  assert.deepEqual(addonRequestLines({ line } as never), [line]);
  assert.deepEqual(addonRequestLines({ lines: [line, line] } as never), [line, line]);
  assert.deepEqual(addonRequestLines({ lines: "x" } as never), []);
  assert.deepEqual(addonRequestLines({}), []);
});

test("duplicado con varias piezas: el orden no importa; las cantidades y las referencias sí", () => {
  const now = 1_000_000_000;
  const a = { sku: "case__mint", qty: 2 };
  const b = { sku: "aero__lilac__7", qty: 1 };
  const made = order({ createdAt: now - 60_000, items: [a, b], totals: { total: 90000 } });
  assert.ok(recentAddonDuplicate([made], [b, a], 90000, now));
  assert.ok(recentAddonDuplicate([made], [{ ...a, qty: 1 }, b, { ...a, qty: 1 }], 90000, now));
  assert.equal(recentAddonDuplicate([made], [a], 90000, now), undefined);
  assert.equal(recentAddonDuplicate([made], [a, { ...b, qty: 2 }], 90000, now), undefined);
  // Hija antigua de una pieza frente a una lista que la incluye y suma más.
  const old = order({ createdAt: now - 60_000, items: [a], totals: { total: 90000 } });
  assert.equal(recentAddonDuplicate([old], [a, b], 90000, now), undefined);
  assert.equal(sameQuantities([a, b], [b, a], (row: { sku: string }) => row.sku), true);
});

test("factura de 3 piezas con valores no divisibles: cuadra al peso", () => {
  const grosses = [33333, 33333, 33334];
  const invoice = buildInvoiceLines(
    grosses.map((gross, index) => ({ description: `Pieza ${index}`, code: `p${index}`, gross })),
    true,
  );
  assert.equal(invoice.lines.length, 3);
  assert.equal(invoice.payable, 100000);
  for (const line of invoice.lines as { lineExtension: number; taxAmount: number; gross: number }[]) {
    assert.equal(Math.round((line.lineExtension + line.taxAmount) * 100), line.gross * 100);
  }
});

test("si la original deja de ir en camino, la hija vuelve a pagada", () => {
  const moving = child("in_transit");
  assert.equal(addonRollsBack(moving, "p1", "in_transit", "paid"), true);
  assert.equal(addonRollsBack(moving, "p1", "in_transit", "sizer_transit"), true);
  assert.equal(addonRollsBack(moving, "p1", "in_transit", "delivered"), false);
  assert.equal(addonRollsBack(moving, "p1", "paid", "paid"), false);
  assert.equal(addonRollsBack(moving, "otro", "in_transit", "paid"), false);
  assert.equal(addonRollsBack(child("delivered"), "p1", "in_transit", "paid"), false);
  assert.equal(addonRollsBack(child("in_transit", false), "p1", "in_transit", "paid"), false);
});

test("valor declarado de las piezas añadidas", () => {
  const rows = [{ item: { unitPrice: 50000, qty: 2 } }, { item: { unitPrice: 30000, qty: 1 } }];
  assert.equal(addonDeclaredCop(rows), 130000);
  assert.equal(addonDeclaredCop([]), 0);
});
