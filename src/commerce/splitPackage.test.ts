import assert from "node:assert/strict";
import test from "node:test";
import type { MoraOrder, OrderItem } from "./types";
// @ts-expect-error node:test carga el .ts directo; tsc no admite esa extensión
import { isCourtesyOrder, courtesyKind } from "./courtesy.ts";
import {
  buildSplitChild,
  declaredGoodsCop,
  packageItems,
  packageRingUnits,
  planSplit,
  projectPackage,
  rejoinBlocker,
  splitBlocker,
  splitNotice,
  splitOrderNumbers,
  // @ts-expect-error node:test carga el .ts directo; tsc no admite esa extensión
} from "./splitPackage.ts";

const ring = (sku: string, qty: number, extra: Partial<OrderItem> = {}): OrderItem => ({
  key: sku,
  kind: "ring",
  modelId: "titan",
  finishId: "silver",
  size: 8,
  sizing: "self",
  qty,
  sku,
  name: "Mora Pro",
  finishTitle: "Plata",
  unitPrice: 100_000,
  ...extra,
});

const order = (items: OrderItem[], extra: Partial<MoraOrder> = {}): MoraOrder => ({
  id: "o1",
  orderNumber: "MORA-12",
  status: "paid",
  channel: "online",
  payment: { method: "bold", status: "approved", boldReference: "ref" },
  customer: { firstName: "Ana", lastName: "Paz", email: "a@b.co", phone: "3000000000" },
  shipping: { departamento: "Antioquia", ciudad: "Medellín", direccion: "Calle 1", envioCop: 0, fuente: "heka" },
  items,
  totals: { subtotal: 200_000, shipping: 0, discount: 0, total: 200_000 },
  timeline: [],
  createdAt: 1,
  updatedAt: 1,
  paidAt: 1,
  createdBy: "web",
  ...extra,
});

/** El original tras separar esa selección, y su hermano. */
function split(parent: MoraOrder, selection: { index: number; qty: number }[], number = "MORA-12-B") {
  const units = planSplit(parent, selection);
  const child = buildSplitChild(parent, units, { id: number, orderNumber: number, by: "u", now: 5 });
  const splitOut = [...(parent.meta?.splitOut ?? []), { childId: child.id, childNumber: number, units }];
  return { parent: { ...parent, meta: { ...parent.meta, splitOut } }, child };
}

test("una línea de dos unidades se reparte en dos paquetes", () => {
  const original = order([ring("a", 2)]);
  const { parent, child } = split(original, [{ index: 0, qty: 1 }]);
  assert.equal(packageItems(parent)[0].qty, 1);
  assert.equal(packageItems(child)[0].qty, 1);
  assert.equal(parent.items[0].qty, 2);
  assert.equal(declaredGoodsCop(parent), 100_000);
  assert.equal(declaredGoodsCop(child), 100_000);
  assert.equal(declaredGoodsCop(original), 200_000);
});

test("obsequio y accesorio van siempre en el primer paquete", () => {
  const original = order([
    ring("a", 1),
    ring("b", 1),
    ring("c", 1, { bonus: true, unitPrice: 0 }),
    ring("case", 1, { kind: "case", modelId: "case", size: 0 }),
  ]);
  assert.deepEqual(packageRingUnits(original).map((unit: { index: number }) => unit.index), [0, 1]);
  const { parent, child } = split(original, [{ index: 0, qty: 1 }]);
  assert.deepEqual(packageItems(parent).map((item: OrderItem) => item.sku), ["a", "c", "case"]);
  assert.deepEqual(child.items.map((item: OrderItem) => item.sku), ["b"]);
  assert.throws(() => planSplit(original, [{ index: 2, qty: 1 }]));
});

test("kit con talla en sizer_transit: el hermano sale pagado y con talla propia", () => {
  const original = order([ring("a", 2, { sizing: "kit", sizedAt: 3 })], {
    status: "sizer_transit",
    shipping: { ...order([]).shipping, trackingNumber: "MEDIDOR", carrier: "tcc" },
    shipments: { sizer: { kind: "sizer", status: "in_transit", trackingNumber: "MEDIDOR" } },
  });
  const { child } = split(original, [{ index: 0, qty: 1 }]);
  assert.equal(child.status, "paid");
  assert.equal(child.items[0].sizing, "self");
  assert.equal(child.items[0].sizedAt, undefined);
  assert.equal(child.shipping.trackingNumber, undefined);
  assert.equal(child.shipping.carrier, undefined);
  assert.equal(child.shipments, undefined);
});

test("sin talla o con guía no se reparte", () => {
  assert.equal(splitBlocker(order([ring("", 2, { sizing: "kit", size: 0 })])), "Falta la talla.");
  const guided = order([ring("a", 2)], { shipping: { ...order([]).shipping, dropiOrderId: "9" } });
  assert.throws(() => planSplit(guided, [{ index: 0, qty: 1 }]), /ya tienen guía/);
  // Todo en un paquete: no hay división ni bloqueo.
  assert.deepEqual(planSplit(guided, [{ index: 0, qty: 2 }]), []);
});

