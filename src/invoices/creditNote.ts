import type { Firestore } from "firebase-admin/firestore";
import { COLLECTIONS, DOCS } from "@/commerce/paths";
import type { MoraOrder } from "@/commerce/types";
import { matiasCreditConfig, type MatiasCreditConfig } from "./config";
import { bogotaNowParts, invoiceAccepted, saleDocumentBody } from "./emit";
import { matiasSendCreditNote } from "./matias";
import type { InvoiceSnapshot } from "./types";

const PENDING_TTL_MS = 2 * 60 * 1000;

/** Concepto de corrección DIAN para nota crédito: 2 = anulación de factura electrónica. */
const ANNUL_INVOICE = "2";

/** La DIAN aceptó la factura: ya no se puede borrar, solo anular con nota crédito. */
export function invoiceNeedsCreditNote(order: Pick<MoraOrder, "invoice">) {
  const invoice = order.invoice;
  return invoice?.status === "success" && Boolean(invoice.cufe && invoice.documentNumber);
}

/** La factura se está emitiendo ahora mismo: no se sabe aún si la DIAN la aceptó. */
export function invoiceInFlight(order: Pick<MoraOrder, "invoice">, now = Date.now()) {
  const invoice = order.invoice;
  return invoice?.status === "pending" && now - (invoice.attemptedAt ?? 0) < PENDING_TTL_MS;
}

/** Factura que se quedó en «pending» sin respuesta: hay que mirarla en MATIAS. */
export function invoiceUnknown(order: Pick<MoraOrder, "invoice">, now = Date.now()) {
  return order.invoice?.status === "pending" && !invoiceInFlight(order, now);
}

export function invoiceLabel(invoice: Pick<InvoiceSnapshot, "prefix" | "documentNumber">) {
  return `${invoice.prefix ?? ""}${invoice.documentNumber ?? ""}`;
}

function invoiceDate(invoice: InvoiceSnapshot) {
  return (
    invoice.issuedOn ||
    bogotaNowParts(invoice.attemptedAt ?? invoice.finalizedAt ?? Date.now()).date
  );
}

function log(phase: string, detail: Record<string, unknown> = {}) {
  console.log("[matias nota crédito]", phase, detail);
}

async function reserveNumber(
  db: Firestore,
  order: MoraOrder,
  config: MatiasCreditConfig,
): Promise<
  | { kind: "skip"; snapshot: InvoiceSnapshot }
  | { kind: "reserved"; documentNumber: string }
> {
  const orderRef = db.collection(COLLECTIONS.orders).doc(order.id);
  const seqRef = db.doc(DOCS.matiasCreditNote);
  return db.runTransaction(async (tx) => {
    const fresh = await tx.get(orderRef);
    const existing = (fresh.data() as MoraOrder | undefined)?.refund?.creditNote;
    if (existing?.status === "success") return { kind: "skip" as const, snapshot: existing };
    if (existing?.status === "pending" && Date.now() - (existing.attemptedAt ?? 0) < PENDING_TTL_MS) {
      return { kind: "skip" as const, snapshot: existing };
    }
    const now = Date.now();
    // Un rechazo se corrige y se reenvía con el mismo número: la serie no queda con huecos.
    const reuse = existing?.documentNumber?.trim();
    if (reuse) {
      tx.set(
        orderRef,
        { refund: { creditNote: { ...existing, status: "pending", attemptedAt: now } }, updatedAt: now },
        { merge: true },
      );
      return { kind: "reserved" as const, documentNumber: reuse };
    }

    const seq = await tx.get(seqRef);
    const last = seq.exists
      ? Number((seq.data() as { last?: number }).last ?? config.numberMin - 1)
      : config.numberMin - 1;
    const next = last + 1;
    if (next < config.numberMin || next > config.numberMax) {
      throw new Error(
        `Número de nota crédito fuera de rango (${config.numberMin}–${config.numberMax}).`,
      );
    }
    const snapshot: InvoiceSnapshot = {
      status: "pending",
      prefix: config.prefix,
      documentNumber: String(next),
      resolutionNumber: config.resolutionNumber,
      attemptedAt: now,
    };
    tx.set(seqRef, { last: next, updatedAt: now }, { merge: true });
    tx.set(orderRef, { refund: { creditNote: snapshot }, updatedAt: now }, { merge: true });
    return { kind: "reserved" as const, documentNumber: String(next) };
  });
}

