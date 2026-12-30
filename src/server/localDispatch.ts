import { ridesWithParent } from "@/commerce/addonSale";
import { courtesyLabel } from "@/commerce/courtesy";
import { PAYMENT_METHOD_LABEL } from "@/commerce/labels";
import {
  LOCAL_CARRIER,
  LOCAL_CARRIER_LABEL,
  guideKindFor,
  isLocalDelivery,
  isLocalLeg,
  localCityName,
  ringsGuideId,
  trackedKind,
} from "@/commerce/shipments";
import { commerceLineLabel, orderNeedsSize } from "@/commerce/sizing";
import { packageItems, projectPackage } from "@/commerce/splitPackage";
import type { CommerceSettings, MoraOrder, OrderItem, ShipmentKind } from "@/commerce/types";
import { LABEL_LOGO_DATA_URI } from "./labelLogo";
import { attachShippingGuide, getOrder, notifyGuideReadySoon, packageExtras } from "./orders";
import { loadCommerceSettings } from "./quoteShipping";

/** Cali y Jamundí salen con domiciliario y rótulo de Mora: no hay transportadora que cotizar ni cobrar. */
export function orderGuideGoesLocal(order: MoraOrder) {
  return isLocalDelivery(order) && Boolean(guideKindFor(order));
}

export function orderTrackedLocally(order: MoraOrder) {
  return isLocalLeg(order.shipments?.[trackedKind(order)]);
}

function localTarget(order: MoraOrder): ShipmentKind {
  if (order.status !== "paid" && order.status !== "sizer_transit") {
    throw new Error("Solo se crea el rótulo de un pedido pagado.");
  }
  if (ridesWithParent(order)) {
    throw new Error(`Va con el envío de ${order.meta?.addonOf?.orderNumber}: no lleva rótulo propio.`);
  }
  const kind = guideKindFor(order);
  if (!kind) {
    if (orderNeedsSize(order.items)) throw new Error("Falta la talla. El cliente aún no la confirmó.");
    throw new Error("Esta venta ya tiene el rótulo de este envío.");
  }
  if (!order.shipping.direccion.trim()) throw new Error("El pedido no tiene dirección de entrega.");
  return kind;
}

/** Lo que ve el vendedor antes de crear el rótulo: sin transportadoras ni precio. */
export async function quoteOrderLocal(orderId: string, opts: { units?: unknown } = {}) {
  const order = await getOrder(orderId);
  if (!order) throw new Error("Pedido no encontrado.");
  // Solo valida la selección: aquí no hay nada que cotizar.
  if (opts.units !== undefined) projectPackage(order, opts.units);
  return {
    kind: localTarget(order),
    options: [],
    suggested: LOCAL_CARRIER,
    origin: "",
    sandbox: false,
    provider: "mora" as const,
  };
}

export async function dispatchOrderLocal(orderId: string, by: string, opts: { onProviderCall?: () => void } = {}) {
  const order = await getOrder(orderId);
  if (!order) throw new Error("Pedido no encontrado.");
  const kind = localTarget(order);
  const suffix = localCityName(order) === "Jamundí" ? "JAMUNDI" : "CALI";
  // Un rótulo de reemplazo va numerado para no confundirlo con el descartado.
  const voided = (kind === "sizer" ? order.meta?.sizerGuidesVoided : order.meta?.ringsGuidesVoided) ?? 0;
  const replaces = Boolean(order.discardedGuides?.some((guide) => guide.leg === kind));
  const number = `${order.orderNumber}-${kind === "sizer" ? "MEDIDOR" : suffix}${voided ? `-${voided + 1}` : ""}`;
  opts.onProviderCall?.();
  await attachShippingGuide({
    orderId,
    by,
    kind,
    shipping: {
      trackingNumber: number,
      hekaGuideId: number,
      hekaStatus: "local",
      hekaStatusLabel: "Rótulo listo · sale con domiciliario",
      guideProvider: "mora",
      carrier: LOCAL_CARRIER,
      carrierLabel: LOCAL_CARRIER_LABEL,
    },
    note: `Rótulo ${kind === "sizer" ? "del medidor" : "de los anillos"} ${number} · ${LOCAL_CARRIER_LABEL}`,
  });
  // El primer rótulo no avisa; el que reemplaza una guía sí, con el destino nuevo.
  if (replaces) await notifyGuideReadySoon(orderId, kind);
  return (await getOrder(orderId)) ?? order;
}

/** Tramo del rótulo pedido si es local; sin tramo, el mismo que abre la guía (anillos primero). */
export function localLegOf(order: MoraOrder, leg: string | null): ShipmentKind | null {
  const kind: ShipmentKind = leg === "sizer" || leg === "rings" ? leg : ringsGuideId(order) ? "rings" : "sizer";
  return isLocalLeg(order.shipments?.[kind]) ? kind : null;
}

