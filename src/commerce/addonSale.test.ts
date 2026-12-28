import assert from "node:assert/strict";
import test from "node:test";
import type { MoraOrder } from "./types";
import {
  addonCardVisibility,
  addonDescendants,
  addonListVisibility,
  addonPlaceLabel,
  addonRoot,
  addonRootNumber,
  addonDeclaredCop,
  addonFollows,
  addonLagsParent,
  addonOwnNotes,
  addonLinesError,
  addonOrderId,
  addonPackageItems,
  addonPriceError,
  addonRequestLines,
  addonRollsBack,
  canShipWithParent,
  hasAnyGuide,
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

test("va con el envío si la original está pagada sin salir, aunque ya tenga guía", () => {
  assert.equal(canShipWithParent(order()), true);
  assert.equal(canShipWithParent(order({ shipping: { trackingNumber: "123" } })), true);
  assert.equal(canShipWithParent(order({ status: "in_transit" })), false);
  assert.equal(canShipWithParent(order({ status: "sizer_transit" })), false);
  assert.equal(canShipWithParent(child()), false);
});

test("hay guía si algún tramo tiene guía, número u orden de Dropi", () => {
  assert.equal(hasAnyGuide(order()), false);
  assert.equal(hasAnyGuide(order({ shipping: { trackingNumber: "123" } })), true);
  assert.equal(hasAnyGuide(order({ shipments: { sizer: { hekaGuideId: "9" } } })), true);
  assert.equal(hasAnyGuide(order({ shipments: { rings: { dropiOrderId: "9" } } })), true);
});

const parent = (status = "paid") => order({ id: "p1", status });

test("añadidura que viaja con la principal: dentro, salvo que vaya atrasada", () => {
  assert.equal(addonCardVisibility(order(), undefined), "order");
  assert.equal(addonCardVisibility(child(), parent()), "inside");
  assert.equal(addonCardVisibility(child("in_transit"), parent("in_transit")), "inside");
  assert.equal(addonCardVisibility(child("delivered"), parent("delivered")), "inside");
  assert.equal(addonCardVisibility(child("paid"), parent("in_transit")), "addon");
  assert.equal(addonCardVisibility(child("in_transit"), parent("delivered")), "addon");
  assert.equal(addonLagsParent(child("paid"), parent("in_transit")), true);
  assert.equal(addonLagsParent(child("paid"), parent("delivered")), true);
  assert.equal(addonLagsParent(child("cancelled"), parent("delivered")), false);
  assert.equal(addonLagsParent(child("paid", false), parent("delivered")), false);
});

test("añadidura con envío aparte: dentro solo si está entregada o cancelada", () => {
  assert.equal(addonCardVisibility(child("paid", false), parent()), "addon");
  assert.equal(addonCardVisibility(child("in_transit", false), parent("delivered")), "addon");
  assert.equal(addonCardVisibility(child("delivered", false), parent()), "inside");
  assert.equal(addonCardVisibility(child("cancelled", false), parent()), "inside");
});

test("sin principal cargada, con ella cancelada o con devolución pendiente tiene tarjeta", () => {
  assert.equal(addonCardVisibility(child(), undefined), "addon");
  assert.equal(addonCardVisibility(child(), parent("cancelled")), "addon");
  const due = { ...child("cancelled"), refund: { amountCop: 5000 } } as unknown as MoraOrder;
  assert.equal(addonCardVisibility(due, parent()), "addon");
  const settled = { ...due, refund: { amountCop: 5000, settledAt: 1 } } as unknown as MoraOrder;
  assert.equal(addonCardVisibility(settled, parent()), "inside");
});

test("observaciones propias de la añadidura, sin la automática", () => {
  const meta = { addonOf: { orderId: "p1", orderNumber: "MORA-1" } };
  assert.equal(addonOwnNotes(order({ meta, notes: "Añadido a MORA-1" })), "");
  assert.equal(addonOwnNotes(order({ meta, notes: "Añadido a MORA-1\nVa envuelto" })), "Va envuelto");
  assert.equal(addonOwnNotes(order({ meta })), "");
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

const node = (id: string, parentId?: string, status = "paid", withShipment = false) =>
  order({
    id,
    status,
    orderNumber: `MORA-${id}`,
    meta: parentId ? { addonOf: { orderId: parentId, orderNumber: `MORA-${parentId}`, withShipment } } : {},
  });

const byId = (orders: MoraOrder[]) => new Map(orders.map((item) => [item.id, item]));
const ids = (orders: MoraOrder[] | undefined) => (orders ?? []).map((item) => item.id);

test("añadidura de añadidura: todo resuelve a la venta raíz", () => {
  const orders = [node("1291"), node("1307", "1291", "paid", true), node("1310", "1307")];
  const map = byId(orders);
  assert.equal(addonRoot(orders[2], map).id, "1291");
  assert.equal(addonRootNumber(orders[2], map), "MORA-1291");
  assert.equal(addonRootNumber(orders[0], map), "");
  const all = addonDescendants(orders);
  assert.deepEqual(ids(all.get("1291")), ["1307", "1310"]);
  assert.deepEqual(ids(all.get("1307")), ["1310"]);
});

test("ninguna descendiente queda inalcanzable: o tiene tarjeta o la muestra una ascendiente con tarjeta", () => {
  const statuses = ["paid", "in_transit", "delivered", "cancelled"];
  for (const a of statuses) {
    for (const b of statuses) {
      for (const c of statuses) {
        for (const rides of [true, false]) {
          const orders = [node("1291", undefined, a), node("1307", "1291", b, rides), node("1310", "1307", c, !rides)];
          const map = byId(orders);
          const all = addonDescendants(orders);
          const carded = orders.filter((item) => addonListVisibility(item, map) !== "inside").map((item) => item.id);
          for (const item of orders) {
            const reachable =
              carded.includes(item.id) || carded.some((id) => ids(all.get(id)).includes(item.id));
            assert.equal(reachable, true, `${a} ${b} ${c} ${rides} ${item.id}`);
          }
        }
      }
    }
  }
});

test("con la raíz cancelada, las descendientes tienen tarjeta", () => {
  const orders = [node("1", undefined, "cancelled"), node("2", "1", "delivered"), node("3", "2", "delivered")];
  assert.equal(addonListVisibility(orders[2], byId(orders)), "addon");
});

test("raíz sin cargar o ciclo en los datos: no se pierde nada", () => {
  const loose = [node("2", "1"), node("3", "2", "delivered")];
  assert.equal(addonListVisibility(loose[0], byId(loose)), "addon");
  assert.equal(addonListVisibility(loose[1], byId(loose)), "inside");
  assert.equal(addonRootNumber(loose[1], byId(loose)), "MORA-1");
  const cycle = [node("1", "2", "delivered"), node("2", "1", "delivered")];
  assert.equal(addonListVisibility(cycle[0], byId(cycle)), "addon");
  assert.equal(addonListVisibility(cycle[1], byId(cycle)), "addon");
  assert.deepEqual(ids(addonDescendants(cycle).get("1")), ["2"]);
});

test("dónde va la añadidura, en la tarjeta de la principal", () => {
  const root = node("1");
  assert.equal(addonPlaceLabel(node("2", "1", "paid", true), "1", root), "Va en la caja");
  assert.equal(addonPlaceLabel(node("3", "2", "paid", true), "1", node("2", "1")), "Va en la caja de MORA-2");
  assert.equal(addonPlaceLabel(node("2", "1"), "1", root), "Envío aparte");
  assert.equal(addonPlaceLabel(node("2", "1", "delivered", true), "1", root), "Ya entregada");
  assert.equal(addonPlaceLabel(node("2", "1", "cancelled"), "1", root), "Cancelada");
  assert.equal(addonPlaceLabel(node("2", "1", "paid", true), "1", node("1", undefined, "in_transit")), "Quedó atrás");
});
