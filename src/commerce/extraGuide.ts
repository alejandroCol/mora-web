import type { ExtraGuide, ExtraGuideDestination, MoraOrder, ShipmentKind } from "./types";

/**
 * Guía extra: reenviar los anillos (o el medidor, si falta la talla) a otra dirección, sin tocar
 * el pedido (estado, destino, inventario, ventas ni correos). Puro y sin importaciones de ejecución: lo prueba
 * `node:test` y lo usan servidor, panel y vista pública.
 */

type Fields = Pick<MoraOrder, "extraGuides">;

/** No descartada: todavía puede haber algo vivo en la transportadora. */
export function liveExtraGuides(order: Fields): ExtraGuide[] {
  return (order.extraGuides ?? []).filter((guide) => guide.state !== "discarded");
}

/** Las que pudieron quedar creadas (y cobradas): las rechazadas no hay que anularlas. */
export function voidableExtraGuides(order: Fields): ExtraGuide[] {
  return liveExtraGuides(order).filter((guide) => guide.state !== "failed");
}

/** Lo que hay que anular a mano: número, id de la orden o, si no se sabe, la referencia. */
export function extraGuideRef(guide: ExtraGuide) {
  const provider = guide.provider === "dropi" ? "Dropi" : "Heka";
  const id = guide.number || (guide.providerOrderId ? `orden ${guide.providerOrderId}` : "");
  return id ? `${id} (${provider})` : `referencia ${guide.ref} sin confirmar (${provider})`;
}

/** Paquete aparte que ya salió de Mora: no se cancela con la venta original. */
export function packageShipped(order: Pick<MoraOrder, "status">) {
  return order.status === "in_transit" || order.status === "delivered";
}

/** Guías (u órdenes) de un pedido que habría que anular a mano, incluidas las extra. */
export function guidesToVoid(order: Pick<MoraOrder, "shipping" | "shipments" | "extraGuides">) {
  const numbers = [order.shipping, order.shipments?.rings].map(
    (leg) => leg?.trackingNumber?.trim() || leg?.dropiOrderId?.trim() || leg?.hekaGuideId?.trim() || "",
  );
  return [...new Set([...numbers.filter(Boolean), ...voidableExtraGuides(order).map(extraGuideRef)])];
}

const UNFINISHED: ExtraGuide["state"][] = ["creating", "unverified", "pending"];

/** Qué se reenvía: sin alguna talla todavía no hay anillos que mandar, va el medidor. */
export function extraGuideKind(needsSize: boolean): ShipmentKind {
  return needsSize ? "sizer" : "rings";
}

/**
 * Por qué no se puede crear una guía extra, o null. `pieces`: anillos que van en la caja
 * (`packageItems`). `rides`: va con el envío de otra venta.
 */
export function extraGuideBlocker(
  order: Pick<MoraOrder, "status" | "extraGuides">,
  input: { pieces: number; rides: boolean },
): string | null {
  if (order.status === "cancelled") return "Ese pedido está cancelado.";
  if (order.status === "awaiting_payment") return "Solo se guía un pedido pagado.";
  if (input.rides) return "Va con el envío de otra venta: hazlo desde esa.";
  if (!input.pieces) return "No hay anillos en este pedido para enviar.";
  if (liveExtraGuides(order).some((guide) => UNFINISHED.includes(guide.state))) {
    return "Hay una guía extra sin terminar: reinténtala o descártala antes de crear otra.";
  }
  return null;
}

/** Se puede reintentar sin riesgo de cobrar dos veces. */
export function canRetryExtraGuide(guide: ExtraGuide) {
  if (guide.state === "pending") return Boolean(guide.providerOrderId);
  // Dropi no acepta dos órdenes con la misma referencia; Heka no tiene esa protección.
  return guide.provider === "dropi" && (guide.state === "unverified" || guide.state === "creating");
}

/** Tiene número y sirve para rastrear: la única que se le puede mostrar a la clienta. */
export function canShowToCustomer(guide: ExtraGuide) {
  return (guide.state === "ready" || guide.state === "pending") && Boolean(guide.number?.trim());
}

/** La guía extra que ve la clienta, o null. En un pedido cancelado, ninguna. */
export function customerExtraGuide(
  order: Pick<MoraOrder, "status" | "extraGuides" | "customerGuideId">,
): ExtraGuide | null {
  if (order.status === "cancelled" || !order.customerGuideId) return null;
  const guide = order.extraGuides?.find((row) => row.id === order.customerGuideId);
  return guide && canShowToCustomer(guide) ? guide : null;
}

function clean(raw: unknown) {
  return typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
}

function fail(message: string): never {
  throw Object.assign(new Error(message), { status: 400 });
}

/** 10 dígitos, sin el 57 del país. */
export function guidePhone(raw: string) {
  const digits = raw.replace(/\D/g, "");
  return digits.startsWith("57") && digits.length === 12 ? digits.slice(2) : digits;
}

/** Valida el destino que escribió el equipo (la ciudad se comprueba aparte contra DIVIPOLA). */
export function extraGuideDestination(raw: unknown): ExtraGuideDestination {
  const input = (raw ?? {}) as Partial<Record<keyof ExtraGuideDestination, unknown>>;
  const nombre = clean(input.nombre);
  const telefono = guidePhone(clean(input.telefono));
  const departamento = clean(input.departamento);
  const ciudad = clean(input.ciudad);
  const direccion = clean(input.direccion);
  const referencia = clean(input.referencia);
  if (!nombre) fail("Escribe el nombre de quien recibe.");
  if (nombre.length > 80) fail("El nombre es demasiado largo (máximo 80 caracteres).");
  if (!/^\d{7,10}$/.test(telefono)) fail("El teléfono debe tener entre 7 y 10 dígitos.");
  if (!departamento || !ciudad) fail("Elige el departamento y la ciudad.");
  if (!direccion) fail("Escribe la dirección de entrega.");
  if (departamento.length > 80 || ciudad.length > 80) fail("Elige el departamento y la ciudad.");
  if (direccion.length > 200) fail("La dirección es demasiado larga (máximo 200 caracteres).");
  if (referencia.length > 200) fail("La referencia es demasiado larga (máximo 200 caracteres).");
  return { nombre, telefono, departamento, ciudad, direccion, ...(referencia ? { referencia } : {}) };
}
