import assert from "node:assert/strict";
// @ts-expect-error `registerHooks` existe en Node 22+; los tipos instalados son de Node 20
import { registerHooks } from "node:module";
import test from "node:test";
import type { MoraOrder } from "./types";

// El módulo usa las reglas reales de guías, que importan sin extensión y con «@/».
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
const { flagUncertain, hekaFallbackBlock } = await import("./guideFallback.ts");
// @ts-expect-error igual que arriba
const { UNATTACHED_GUIDE_MARK } = await import("./addressChange.ts");

const order = (extra: Record<string, unknown> = {}) =>
  ({ status: "paid", items: [], shipping: {}, timeline: [], ...extra }) as unknown as MoraOrder;

test("sin guía ni orden en el tramo se puede usar Heka", () => {
  assert.equal(hekaFallbackBlock(order(), "rings"), null);
  assert.equal(hekaFallbackBlock(order(), "sizer"), null);
});

test("con orden de Dropi, guía vigente o sin tramo no hay respaldo", () => {
  const leg = { shipments: { rings: { dropiOrderId: "123" } } };
  assert.equal(hekaFallbackBlock(order(leg), "rings"), "guide");
  assert.equal(hekaFallbackBlock(order({ shipping: { trackingNumber: "9" } }), "rings"), "guide");
  assert.equal(hekaFallbackBlock(order(), null), "guide");
});

test("una guía sin confirmar bloquea solo su tramo", () => {
  const marked = order({ meta: { guideUncertain: { sizer: { provider: "heka", at: 1 } } } });
  assert.equal(hekaFallbackBlock(marked, "sizer"), "uncertain");
  assert.equal(hekaFallbackBlock(marked, "rings"), null);
});

test("una guía creada que no quedó adjunta bloquea el respaldo", () => {
  const loose = order({ timeline: [{ note: `La guía 123 de Heka ${UNATTACHED_GUIDE_MARK}` }] });
  assert.equal(hekaFallbackBlock(loose, "sizer"), "uncertain");
});

test("solo un rechazo de la transportadora queda sin marca", () => {
  assert.throws(
    () => flagUncertain(new Error("se cayó"), "heka", "sizer"),
    (error: { uncertain?: unknown }) => Boolean(error.uncertain),
  );
  assert.throws(
    () => flagUncertain(Object.assign(new Error("no"), { rejected: true }), "dropi", "rings"),
    (error: { uncertain?: unknown }) => !error.uncertain,
  );
});
