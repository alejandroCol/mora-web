import assert from "node:assert/strict";
import test from "node:test";
import type { MoraOrder } from "./types";
// @ts-expect-error node:test carga el .ts directo; tsc no admite esa extensión
import { isLocalDelivery, localCityName } from "./localDelivery.ts";

const order = (ciudad: string, departamento = "") => ({ shipping: { ciudad, departamento } as MoraOrder["shipping"] });

test("Jamundí en el Valle del Cauca es local", () => {
  assert.equal(isLocalDelivery(order("JAMUNDÍ", "VALLE DEL CAUCA")), true);
  assert.equal(localCityName(order("JAMUNDÍ", "VALLE DEL CAUCA")), "Jamundí");
});

test("Jamundi sin departamento es local", () => {
  assert.equal(isLocalDelivery(order("Jamundi")), true);
  assert.equal(localCityName(order("Jamundi")), "Jamundí");
});

test("«Jamundí, Valle» escrito en la ciudad es local", () => {
  assert.equal(isLocalDelivery(order("Jamundí, Valle")), true);
  assert.equal(localCityName(order("Jamundí, Valle")), "Jamundí");
});

test("Cali sigue siendo local", () => {
  assert.equal(isLocalDelivery(order("Cali", "Valle del Cauca")), true);
  assert.equal(localCityName(order("Cali", "Valle del Cauca")), "Cali");
});

test("Santiago de Cali es local", () => {
  assert.equal(isLocalDelivery(order("SANTIAGO DE CALI", "VALLE DEL CAUCA")), true);
  assert.equal(localCityName(order("SANTIAGO DE CALI")), "Cali");
});

test("Jamundí con otro departamento no es local", () => {
  assert.equal(isLocalDelivery(order("Jamundí", "Antioquia")), false);
});

test("Palmira y Yumbo no son locales", () => {
  assert.equal(isLocalDelivery(order("Palmira", "Valle del Cauca")), false);
  assert.equal(isLocalDelivery(order("Yumbo", "Valle del Cauca")), false);
});
