"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  ADDON_DUPLICATE_PREFIX,
  ADDON_MAX_QTY,
  addonLinesError,
  addonPriceError,
  canShipWithParent,
  hasAnyGuide,
  mergeAddonLines,
  needsPaymentReference,
  sameQuantities,
  type AddonDelivery,
  type AddonSaleRequest,
} from "@/commerce/addonSale";
import { subtotalOf } from "@/commerce/cartMath";
import { DOCUMENT_TYPES } from "@/commerce/labels";
import { lineSwatch, lineUnitPrice } from "@/commerce/lines";
import { looksLikeEmail, MANUAL_PAY_LABEL, MANUAL_PAY_METHODS, type ManualPayMethod } from "@/commerce/manualSale";
import { sizerHasGuide, sizerPending } from "@/commerce/shipments";
import { commerceLineLabel, orderNeedsSize } from "@/commerce/sizing";
import { stockSku } from "@/commerce/sku";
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

/** «Añadir artículo (con cobro)»: crea una sola venta hija, con su factura, para una o varias piezas. Se guarda aparte del resto. */
export function AddonSaleSection({
  order,
  authorizedFetch,
  disabled,
  stockReady,
  onBusy,
  onDirty,
  onRefresh,
  left,
  picker,
}: {
  order: MoraOrder;
  authorizedFetch: Fetcher;
  disabled: boolean;
  stockReady: boolean;
  onBusy: (busy: boolean) => void;
  /** Hay artículos a medio registrar. */
  onDirty: (dirty: boolean) => void;
  /** Recarga la lista y el inventario: la venta se creó, o pudo haberse creado. */
  onRefresh: () => void;
  /** Unidades libres de una referencia, sin contar esta lista. */
  left: (sku: string) => number;
  picker: (onPick: (line: CartLine) => void, left: (sku: string) => number) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<CartLine[]>([]);
  /** El selector está abierto para sumar otra pieza (con la lista vacía se ve siempre). */
  const [adding, setAdding] = useState(false);
  const [charged, setCharged] = useState("");
  /** La lista cambió y el valor editado volvió al catálogo: se avisa hasta que se edite o se vacíe. */
  const [priceReset, setPriceReset] = useState(false);
  /** La pieza elegida no cabe en la lista (tope o límite). */
  const [pickError, setPickError] = useState("");
  const [method, setMethod] = useState<ManualPayMethod>("transferencia");
  const [reference, setReference] = useState("");
  const canRide = canShipWithParent(order);
  /** Con guía ya creada hay que confirmar, además, que el paquete no ha salido. */
  const guided = hasAnyGuide(order);
  const meterGuide = sizerPending(order) && sizerHasGuide(order);
  const [delivery, setDelivery] = useState<AddonDelivery>(canRide ? "with_parent" : "separate");
  const [notShipped, setNotShipped] = useState(false);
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

  const catalogCop = subtotalOf(lines);
  const chargedCop = Number(charged);
  const waitsSize = orderNeedsSize(order.items);
  const rideLabel = waitsSize
    ? "Sale con los anillos, después de confirmar la talla"
    : meterGuide
      ? "Sale con los anillos"
      : "Va con el envío de esta venta";
  const rides = canRide && delivery === "with_parent";
  const guideWarning = meterGuide
    ? "Ya hay guía del medidor: lo añadido no va en esa caja, sale con los anillos."
    : "La guía ya creada no sube el valor declarado ni el peso. Mete las piezas en la misma caja.";
  const dirty = open && lines.length > 0;
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  const priceError = addonPriceError(chargedCop, catalogCop);
  const missing =
    addonLinesError(lines) ??
    priceError ??
    (needsPaymentReference(method) && !reference.trim()
      ? "Falta la referencia del pago"
      : !documentNumber.replace(/\D/g, "")
        ? "Falta el documento"
        : !looksLikeEmail(email)
          ? "Falta un correo válido"
          : rides && guided && !notShipped
            ? "Confirma que el paquete no ha salido"
            : "");
  const skuOf = (line: CartLine) => stockSku(line) ?? "";
  const inList = (sku: string) => lines.reduce((sum, line) => sum + (skuOf(line) === sku ? line.qty : 0), 0);
  const free = (sku: string) => Math.max(0, left(sku) - inList(sku));

  function reset() {
    setOpen(false);
    setLines([]);
    setAdding(false);
    setCharged("");
    setPriceReset(false);
    setPickError("");
    setReference("");
    setDelivery(canRide ? "with_parent" : "separate");
    setNotShipped(false);
    setConfirming(false);
    setUncertain(false);
    setDuplicate("");
    setError("");
  }

  /** Cambiar la lista devuelve el valor cobrado a la suma de catálogo. */
  function changeLines(next: CartLine[]) {
    const total = subtotalOf(next);
    const edited = lines.length > 0 && charged !== String(catalogCop);
    setPriceReset(next.length > 0 && (priceReset || edited));
    setPickError("");
    setLines(next);
    setCharged(next.length ? String(total) : "");
    setError("");
  }

  function pick(picked: CartLine) {
    const next = mergeAddonLines([...lines, { ...picked, qty: 1 }]);
    const invalid = addonLinesError(next);
    if (invalid) {
      setPickError(invalid);
      return;
    }
    changeLines(next);
    setAdding(false);
  }

  function setQty(key: string, qty: number) {
    changeLines(lines.map((line) => (line.key === key ? { ...line, qty } : line)));
  }

  async function run() {
    if (running || missing) return;
    setRunning(true);
    onBusy(true);
    setError("");
    const body: AddonSaleRequest = {
      requestId,
      lines,
      chargedCop,
      method,
      reference: reference.trim() || undefined,
      delivery: canRide ? delivery : "separate",
      ...(rides && guided ? { packageNotShipped: notShipped } : {}),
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
      setRequestId(newRequestId());
      const sent = data.order;
      // Un reintento puede devolver una venta creada antes con otra lista (p. ej. tras recargar).
      const matches =
        !data.repeated ||
        (sent.totals.total === chargedCop && sameQuantities<CartLine>(sent.items, lines, (line) => line.key));
      if (matches) {
        setCreated({ order: sent, repeated: Boolean(data.repeated) });
        reset();
      } else {
        setUncertain(false);
        setDuplicate("");
        setConfirming(false);
        setError(
          `Ya existía la venta ${sent.orderNumber} (${sent.items.map((item) => commerceLineLabel(item)).join(" · ")} · ${formatMoney(sent.totals.total)}). Esta lista NO se registró: revísala antes de volver a enviarla.`,
        );
      }
    } else if (status >= 400 && status < 500 && !(uncertain && (status === 401 || status === 403))) {
      // Un 401/403 al reintentar no dice nada del primer envío: cae abajo, con el mismo id.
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
        Anillos o cases que el cliente pagó aparte. Quedan juntos en otra venta enlazada, con un solo pago y una
        factura. Esta venta no cambia.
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
      ) : confirming && lines.length > 0 ? (
        <div className="sale-card">
          {lines.map((line) => (
            <p key={line.key}>
              <strong>{commerceLineLabel({ ...line, qty: 1 })}</strong> × {line.qty} ·{" "}
              {formatMoney(lineUnitPrice(line) * line.qty)}
            </p>
          ))}
          <p>
            Catálogo {formatMoney(catalogCop)} · Descuento {formatMoney(catalogCop - chargedCop)} ·{" "}
            <strong>Total {formatMoney(chargedCop)}</strong>
          </p>
          <p>
            {MANUAL_PAY_LABEL[method]}
            {reference.trim() ? ` · ${reference.trim()}` : ""}
          </p>
          <p>
            {rides
              ? waitsSize
                ? `Sale con los anillos de ${order.orderNumber}, después de confirmar la talla.`
                : meterGuide
                  ? `Sale con los anillos de ${order.orderNumber}.`
                  : `Va con el envío de ${order.orderNumber}.`
              : "Envío aparte o entrega en mano."}
          </p>
          {rides && guided ? <p className="sale-note oe-ship-warn">{guideWarning}</p> : null}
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
              {duplicate}. Confirma solo si el cliente volvió a comprar lo mismo.
            </p>
          ) : null}
          <button type="button" className="admin-cta sale-cta" disabled={running} onClick={() => void run()}>
            {running ? <span className="btn-spin" aria-hidden /> : null}
            {running
              ? "Creando y facturando…"
              : uncertain
                ? "Reintentar"
                : duplicate
                  ? `Es otra compra: registrar y facturar ${formatMoney(chargedCop)}`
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
          {lines.length > 0 ? (
            <>
              <ul className="sale-lines">
                {lines.map((line) => {
                  const sku = skuOf(line);
                  return (
                    <li key={line.key}>
                      <span className="sale-dot" style={{ background: lineSwatch(line) }} aria-hidden />
                      <span className="sale-line-name">
                        {commerceLineLabel({ ...line, qty: 1 })}
                        <small>
                          Catálogo {formatMoney(lineUnitPrice(line) * line.qty)}{" "}
                          <button
                            type="button"
                            className="oe-link"
                            onClick={() => changeLines(lines.filter((item) => item.key !== line.key))}
                          >
                            Quitar
                          </button>
                        </small>
                      </span>
                      <span className="sale-qty">
                        <button
                          type="button"
                          onClick={() => setQty(line.key, line.qty - 1)}
                          disabled={line.qty <= 1}
                          aria-label="Quitar uno"
                        >
                          −
                        </button>
                        <output>{line.qty}</output>
                        <button
                          type="button"
                          onClick={() => setQty(line.key, line.qty + 1)}
                          disabled={line.qty >= ADDON_MAX_QTY || free(sku) < 1}
                          aria-label="Añadir uno"
                        >
                          +
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ul>
              {adding ? (
                <>
                  {picker(pick, free)}
                  {pickError ? (
                    <p className="sale-error" role="alert">
                      {pickError}
                    </p>
                  ) : null}
                  <button
                    type="button"
                    className="oe-link"
                    onClick={() => {
                      setAdding(false);
                      setPickError("");
                    }}
                  >
                    No añadir otra
                  </button>
                </>
              ) : (
                <button type="button" className="sale-add" onClick={() => setAdding(true)}>
                  + Añadir otra pieza
                </button>
              )}
              {priceReset ? (
                <p className="sale-note oe-ship-warn" role="status">
                  La lista cambió: el valor cobrado volvió al catálogo, {formatMoney(catalogCop)}.
                </p>
              ) : null}
              <div className="sale-card">
                <label className="sale-field">
                  <span>Valor cobrado</span>
                  <input
                    value={charged}
                    onChange={(event) => {
                      setCharged(event.target.value.replace(/\D/g, ""));
                      setPriceReset(false);
                    }}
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
                <>
                  <div className="sale-seg" role="tablist" aria-label="Entrega de lo añadido">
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
                {rides && guided ? (
                  <>
                    <p className="sale-note oe-ship-warn" role="status">
                      {guideWarning}
                    </p>
                    <label className="flex items-start gap-2 text-[13px]">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={notShipped}
                        onChange={(event) => setNotShipped(event.target.checked)}
                      />
                      <span>El paquete no ha salido</span>
                    </label>
                  </>
                ) : null}
                </>
              ) : (
                <p className="sale-hint">
                  Esta venta ya salió: lo añadido va con envío aparte o entrega en mano.
                </p>
              )}
            </>
          ) : (
            picker(pick, free)
          )}
          {error ? (
            <p className="sale-error" role="alert">
              {error}
            </p>
          ) : null}
          {lines.length > 0 ? (
            <button
              type="button"
              className="admin-cta sale-cta"
              disabled={disabled || adding || Boolean(missing) || !stockReady}
              onClick={() => setConfirming(true)}
            >
              {adding ? "Añade la pieza o cierra el selector" : missing || "Revisar el cobro"}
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
