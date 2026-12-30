import assert from "node:assert/strict";
// @ts-expect-error `registerHooks` existe en Node 22+; los tipos instalados son de Node 20
import { registerHooks } from "node:module";
import test from "node:test";
import type { MoraOrder } from "./types";

// El módulo usa las reglas reales de envío, que importan sin extensión y con «@/».
registerHooks({
  resolve(specifier: string, context: unknown, next: (target: string, context: unknown) => unknown) {
    const target = specifier.startsWith("@/")
      ? new URL(`../${specifier.slice(2)}`, import.meta.url).href
      : specifier;
    try {
      return next(target, context);
    } catch (error) {
      if (!/^(\.|file:)/.test(target)) throw error;
      return next(`${target}.ts`, context);
    }
  },
});

// @ts-expect-error node:test carga el .ts directo; tsc no admite esa extensión
const { addressChangeBlocker, addressStamp, planAddressChange } = await import("./addressChange.ts");

const ring = { key: "r", sku: "r", modelId: "aero", finishId: "x", size: 8, sizing: "self", qty: 1 };
const kitRing = { ...ring, sizing: "kit" };
const unsized = { ...ring, sizing: "kit", size: 0 };

const cali = { departamento: "VALLE DEL CAUCA", ciudad: "SANTIAGO DE CALI", direccion: "Calle 1", envioCop: 0 };
const bogota = { departamento: "BOGOTÁ, D.C.", ciudad: "BOGOTÁ, D.C.", direccion: "Calle 2" };

const order = (patch: Record<string, unknown> = {}) =>
  ({ status: "paid", items: [ring], shipping: cali, timeline: [], ...patch }) as unknown as MoraOrder;

const heka = { kind: "rings", status: "pending", hekaGuideId: "g1", trackingNumber: "111", carrierLabel: "TCC" };
const local = { ...heka, hekaGuideId: "M-1-CALI", trackingNumber: "M-1-CALI", guideProvider: "mora" };

test("sin guía no hay nada que descartar", () => {
  const plan = planAddressChange(order(), bogota);
  assert.equal(plan.discard, "none");
  assert.equal(plan.blocker, null);
  assert.equal(plan.cityChanged, true);
});

test("guía de transportadora sin salir: descarte opcional y sugerido", () => {
  const sale = order({
    shipments: { rings: heka },
    shipping: { ...cali, ...heka, deliveryEstimate: "2 días" },
    emails: { guideReadySentAt: 1 },
  });
  const plan = planAddressChange(sale, { ...bogota, discard: true });
  assert.equal(plan.leg, "rings");
  assert.equal(plan.discard, "optional");
  assert.equal(plan.suggestDiscard, true);
  assert.equal(plan.willDiscard, true);
  assert.equal(plan.shipments, undefined);
  assert.equal(plan.shipping.trackingNumber, undefined);
  assert.equal(plan.shipping.carrierLabel, undefined);
  assert.equal(plan.shipping.deliveryEstimate, undefined);
  assert.equal(plan.discarded?.number, "111");
  assert.equal(plan.discarded?.notified, true);
  assert.deepEqual([...plan.emailKeys], ["guideReadySentAt", "dispatchedSentAt"]);
});

test("rótulo local a otro destino local no obliga a descartar", () => {
  const plan = planAddressChange(order({ shipments: { rings: local } }), {
    ...cali,
    ciudad: "JAMUNDÍ",
  });
  assert.equal(plan.discard, "optional");
  assert.equal(plan.suggestDiscard, false);
  assert.equal(plan.willDiscard, false);
});

test("rótulo local a destino nacional obliga a descartar", () => {
  const plan = planAddressChange(order({ shipments: { rings: local } }), bogota);
  assert.equal(plan.discard, "required");
  assert.equal(plan.willDiscard, true);
});

test("orden de Dropi sin guía obliga a descartar", () => {
  const leg = { kind: "rings", status: "pending", dropiOrderId: "55", guideProvider: "dropi" };
  const plan = planAddressChange(order({ shipments: { rings: leg } }), bogota);
  assert.equal(plan.discard, "required");
  assert.equal(plan.discarded?.dropiOrderId, "55");
});

test("en camino solo se edita el destino", () => {
  const sale = order({ status: "in_transit", shipments: { rings: { ...heka, status: "in_transit" } } });
  const plan = planAddressChange(sale, { ...bogota, discard: true });
  assert.equal(plan.blocker, null);
  assert.equal(plan.discard, "blocked");
  assert.equal(plan.willDiscard, false);
});

test("medidor viajando: no se descarta su guía", () => {
  const sale = order({
    status: "sizer_transit",
    items: [unsized],
    shipments: { sizer: { ...heka, kind: "sizer", status: "in_transit" } },
  });
  const plan = planAddressChange(sale, bogota);
  assert.equal(plan.leg, "sizer");
  assert.equal(plan.discard, "blocked");
});

test("con talla puesta se descarta la guía de anillos y el medidor se conserva", () => {
  const sizer = { kind: "sizer", status: "delivered", trackingNumber: "999", hekaGuideId: "s" };
  const sale = order({
    status: "sizer_transit",
    items: [kitRing],
    shipments: { sizer, rings: heka },
    shipping: { ...cali, trackingNumber: "111", hekaGuideId: "g1" },
  });
  const plan = planAddressChange(sale, { ...bogota, discard: true });
  assert.equal(plan.leg, "rings");
  assert.equal(plan.willDiscard, true);
  assert.deepEqual(plan.shipments, { sizer });
});

test("la guía del medidor entregado no cuenta como guía de anillos", () => {
  const sale = order({
    status: "sizer_transit",
    items: [kitRing],
    shipments: { sizer: { kind: "sizer", status: "delivered", trackingNumber: "999" } },
    shipping: { ...cali, trackingNumber: "999" },
  });
  assert.equal(planAddressChange(sale, bogota).discard, "none");
});

test("guía retenida en el medidor: no se descarta, y si era obligatorio no se edita", () => {
  const held = (leg: object) => order({ items: [kitRing], shipments: { sizer: { kind: "sizer", status: "pending", ...leg } } });
  const carrier = planAddressChange(held({ trackingNumber: "999" }), bogota);
  assert.equal(carrier.discard, "blocked");
  assert.equal(carrier.blocker, null);
  const label = planAddressChange(held({ trackingNumber: "M-1-MEDIDOR", guideProvider: "mora" }), bogota);
  assert.ok(label.blocker);
});

test("entregado, cancelado y venta que va con otra no se editan", () => {
  assert.ok(planAddressChange(order({ status: "delivered" }), bogota).blocker);
  assert.ok(planAddressChange(order({ status: "cancelled" }), bogota).blocker);
  const child = order({ meta: { addonOf: { orderId: "p", orderNumber: "MORA-1", withShipment: true } } });
  assert.ok(planAddressChange(child, bogota).blocker);
});

test("la marca cambia cuando cambia la guía", () => {
  assert.notEqual(addressStamp(order()), addressStamp(order({ shipments: { rings: heka } })));
});

test("el destino de un paquete aparte se cambia desde la venta original", () => {
  assert.match(
    addressChangeBlocker({ status: "paid", meta: { splitFrom: { orderId: "o1", orderNumber: "MORA-12" } } }) ?? "",
    /cámbialo desde la venta original MORA-12/,
  );
});