function buildPayload(order: MoraOrder, config: MatiasCreditConfig, documentNumber: string) {
  const invoice = order.invoice!;
  const reference = invoiceLabel(invoice);
  const { date, time } = bogotaNowParts();
  return {
    resolution_number: config.resolutionNumber,
    prefix: config.prefix,
    notes: `Devolución del pedido ${order.orderNumber}. Anula la factura ${reference}.`.slice(0, 500),
    document_number: documentNumber,
    date,
    time,
    graphic_representation: 1,
    send_email: order.customer.email.trim() ? 1 : 0,
    operation_type_id: 12,
    type_document_id: 5,
    discrepancy_response: { reference_id: reference, response_id: ANNUL_INVOICE },
    billing_reference: { number: reference, date: invoiceDate(invoice), uuid: invoice.cufe },
    ...saleDocumentBody(order, config.base),
  };
}

/**
 * Nota crédito que anula la factura de un pedido devuelto. Idempotente: a lo sumo una
 * aceptada por pedido. `null` si no hacía falta (sin factura aceptada). Nunca lanza.
 */
export async function tryEmitCreditNote(
  db: Firestore,
  order: MoraOrder,
): Promise<InvoiceSnapshot | null> {
  if (!invoiceNeedsCreditNote(order)) return null;
  if (order.refund?.creditNote?.status === "success") return order.refund.creditNote;
  const orderRef = db.collection(COLLECTIONS.orders).doc(order.id);
  const fail = async (error: string, base: Partial<InvoiceSnapshot> = {}) => {
    const now = Date.now();
    const snapshot: InvoiceSnapshot = { ...base, status: "failed", error, attemptedAt: now, finalizedAt: now };
    await orderRef
      .set({ refund: { creditNote: snapshot }, updatedAt: now }, { merge: true })
      .catch(() => undefined);
    console.error("[matias nota crédito] fallo", { orderId: order.id, error });
    return snapshot;
  };

  const config = matiasCreditConfig();
  if (!config) return fail("Faltan las credenciales de MATIAS.");

  let reserved: Awaited<ReturnType<typeof reserveNumber>>;
  try {
    reserved = await reserveNumber(db, order, config);
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
  if (reserved.kind === "skip") return reserved.snapshot;

  const base = {
    prefix: config.prefix,
    documentNumber: reserved.documentNumber,
    resolutionNumber: config.resolutionNumber,
  };
  try {
    const payload = buildPayload(order, config, reserved.documentNumber);
    log("enviando", {
      orderId: order.id,
      orderNumber: order.orderNumber,
      documentNumber: reserved.documentNumber,
      invoice: payload.billing_reference.number,
    });
    const response = await matiasSendCreditNote(payload, config.base);
    const ok = invoiceAccepted(response);
    const now = Date.now();
    const snapshot: InvoiceSnapshot = {
      ...base,
      status: ok ? "success" : "failed",
      cufe: response.XmlDocumentKey,
      issuedOn: payload.date,
      pdfUrl: response.pdf?.url,
      error: ok ? undefined : response.response?.StatusMessage || response.message || "rechazada",
      attemptedAt: now,
      finalizedAt: now,
    };
    await orderRef.set({ refund: { creditNote: snapshot }, updatedAt: now }, { merge: true });
    log(ok ? "ok" : "rechazada", { orderId: order.id, error: snapshot.error ?? null });
    return snapshot;
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error), base);
  }
}
