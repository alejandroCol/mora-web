import assert from "node:assert/strict";
import test from "node:test";
import type { ExtraGuide, ExtraGuideState } from "./types";
import {
  canRetryExtraGuide,
  canShowToCustomer,
  customerExtraGuide,
  extraGuideBlocker,
  extraGuideDestination,
  extraGuideKind,
  extraGuideRef,
  guidesToVoid,
  packageShipped,
  voidableExtraGuides,
  // @ts-expect-error node:test carga el .ts directo; tsc no admite esa extensión
} from "./extraGuide.ts";

const guide = (state: ExtraGuideState, extra: Partial<ExtraGuide> = {}): ExtraGuide => ({
  id: "extra-1",
  n: 1,
  ref: "MORA-12-EXTRA-1",
  createdAt: 1,
  by: "u",
  state,
  destination: { nombre: "Ana", telefono: "3001234567", departamento: "Antioquia", ciudad: "Envigado", direccion: "Calle 2" },
  items: [],
  provider: "dropi",
  carrier: "envia",
  carrierLabel: "Envía",
  ...extra,
});

const ok = { pieces: 1, rides: false };

test("solo ventas pagadas en adelante y con anillos", () => {
  for (const status of ["paid", "sizer_transit", "in_transit", "delivered"] as const) {
    assert.equal(extraGuideBlocker({ status }, ok), null);
  }
  for (const status of ["awaiting_payment", "cancelled"] as const) assert.ok(extraGuideBlocker({ status }, ok));
  assert.ok(extraGuideBlocker({ status: "paid" }, { ...ok, rides: true }));
  assert.ok(extraGuideBlocker({ status: "paid" }, { ...ok, pieces: 0 }));
});

test("sin talla se reenvía el medidor; con talla, los anillos", () => {
  assert.equal(extraGuideKind(true), "sizer");
  assert.equal(extraGuideKind(false), "rings");
});

test("una guía a medias bloquea otra; rechazada, lista o descartada no", () => {
  const blocked = (state: ExtraGuideState) => extraGuideBlocker({ status: "paid", extraGuides: [guide(state)] }, ok);
  for (const state of ["creating", "unverified", "pending"] as const) assert.ok(blocked(state));
  for (const state of ["failed", "ready", "discarded"] as const) assert.equal(blocked(state), null);
});

test("reintentar: Heka solo si ya creó la guía; Dropi también sin confirmar", () => {
  assert.equal(canRetryExtraGuide(guide("unverified")), true);
  assert.equal(canRetryExtraGuide(guide("unverified", { provider: "heka" })), false);
  assert.equal(canRetryExtraGuide(guide("pending", { provider: "heka", providerOrderId: "H" })), true);
  assert.equal(canRetryExtraGuide(guide("failed")), false);
  assert.equal(canRetryExtraGuide(guide("ready")), false);
});

test("la clienta solo ve una guía con número, sin descartar y en un pedido vivo", () => {
  const ready = guide("ready", { number: "G1" });
  const base = { status: "paid" as const, extraGuides: [ready], customerGuideId: ready.id };
  assert.equal(customerExtraGuide(base), ready);
  assert.equal(customerExtraGuide({ ...base, status: "cancelled" }), null);
  assert.equal(customerExtraGuide({ ...base, customerGuideId: undefined }), null);
  assert.equal(customerExtraGuide({ ...base, extraGuides: [guide("discarded", { number: "G1" })] }), null);
  assert.equal(canShowToCustomer(guide("pending")), false);
});

test("lo que hay que anular: número, orden o referencia", () => {
  assert.equal(extraGuideRef(guide("ready", { number: "G1" })), "G1 (Dropi)");
  assert.equal(extraGuideRef(guide("pending", { providerOrderId: "9" })), "orden 9 (Dropi)");
  assert.match(extraGuideRef(guide("unverified")), /MORA-12-EXTRA-1/);
  const all = [guide("failed"), guide("discarded"), guide("pending")];
  assert.equal(voidableExtraGuides({ extraGuides: all }).length, 1);
});

test("el destino se valida y el teléfono pierde el 57", () => {
  const raw = { nombre: " Ana  Paz ", telefono: "+57 300 123 4567", departamento: "Antioquia", ciudad: "Envigado", direccion: "Calle 2" };
  assert.deepEqual(extraGuideDestination(raw), { ...raw, nombre: "Ana Paz", telefono: "3001234567" });
  for (const bad of [{ nombre: "" }, { telefono: "12" }, { ciudad: "" }, { direccion: "" }, { direccion: "x".repeat(201) }]) {
    assert.throws(() => extraGuideDestination({ ...raw, ...bad }));
  }
});

test("paquete aparte pagado con guía extra lista: se cancela y la guía queda por anular", () => {
  const child = {
    status: "paid" as const,
    shipping: {} as Parameters<typeof guidesToVoid>[0]["shipping"],
    extraGuides: [guide("ready", { number: "123" })],
  };
  assert.equal(packageShipped(child), false);
  assert.deepEqual(guidesToVoid(child), ["123 (Dropi)"]);
});