test("selección inválida", () => {
  const original = order([ring("a", 2)]);
  for (const bad of [
    [],
    [{ index: 0, qty: 0 }],
    [{ index: 0, qty: 1.5 }],
    [{ index: 0, qty: 3 }],
    [{ index: 1, qty: 1 }],
    [
      { index: 0, qty: 1 },
      { index: 0, qty: 1 },
    ],
  ]) {
    assert.throws(() => planSplit(original, bad));
  }
});

test("dos divisiones se acumulan", () => {
  const first = split(order([ring("a", 3)]), [{ index: 0, qty: 2 }]);
  const second = split(first.parent, [{ index: 0, qty: 1 }], "MORA-12-C");
  assert.equal(packageItems(second.parent)[0].qty, 1);
  assert.equal(second.child.items[0].qty, 1);
  assert.throws(() => planSplit(second.parent, [{ index: 0, qty: 2 }]));
});

test("el hermano no es venta ni copia datos del original", () => {
  const original = order([ring("a", 2)], {
    meta: { discountCode: "X", cartSessionId: "s" },
    attribution: { fbp: "1" },
    emails: { paidSentAt: 1 },
    giftToken: "t",
  });
  const { child, parent } = split(original, [{ index: 0, qty: 1 }]);
  assert.equal(isCourtesyOrder(child), true);
  assert.equal(courtesyKind(child), null);
  assert.equal(isCourtesyOrder(parent), false);
  assert.deepEqual(child.meta, { splitFrom: { orderId: "o1", orderNumber: "MORA-12" } });
  assert.deepEqual(child.payment, { method: "bold", status: "approved" });
  assert.equal(child.totals.total, 0);
  assert.equal(child.attribution ?? child.emails ?? child.giftToken, undefined);
  assert.equal(splitBlocker(child), "Este ya es un paquete aparte: va completo.");
  assert.equal(splitOrderNumbers("MORA-12")[0], "MORA-12-B");
});

test("si las piezas ya no coinciden, falla a la vista", () => {
  const { parent } = split(order([ring("a", 2)]), [{ index: 0, qty: 1 }]);
  assert.throws(() => packageItems({ ...parent, items: [ring("z", 2)] }), /ya no coincide/);
});

test("proyectar no modifica el pedido", () => {
  const original = order([ring("a", 2)]);
  assert.equal(packageItems(projectPackage(original, [{ index: 0, qty: 1 }]))[0].qty, 1);
  assert.equal(original.meta, undefined);
});

test("volver a juntar solo si nadie tiene guía ni salió", () => {
  const { parent, child } = split(order([ring("a", 2)]), [{ index: 0, qty: 1 }]);
  assert.equal(rejoinBlocker(parent, child, 10), null);
  assert.ok(rejoinBlocker(parent, { ...child, status: "in_transit" }, 10));
  assert.ok(rejoinBlocker(parent, { ...child, guideLock: { until: 20, by: "u" } }, 10));
  assert.ok(rejoinBlocker(parent, { ...child, shipping: { ...child.shipping, dropiOrderId: "1" } }, 10));
  assert.ok(rejoinBlocker({ ...parent, shipping: { ...parent.shipping, trackingNumber: "G" } }, child, 10));
  const locked = { ...parent, guideLock: { until: 20, by: "u" } };
  assert.ok(rejoinBlocker(locked, child, 10));
  assert.equal(rejoinBlocker(locked, child, 10, true), null);
});

test("volver a juntar se bloquea con guías extra sin descartar", () => {
  const { parent, child } = split(order([ring("a", 2)]), [{ index: 0, qty: 1 }]);
  const extra = (state: string) => ({ ...child, extraGuides: [{ id: "extra-1", state }] as MoraOrder["extraGuides"] });
  for (const state of ["creating", "unverified", "failed", "pending", "ready"]) {
    assert.match(rejoinBlocker(parent, extra(state), 10) ?? "", /guías extra/);
  }
  assert.equal(rejoinBlocker(parent, extra("discarded"), 10), null);
});

test("el hermano de un regalo sigue siendo regalo y no es venta", () => {
  const original = order([ring("a", 2)], {
    meta: { gift: true, offerCode: "Regalo" },
    payment: { method: "efectivo", status: "approved", reference: "Regalo" },
  });
  const { child } = split(original, [{ index: 0, qty: 1 }]);
  assert.equal(courtesyKind(child), "gift");
  assert.equal(isCourtesyOrder(child), true);
  assert.deepEqual(child.meta, { splitFrom: { orderId: "o1", orderNumber: "MORA-12" }, gift: true });
  assert.equal(child.payment.reference, "Regalo");
});

test("aviso de los correos según dónde va el otro paquete", () => {
  const { parent, child } = split(order([ring("a", 2)]), [{ index: 0, qty: 1 }]);
  const to = (status: MoraOrder["status"]) => splitNotice(parent, [{ orderNumber: child.orderNumber, status }]);
  assert.equal(to("paid"), "El resto de tu pedido viaja en otro paquete (MORA-12-B). Te avisamos cuando salga.");
  assert.equal(to("in_transit"), "El resto de tu pedido viaja en otro paquete (MORA-12-B).");
  assert.equal(to("delivered"), "");
  assert.equal(to("cancelled"), "");
  assert.equal(splitNotice(child), "Este paquete es parte de tu pedido MORA-12.");
  assert.equal(splitNotice(order([ring("a", 2)])), "");
});
