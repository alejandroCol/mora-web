"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  ADDON_DUPLICATE_PREFIX,
  ADDON_MAX_QTY,
  addonPriceError,
  canShipWithParent,
  needsPaymentReference,
  type AddonDelivery,
  type AddonSaleRequest,
} from "@/commerce/addonSale";
import { DOCUMENT_TYPES } from "@/commerce/labels";
import { lineSwatch, lineUnitPrice } from "@/commerce/lines";
import { looksLikeEmail, MANUAL_PAY_LABEL, MANUAL_PAY_METHODS, type ManualPayMethod } from "@/commerce/manualSale";
import { commerceLineLabel, orderNeedsSize } from "@/commerce/sizing";
import type { CartLine, MoraOrder } from "@/commerce/types";
import { formatMoney } from "@/lib/catalog";

type Fetcher = (input: RequestInfo, init?: RequestInit) => Promise<Response>;

/** `crypto.randomUUID` no existe si el admin se abre por http en la red local. */
function newRequestId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const requestKey = (orderId: string) => `mora:addon-request:${orderId}`;

/** El id sobrevive a cerrar el editor o recargar hasta saber qué pasó. Sin sessionStorage, solo en memoria. */
function storedRequestId(orderId: string) {
  try {
    return window.sessionStorage.getItem(requestKey(orderId)) || newRequestId();
  } catch {
    return newRequestId();
  }
}

function storeRequestId(orderId: string, id: string | null) {
  try {
    if (id) window.sessionStorage.setItem(requestKey(orderId), id);
    else window.sessionStorage.removeItem(requestKey(orderId));
  } catch {
    // Almacenamiento bloqueado: queda el id en memoria.
  }
}

function invoiceText(order: MoraOrder) {
  const invoice = order.invoice;
  if (invoice?.status === "success") return `Factura ${invoice.prefix ?? ""}${invoice.documentNumber ?? ""} emitida.`;
  return "La factura aún no figura emitida. Revísala en la venta.";
}