function escapeHtml(raw: string) {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function phoneLabel(raw: string) {
  const digits = raw.replace(/\D/g, "").replace(/^57(?=\d{10}$)/, "");
  return digits.length === 10 ? `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}` : raw.trim();
}

/** Rótulo de 10 × 15 cm para pegar en la caja. Blanco y negro: sale bien en impresora térmica. */
export function renderLocalLabel(
  order: MoraOrder,
  kind: ShipmentKind,
  settings: CommerceSettings,
  extras: OrderItem[] = [],
) {
  const e = escapeHtml;
  const number = order.shipments?.[kind]?.trackingNumber?.trim() || order.orderNumber;
  const name = `${order.customer.firstName} ${order.customer.lastName}`.trim() || "Cliente";
  const doc = order.customer.documentNumber?.trim()
    ? `${order.customer.documentType?.trim() || "CC"} ${order.customer.documentNumber.trim()}`
    : "";
  const contents =
    kind === "sizer"
      ? "Medidor de tallas"
      : [...packageItems(order), ...extras]
          .map((item) => `${item.qty > 1 ? `${item.qty} × ` : ""}${commerceLineLabel(item)}`)
          .join(" · ");
  const origin = settings.origin;
  const from = [origin.name || "Mora Ring", origin.direccion, origin.ciudad].filter(Boolean).join(" · ");
  const paid = courtesyLabel(order) ?? `Pagado · ${PAYMENT_METHOD_LABEL[order.payment.method]}`;
  const today = new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short", year: "numeric" }).format(Date.now());

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rótulo ${e(number)}</title>
<style>
  @page { size: 100mm 150mm; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: #ececec; color: #111; }
  body { font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Arial, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .bar { display: flex; justify-content: center; gap: 8px; padding: 14px; }
  .bar button { font: inherit; font-size: 14px; border: 0; border-radius: 999px; padding: 10px 20px; background: #111; color: #fff; cursor: pointer; }
  .label { width: 100mm; height: 150mm; margin: 0 auto 24px; background: #fff; padding: 6mm; display: flex; flex-direction: column; gap: 3.2mm; box-shadow: 0 8px 30px rgba(0,0,0,.12); overflow: hidden; }
  .head { display: flex; align-items: flex-end; justify-content: space-between; border-bottom: 0.6mm solid #111; padding-bottom: 3mm; }
  .brand { display: block; height: 12mm; width: auto; }
  .chip { border: 0.4mm solid #111; border-radius: 999px; padding: 1.2mm 3mm; font-size: 2.8mm; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; white-space: nowrap; }
  .order { text-align: center; padding: 1mm 0; }
  .order .k { font-size: 2.6mm; letter-spacing: 0.2em; text-transform: uppercase; color: #555; }
  .order .n { margin-top: 1mm; font-size: 7mm; font-weight: 700; letter-spacing: 0.04em; white-space: nowrap; }
  .box { border: 0.35mm solid #111; border-radius: 3mm; padding: 3mm 3.5mm; }
  .k { font-size: 2.5mm; letter-spacing: 0.16em; text-transform: uppercase; color: #555; }
  .to .name { margin-top: 1.2mm; font-size: 5.4mm; font-weight: 700; line-height: 1.15; }
  .to .line { margin-top: 1.2mm; font-size: 3.6mm; line-height: 1.3; }
  .to .addr { margin-top: 2mm; font-size: 4.2mm; font-weight: 600; line-height: 1.25; }
  .to .ref { margin-top: 1mm; font-size: 3.3mm; color: #333; }
  .row { display: flex; gap: 3mm; }
  .row .box { flex: 1; }
  .v { margin-top: 1mm; font-size: 3.3mm; line-height: 1.3; }
  .sign { margin-top: auto; display: flex; gap: 4mm; font-size: 2.8mm; color: #555; }
  .sign span { flex: 1; border-top: 0.3mm solid #111; padding-top: 1.2mm; }
  .foot { font-size: 2.4mm; color: #777; text-align: center; }
  @media print {
    html, body { background: #fff; }
    .bar { display: none; }
    .label { margin: 0; box-shadow: none; }
  }
</style>
</head>
<body>
  <div class="bar"><button type="button" onclick="window.print()">Imprimir rótulo</button></div>
  <main class="label">
    <div class="head">
      <img class="brand" src="${LABEL_LOGO_DATA_URI}" alt="Mora Ring">
      <div class="chip">Entrega local · ${localCityName(order)}</div>
    </div>

    <div class="order">
      <div class="k">${kind === "sizer" ? "Medidor · pedido" : "Pedido"}</div>
      <div class="n">${e(number)}</div>
    </div>

    <section class="box to">
      <div class="k">Para</div>
      <div class="name">${e(name)}</div>
      <div class="line">${e(phoneLabel(order.customer.phone) || "Sin teléfono")}${doc ? ` · ${e(doc)}` : ""}</div>
      <div class="addr">${e(order.shipping.direccion.trim())}</div>
      ${order.shipping.referencia?.trim() ? `<div class="ref">${e(order.shipping.referencia.trim())}</div>` : ""}
      <div class="line">${e(order.shipping.ciudad)}${order.shipping.departamento ? `, ${e(order.shipping.departamento)}` : ""}</div>
    </section>

    <div class="row">
      <section class="box">
        <div class="k">Contenido</div>
        <div class="v">${e(contents || "Anillo Mora")}</div>
      </section>
      <section class="box">
        <div class="k">Pago</div>
        <div class="v">${e(paid)}</div>
      </section>
    </div>

    <section class="box">
      <div class="k">De</div>
      <div class="v">${e(from)}${origin.phone ? ` · ${e(phoneLabel(origin.phone))}` : ""}</div>
    </section>

    <div class="sign"><span>Recibe (nombre y firma)</span><span>Fecha y hora</span></div>
    <div class="foot">${e(LOCAL_CARRIER_LABEL)} · ${e(today)} · Frágil, manipular con cuidado</div>
  </main>
</body>
</html>`;
}

export async function localLabelHtml(order: MoraOrder, kind: ShipmentKind) {
  const [settings, extras] = await Promise.all([loadCommerceSettings(), packageExtras(order)]);
  return renderLocalLabel(order, kind, settings, extras.map((row) => row.item));
}
