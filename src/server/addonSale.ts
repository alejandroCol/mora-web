import {
  ADDON_MAX_LINES,
  ADDON_MAX_QTY,
  addonAutoNote,
  addonLinesError,
  addonOrderId,
  addonPriceError,
  addonRequestLines,
  canShipWithParent,
  hasAnyGuide,
  mergeAddonLines,
  needsPaymentReference,
  validAddonRequestId,
  type AddonSaleRequest,
} from "@/commerce/addonSale";
import { subtotalOf } from "@/commerce/cartMath";
import { isCourtesyOrder } from "@/commerce/courtesy";
import { looksLikeEmail, MANUAL_PAY_METHODS, type ManualPayMethod } from "@/commerce/manualSale";
import { orderEditBlocker } from "@/commerce/orderEdit";
import { cartLinesError, normalizeCartLine } from "@/commerce/sku";
import type { CartLine, MoraOrder } from "@/commerce/types";
import { matiasIsConfigured } from "@/invoices";
import { matiasIdentityDocumentId } from "@/invoices/identity";
import { createManualOrder, emitMissingInvoice, getOrder } from "./orders";
import { ensurePricing } from "./pricing";

function fail(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}

/** Solo anillo (con talla) o case, con cantidad acotada. Nada más del navegador llega al pedido. */
function cleanLine(raw: CartLine | undefined): CartLine {
  if (!raw || typeof raw !== "object") fail("Elige la pieza.");
  const qty = Math.round(Number(raw.qty) || 0);
  if (qty < 1 || qty > ADDON_MAX_QTY) fail(`La cantidad de cada pieza va de 1 a ${ADDON_MAX_QTY}.`);
  const line = normalizeCartLine({
    key: "",
    kind: raw.kind,
    modelId: raw.modelId,
    finishId: String(raw.finishId ?? ""),
    size: Math.round(Number(raw.size) || 0),
    sizing: raw.sizing === "kit" ? "kit" : "self",
    qty,
  });
  if (line.kind === "combo") fail("Solo se puede añadir un anillo o un case.");
  const invalid = cartLinesError([line]);
  if (invalid) fail(invalid);
  // Sin medidor: lo añadido va con la talla ya elegida.
  if (line.kind !== "case" && (line.sizing === "kit" || !(line.size > 0))) fail("Elige la talla del anillo.");
  return line;
}

/** Cada línea limpia y las repetidas sumadas: los topes se miran sobre el resultado. */
function cleanLines(body: AddonSaleRequest): CartLine[] {
  const raw = addonRequestLines(body);
  if (raw.length > ADDON_MAX_LINES * ADDON_MAX_QTY) fail("Demasiadas piezas en una sola venta.");
  const lines = mergeAddonLines(raw.map(cleanLine));
  const invalid = addonLinesError(lines);
  if (invalid) fail(invalid);
  return lines;
}

function assertParent(parent: MoraOrder, withShipment: boolean, packageNotShipped: boolean) {
  const blocker = orderEditBlocker(parent);
  if (blocker) fail(blocker, 409);
  if (parent.meta?.splitFrom) {
    fail(`Es un paquete aparte: añade el artículo en ${parent.meta.splitFrom.orderNumber}.`, 409);
  }
  if (isCourtesyOrder(parent)) fail("No se añaden artículos cobrados a un regalo o una garantía.", 409);
  if (withShipment && !canShipWithParent(parent)) {
    fail("Ese envío ya salió. Elige «Envío aparte».", 409);
  }
  if (withShipment && hasAnyGuide(parent) && !packageNotShipped) {
    fail("Esa venta ya tiene guía. Vuelve a abrirla y confirma que el paquete no ha salido.", 409);
  }
}

export async function createAddonSale(input: {
  orderId: string;
  staff: { uid: string };
  body: AddonSaleRequest;
}): Promise<{ order: MoraOrder; repeated: boolean }> {
  const body = input.body;
  if (!validAddonRequestId(body.requestId)) fail("Solicitud inválida. Cierra y vuelve a intentarlo.");
  const id = addonOrderId(input.orderId, body.requestId);
  // Un reintento devuelve lo creado, aunque la original o el stock ya hayan cambiado.
  const existing = await getOrder(id);
  if (existing) return { order: await emitMissingInvoice(existing), repeated: true };

  await ensurePricing();
  const parent = await getOrder(input.orderId);
  if (!parent) fail("Pedido no encontrado.", 404);
  if (body.delivery !== "with_parent" && body.delivery !== "separate") fail("Elige cómo se entrega.");
  const withShipment = body.delivery === "with_parent";
  const packageNotShipped = body.packageNotShipped === true;
  assertParent(parent, withShipment, packageNotShipped);

  const method = body.method as ManualPayMethod;
  if (!MANUAL_PAY_METHODS.includes(method)) fail("Elige el medio de pago.");
  const reference = String(body.reference ?? "").trim().slice(0, 120);
  if (needsPaymentReference(method) && !reference) fail("Escribe la referencia del pago.");

  const lines = cleanLines(body);
  const catalogCop = subtotalOf(lines);
  const chargedCop = Number(body.chargedCop);
  const priceError = addonPriceError(chargedCop, catalogCop);
  if (priceError) fail(priceError);

  if (!matiasIsConfigured()) fail("La facturación electrónica no está configurada.");
  const documentNumber = String(body.documentNumber ?? "").replace(/\D/g, "").slice(0, 20);
  const documentType = String(body.documentType ?? "").trim() || "CC";
  const email = String(body.email ?? "").trim().toLowerCase().slice(0, 120);
  if (!documentNumber || !email) fail("La factura pide documento y correo del cliente.");
  if (!looksLikeEmail(email)) fail("Revisa el correo del cliente.");
  if (!matiasIdentityDocumentId(documentType)) fail("Ese tipo de documento no se puede facturar.");

  const { departamento, ciudad, direccion, referencia } = parent.shipping;
  const order = await createManualOrder({
    items: lines,
    customer: {
      firstName: parent.customer.firstName,
      lastName: parent.customer.lastName,
      phone: parent.customer.phone,
      email,
      documentType,
      documentNumber,
    },
    shipping: {
      departamento,
      ciudad,
      direccion,
      ...(referencia ? { referencia } : {}),
      envioCop: 0,
      fuente: "estatico",
    },
    payment: { method, paid: true, reference },
    invoice: true,
    discountCop: catalogCop - chargedCop,
    notes: addonAutoNote(parent.orderNumber),
    createdBy: input.staff.uid,
    ...(parent.channel !== "online" ? { channel: parent.channel } : {}),
    addon: {
      id,
      parentId: parent.id,
      withShipment,
      assertParent: (fresh) => assertParent(fresh, withShipment, packageNotShipped),
      confirmDuplicate: body.confirmDuplicate === true,
    },
  });
  return { order, repeated: false };
}