/** «Añadir artículo (con cobro)»: crea una venta hija con su factura. Se guarda aparte del resto. */
export function AddonSaleSection({
  order,
  authorizedFetch,
  disabled,
  stockReady,
  onBusy,
  onDirty,
  onRefresh,
  picker,
}: {
  order: MoraOrder;
  authorizedFetch: Fetcher;
  disabled: boolean;
  stockReady: boolean;
  onBusy: (busy: boolean) => void;
  /** Hay un artículo a medio registrar. */
  onDirty: (dirty: boolean) => void;
  /** Recarga la lista y el inventario: la venta se creó, o pudo haberse creado. */
  onRefresh: () => void;
  picker: (onPick: (line: CartLine) => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [line, setLine] = useState<CartLine | null>(null);
  const [charged, setCharged] = useState("");
  const [method, setMethod] = useState<ManualPayMethod>("transferencia");
  const [reference, setReference] = useState("");
  const canRide = canShipWithParent(order);
  const [delivery, setDelivery] = useState<AddonDelivery>(canRide ? "with_parent" : "separate");
  const [documentType, setDocumentType] = useState(order.customer.documentType?.trim() || "CC");
  const [documentNumber, setDocumentNumber] = useState(order.customer.documentNumber ?? "");
  const [email, setEmail] = useState(order.customer.email ?? "");
  const [requestId, setRequestId] = useState(() => storedRequestId(order.id));
  /** Se envió y no hubo respuesta: los campos quedan bloqueados y se reintenta con el mismo id. */
  const [uncertain, setUncertain] = useState(false);
  /** El servidor avisó que ya hay una igual: hay que confirmarlo aparte. */
  const [duplicate, setDuplicate] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<{ order: MoraOrder; repeated: boolean } | null>(null);

  const catalogCop = line ? lineUnitPrice(line) * line.qty : 0;
  const chargedCop = Number(charged);
  const waitsSize = orderNeedsSize(order.items);
  const rideLabel = waitsSize
    ? "Sale con los anillos, después de confirmar la talla"
    : "Va con el envío de esta venta";
  const dirty = open && line !== null;
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  const missing = !line
    ? "Elige la pieza"
    : addonPriceError(chargedCop, catalogCop)
      ? addonPriceError(chargedCop, catalogCop)
      : needsPaymentReference(method) && !reference.trim()
        ? "Falta la referencia del pago"
        : !documentNumber.replace(/\D/g, "")
          ? "Falta el documento"
          : !looksLikeEmail(email)
            ? "Falta un correo válido"
            : "";

  function reset() {
    setOpen(false);
    setLine(null);
    setCharged("");
    setReference("");
    setConfirming(false);
    setUncertain(false);
    setDuplicate("");
    setError("");
  }

  function pick(next: CartLine) {
    setLine({ ...next, qty: 1 });
    setCharged(String(lineUnitPrice(next)));
  }

  function setQty(qty: number) {
    if (!line) return;
    setLine({ ...line, qty });
    setCharged(String(lineUnitPrice(line) * qty));
  }

  async function run() {
    if (!line || running || missing) return;
    setRunning(true);
    onBusy(true);
    setError("");
    const body: AddonSaleRequest = {
      requestId,
      line,
      chargedCop,
      method,
      reference: reference.trim() || undefined,
      delivery: canRide ? delivery : "separate",
      documentType,
      documentNumber,
      email,
      ...(duplicate ? { confirmDuplicate: true } : {}),
    };
    storeRequestId(order.id, requestId);
    let status = 0;
    let data: { ok?: boolean; error?: string; order?: MoraOrder; repeated?: boolean } = {};
    try {
      const res = await authorizedFetch(`/api/admin/orders/${order.id}/addon`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      data = (await res.json()) as typeof data;
      status = res.status;
    } catch {
      // Sin respuesta legible: `status` queda en 0.
    }
    if (data.ok && data.order) {
      storeRequestId(order.id, null);
      setCreated({ order: data.order, repeated: Boolean(data.repeated) });
      setRequestId(newRequestId());
      reset();
    } else if (status >= 400 && status < 500) {
      // Rechazo claro: no se creó, el próximo intento es otra solicitud.
      const next = newRequestId();
      setRequestId(next);
      storeRequestId(order.id, next);
      setUncertain(false);
      const message = data.error || "No se pudo crear la venta.";
      if (message.startsWith(ADDON_DUPLICATE_PREFIX)) {
        setDuplicate(message);
      } else {
        setDuplicate("");
        setError(message);
        setConfirming(false);
      }
    } else {
      // El mismo id de solicitud se conserva: reintentar no duplica la venta.
      setUncertain(true);
    }
    onRefresh();
    setRunning(false);
    onBusy(false);
  }

  return (
    <section className="sale-step">
      <h3>
        <span aria-hidden>+</span>
        Añadir artículo (con cobro)
      </h3>
      <p className="sale-hint">
        Un anillo o un case que el cliente pagó aparte. Queda como otra venta enlazada, con su factura. Esta venta no
        cambia.
      </p>

      {created ? (
        <>
          <p className="sale-note" role="status">
            {created.repeated ? "Esa venta ya estaba creada" : "Venta creada"}:{" "}
            <strong>{created.order.orderNumber}</strong> ·{" "}
            {created.order.items.map((item) => commerceLineLabel(item)).join(" · ")} ·{" "}
            {formatMoney(created.order.totals.total)}.{" "}
            {created.order.invoice?.status === "failed" ? "" : invoiceText(created.order)}
          </p>
          {created.order.invoice?.status === "failed" ? (
            <p className="sale-note oe-ship-warn" role="alert">
              La factura no salió: {created.order.invoice.error ?? "error"}. La venta quedó guardada. Emítela a mano
              en MATIAS; no vuelvas a crear la venta.
            </p>
          ) : null}
        </>
      ) : null}

      {!open ? (
        <button
          type="button"
          className="sale-add"
          disabled={disabled}
          onClick={() => {
            setOpen(true);
            setCreated(null);
          }}
        >
          + Añadir artículo con cobro
        </button>
      ) : confirming && line ? (
        <div className="sale-card">
          <p>
            <strong>{commerceLineLabel(line)}</strong>
          </p>
          <p>
            {formatMoney(chargedCop)} · {MANUAL_PAY_LABEL[method]}
            {reference.trim() ? ` · ${reference.trim()}` : ""}
          </p>
          <p>
            {canRide && delivery === "with_parent"
              ? waitsSize
                ? `Sale con los anillos de ${order.orderNumber}, después de confirmar la talla.`
                : `Va con el envío de ${order.orderNumber}.`
              : "Envío aparte o entrega en mano."}
          </p>
          <p>
            {documentType} {documentNumber.replace(/\D/g, "")} · {email.trim()}
          </p>
          <p className="sale-note oe-ship-warn">
            El cliente recibe un correo y la factura electrónica DIAN.
          </p>
          {uncertain ? (
            <p className="sale-error" role="alert">
              No sabemos si quedó creada. Reintenta: no se duplica.
            </p>
          ) : null}
          {duplicate ? (
            <p className="sale-error" role="alert">
              {duplicate}. Confirma solo si el cliente compró otro igual.
            </p>
          ) : null}
          <button type="button" className="admin-cta sale-cta" disabled={running} onClick={() => void run()}>
            {running ? <span className="btn-spin" aria-hidden /> : null}
            {running
              ? "Creando y facturando…"
              : uncertain
                ? "Reintentar"
                : duplicate
                  ? `Es otro: registrar y facturar ${formatMoney(chargedCop)}`
                  : `Registrar y facturar ${formatMoney(chargedCop)}`}
          </button>
          {uncertain ? null : (
            <button
              type="button"
              className="oe-link"
              disabled={running}
              onClick={() => {
                setDuplicate("");
                setConfirming(false);
              }}
            >
              Volver
            </button>
          )}
        </div>
      ) : (
        <>
          {line ? (
            <>
              <ul className="sale-lines">
                <li>
                  <span className="sale-dot" style={{ background: lineSwatch(line) }} aria-hidden />
                  <span className="sale-line-name">
                    {commerceLineLabel({ ...line, qty: 1 })}
                    <small>
                      Catálogo {formatMoney(catalogCop)}{" "}
                      <button type="button" className="oe-link" onClick={() => setLine(null)}>
                        Cambiar
                      </button>
                    </small>
                  </span>
                  <span className="sale-qty">
                    <button type="button" onClick={() => setQty(line.qty - 1)} disabled={line.qty <= 1} aria-label="Quitar uno">
                      −
                    </button>
                    <output>{line.qty}</output>
                    <button
                      type="button"
                      onClick={() => setQty(line.qty + 1)}
                      disabled={line.qty >= ADDON_MAX_QTY}
                      aria-label="Añadir uno"
                    >
                      +
                    </button>
                  </span>
                </li>
              </ul>
              <div className="sale-card">
                <label className="sale-field">
                  <span>Valor cobrado</span>
                  <input
                    value={charged}
                    onChange={(event) => setCharged(event.target.value.replace(/\D/g, ""))}
                    inputMode="numeric"
                    autoComplete="off"
                  />
                </label>
                <label className="sale-field">
                  <span>Método de pago</span>
                  <select value={method} onChange={(event) => setMethod(event.target.value as ManualPayMethod)}>
                    {MANUAL_PAY_METHODS.map((id) => (
                      <option key={id} value={id}>
                        {MANUAL_PAY_LABEL[id]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="sale-field">
                  <span>{needsPaymentReference(method) ? "Referencia" : "Referencia (opcional)"}</span>
                  <input value={reference} onChange={(event) => setReference(event.target.value)} maxLength={120} />
                </label>
                <label className="sale-field">
                  <span>Tipo de documento</span>
                  <select value={documentType} onChange={(event) => setDocumentType(event.target.value)}>
                    {DOCUMENT_TYPES.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="sale-field">
                  <span>Documento</span>
                  <input value={documentNumber} onChange={(event) => setDocumentNumber(event.target.value)} inputMode="numeric" />
                </label>
                <label className="sale-field">
                  <span>Correo</span>
                  <input value={email} onChange={(event) => setEmail(event.target.value)} type="email" />
                </label>
              </div>
              {canRide ? (
                <div className="sale-seg" role="tablist" aria-label="Entrega del artículo">
                  {(
                    [
                      ["with_parent", rideLabel],
                      ["separate", "Envío aparte / entrega en mano"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={delivery === id}
                      className={delivery === id ? "is-on" : ""}
                      onClick={() => setDelivery(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="sale-hint">
                  Esta venta ya salió o tiene guía: el artículo va con envío aparte o entrega en mano.
                </p>
              )}
            </>
          ) : (
            picker(pick)
          )}
          {error ? (
            <p className="sale-error" role="alert">
              {error}
            </p>
          ) : null}
          {line ? (
            <button
              type="button"
              className="admin-cta sale-cta"
              disabled={disabled || Boolean(missing) || !stockReady}
              onClick={() => setConfirming(true)}
            >
              {missing || "Revisar el cobro"}
            </button>
          ) : null}
          <button type="button" className="oe-link" onClick={reset}>
            Descartar
          </button>
        </>
      )}
    </section>
  );
}
