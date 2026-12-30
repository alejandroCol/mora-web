"use client";

import { useState } from "react";
import { ColombiaFields } from "@/components/checkout/ColombiaFields";
import { ridesWithParent } from "@/commerce/addonSale";
import {
  canRetryExtraGuide,
  canShowToCustomer,
  extraGuideBlocker,
  extraGuideKind,
  guidePhone,
} from "@/commerce/extraGuide";
import { isAccessoryLine } from "@/commerce/lines";
import { commerceLineLabel, orderNeedsSize } from "@/commerce/sizing";
import { packageItems } from "@/commerce/splitPackage";
import { carrierTracking } from "@/commerce/tracking";
import type { ExtraGuide, MoraOrder, ShipmentKind, ShippingQuoteOption } from "@/commerce/types";
import { formatMoney } from "@/lib/catalog";

type Fetcher = (input: RequestInfo, init?: RequestInit) => Promise<Response>;

type Reply = {
  ok: boolean;
  error?: string;
  order?: MoraOrder;
  quote?: {
    kind: ShipmentKind;
    provider: "dropi" | "heka";
    options: ShippingQuoteOption[];
    suggested: string;
    sandbox: boolean;
  };
};

async function callExtraGuide(authorizedFetch: Fetcher, orderId: string, body: Record<string, unknown>) {
  const res = await authorizedFetch(`/api/admin/orders/${orderId}/extra-guide`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  return (await res.json()) as Reply;
}

const STATE_LABEL: Record<ExtraGuide["state"], string> = {
  creating: "Sin confirmar",
  unverified: "Sin confirmar",
  failed: "No se creó",
  pending: "Sin terminar",
  ready: "Guía creada",
  discarded: "Descartada",
};

/** Por qué no se puede crear otra, o null. `undefined`: en esta venta ni se ofrece. */
function createState(order: MoraOrder) {
  if (order.status === "cancelled" || order.status === "awaiting_payment" || ridesWithParent(order)) return undefined;
  try {
    const items = packageItems(order);
    const pieces = items.filter((item) => !isAccessoryLine(item)).length;
    if (!pieces) return undefined;
    return extraGuideBlocker(order, { pieces, rides: false });
  } catch (error) {
    return error instanceof Error ? error.message : "Revisa las piezas del pedido.";
  }
}

type Confirm = (ask: {
  kicker: string;
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  run: () => Promise<void>;
}) => void;

/** El botón de crear y la lista «Guías extra» de una venta. */
export function ExtraGuidesCard({
  order,
  authorizedFetch,
  disabled,
  opening,
  guideLink,
  confirm,
  onCreate,
  onOrder,
  onStale,
  onPdf,
}: {
  order: MoraOrder;
  authorizedFetch: Fetcher;
  disabled: boolean;
  /** Id de la guía extra cuyo PDF se está abriendo. */
  opening: (guideId: string) => boolean;
  /** El navegador bloqueó la pestaña: el PDF se ofrece como enlace. */
  guideLink: { extra?: string; url: string } | null;
  confirm: Confirm;
  onCreate: () => void;
  onOrder: (order: MoraOrder) => void;
  onStale: () => void;
  onPdf: (guideId: string, onError: (message: string) => void) => void;
}) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const guides = order.extraGuides ?? [];
  const blocker = createState(order);
  const cancelled = order.status === "cancelled";
  if (blocker === undefined && !guides.length) return null;

  async function run(key: string, body: Record<string, unknown>) {
    setBusy(key);
    setError("");
    try {
      const data = await callExtraGuide(authorizedFetch, order.id, body);
      if (data.order) onOrder(data.order);
      if (!data.ok) throw new Error(data.error || "No se pudo.");
    } catch (err) {
      onStale();
      throw err;
    } finally {
      setBusy("");
    }
  }

  const act = (key: string, body: Record<string, unknown>) =>
    void run(key, body).catch((err) => setError(err instanceof Error ? err.message : "No se pudo."));

  const locked = disabled || Boolean(busy);

  return (
    <section className="mt-4 rounded-2xl bg-[var(--admin-field)] p-4 text-[13px]">
      {guides.length ? (
        <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--admin-muted)]">Guías extra</p>
      ) : null}

      {guides.map((guide) => {
        const { destination } = guide;
        const provider = guide.provider === "dropi" ? "Dropi" : "Heka";
        if (guide.state === "discarded") {
          return (
            <p key={guide.id} className="mt-2 text-[12px] text-[var(--admin-muted)]">
              Descartada: {guide.number || guide.ref}
              {guide.kind === "sizer" ? " · Medidor de tallas" : ""} · {destination.ciudad} · {provider}
            </p>
          );
        }
        const tracking = guide.number ? carrierTracking(guide.number, guide.carrier, guide.carrierLabel) : null;
        const shown = !cancelled && order.customerGuideId === guide.id;
        return (
          <div key={guide.id} className="mt-3 rounded-2xl bg-white p-3">
            <p className="flex items-start justify-between gap-2">
              <span className="font-medium">{guide.number || guide.ref}</span>
              <span className="shrink-0 text-[12px] text-[var(--admin-muted)]">
                {guide.statusLabel && guide.state === "ready" ? guide.statusLabel : STATE_LABEL[guide.state]}
              </span>
            </p>
            {guide.kind === "sizer" ? <p className="mt-1">Medidor de tallas</p> : null}
            <p className="mt-1">
              {destination.ciudad}, {destination.departamento}
            </p>
            <p className="text-[12px] text-[var(--admin-muted)]">
              {[destination.direccion, destination.referencia].filter(Boolean).join(" · ")}
              <br />
              {destination.nombre} · {destination.telefono}
              <br />
              {guide.carrierLabel} · {provider}
            </p>
            {guide.error ? <p className="order-error">{guide.error}</p> : null}
            {shown ? <p className="mt-2 text-[12px] font-medium text-emerald-700">Mostrando al cliente</p> : null}
            <div className="mt-2 flex flex-wrap gap-2">
              {tracking ? (
                <a
                  href={tracking.url}
                  target="_blank"
                  rel="noreferrer"
                  className="order-edit-btn"
                  onClick={() => {
                    if (tracking.prefilled) return;
                    void navigator.clipboard
                      ?.writeText(guide.number!)
                      .then(() => setCopied(guide.id))
                      .catch(() => undefined);
                  }}
                >
                  Rastrear
                </a>
              ) : null}
              {guide.number && guide.providerOrderId ? (
                <button
                  type="button"
                  className="order-edit-btn"
                  disabled={opening(guide.id)}
                  onClick={() => {
                    setError("");
                    onPdf(guide.id, setError);
                  }}
                >
                  {opening(guide.id) ? "Abriendo…" : "Ver PDF"}
                </button>
              ) : null}
              {(guide.provider === "dropi" ? guide.providerOrderId : guide.number) ? (
                <button
                  type="button"
                  className="order-edit-btn"
                  disabled={locked}
                  onClick={() => act(`${guide.id}:refresh`, { action: "refresh", guideId: guide.id })}
                >
                  {busy === `${guide.id}:refresh` ? "Consultando…" : "Actualizar estado"}
                </button>
              ) : null}
              {!cancelled && canRetryExtraGuide(guide) ? (
                <button
                  type="button"
                  className="order-edit-btn"
                  disabled={locked}
                  onClick={() => act(`${guide.id}:retry`, { action: "retry", guideId: guide.id })}
                >
                  {busy === `${guide.id}:retry` ? "Reintentando…" : "Reintentar"}
                </button>
              ) : null}
              {!cancelled && !shown && canShowToCustomer(guide) ? (
                <button
                  type="button"
                  className="order-edit-btn"
                  disabled={locked}
                  onClick={() =>
                    confirm({
                      kicker: `${order.orderNumber} · Guía en cliente`,
                      title: "¿Cambiar la guía que ve la clienta?",
                      body: `Al entrar a su pedido verá la guía ${guide.number} (${destination.ciudad}) en vez de la original. No se le envía correo. Ojo: los correos posteriores del pedido siguen llevando la guía original.`,
                      confirmLabel: "Sí, cambiar guía",
                      run: () => run(`${guide.id}:show`, { action: "show-to-customer", guideId: guide.id }),
                    })
                  }
                >
                  Cambiar guía en cliente
                </button>
              ) : null}
              {shown ? (
                <button
                  type="button"
                  className="order-edit-btn"
                  disabled={locked}
                  onClick={() => act(`${guide.id}:show`, { action: "show-to-customer", guideId: null })}
                >
                  Volver a la original
                </button>
              ) : null}
              <button
                type="button"
                className="order-edit-btn is-soft"
                disabled={locked}
                onClick={() =>
                  confirm({
                    kicker: `${order.orderNumber} · Guía extra`,
                    title: "¿Descartar esta guía?",
                    body:
                      guide.state === "failed"
                        ? "La transportadora no la creó. Solo se quita de la venta."
                        : `Desde aquí no se anula: anúlala a mano en ${provider} (${guide.number || guide.ref}).`,
                    confirmLabel: "Sí, descartar",
                    danger: true,
                    run: () => run(`${guide.id}:discard`, { action: "discard", guideId: guide.id }),
                  })
                }
              >
                Descartar
              </button>
            </div>
            {copied === guide.id ? (
              <p className="order-guide-hint">Guía copiada. Pégala en la página de {guide.carrierLabel}.</p>
            ) : null}
            {guideLink?.extra === guide.id ? (
              <a href={guideLink.url} target="_blank" rel="noopener" className="order-soft-btn mt-2">
                Abrir guía
              </a>
            ) : null}
          </div>
        );
      })}

      {error ? <p className="order-error">{error}</p> : null}

      {blocker !== undefined ? (
        <>
          <button
            type="button"
            className={`order-edit-btn ${guides.length ? "mt-3" : ""}`}
            disabled={locked || blocker !== null}
            onClick={onCreate}
          >
            Crear nueva guía a nueva dirección
          </button>
          {blocker ? <p className="mt-2 text-[12px] text-[var(--admin-muted)]">{blocker}</p> : null}
        </>
      ) : null}
    </section>
  );
}

/** Lo que va en la caja; vacío si el paquete aparte no cuadra (el servidor lo explica al cotizar). */
function sheetPieces(order: MoraOrder) {
  try {
    return packageItems(order);
  } catch {
    return [];
  }
}

/** Pide la dirección nueva, cotiza y crea la guía extra. */
export function ExtraGuideSheet({
  order,
  authorizedFetch,
  onClose,
  onOrder,
  onStale,
}: {
  order: MoraOrder;
  authorizedFetch: Fetcher;
  onClose: () => void;
  onOrder: (order: MoraOrder) => void;
  onStale: () => void;
}) {
  const [nombre, setNombre] = useState(`${order.customer.firstName} ${order.customer.lastName}`.trim());
  const [telefono, setTelefono] = useState(guidePhone(order.customer.phone));
  const [departamento, setDepartamento] = useState("");
  const [ciudad, setCiudad] = useState("");
  const [direccion, setDireccion] = useState("");
  const [referencia, setReferencia] = useState("");
  const [quote, setQuote] = useState<Reply["quote"]>();
  const [carrier, setCarrier] = useState("");
  const [pickup, setPickup] = useState(true);
  const [busy, setBusy] = useState<"" | "quote" | "create">("");
  const [error, setError] = useState("");

  const complete = Boolean(nombre.trim() && telefono.trim() && departamento && ciudad && direccion.trim());
  const destination = { nombre, telefono, departamento, ciudad, direccion, referencia };
  const pieces = sheetPieces(order);
  const kind = quote?.kind ?? extraGuideKind(orderNeedsSize(pieces));
  const unshipped = order.status === "paid" || order.status === "sizer_transit";

  /** Cambió un dato: la cotización ya no vale. */
  function edit(set: (value: string) => void) {
    return (value: string) => {
      set(value);
      setQuote(undefined);
      setError("");
    };
  }

  async function send(action: "quote" | "create") {
    setBusy(action);
    setError("");
    try {
      const data = await callExtraGuide(authorizedFetch, order.id, {
        action,
        destination,
        ...(action === "create"
          ? { carrier, kind: quote?.kind, ...(quote?.provider === "heka" ? { pickup } : {}) }
          : {}),
      });
      if (data.order) onOrder(data.order);
      if (!data.ok) throw new Error(data.error);
      if (action === "create") return onClose();
      setQuote(data.quote);
      setCarrier(data.quote?.suggested || data.quote?.options[0]?.carrier || "");
      setBusy("");
    } catch (err) {
      // Al crear pudo quedar anotada: hay que volver a mirar la venta antes de repetir.
      if (action === "create") {
        setQuote(undefined);
        onStale();
      }
      setError(err instanceof Error && err.message ? err.message : "No se pudo. Revisa la venta antes de repetir.");
      setBusy("");
    }
  }

  return (
    <div
      className="sale-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Nueva guía de ${order.orderNumber}`}
    >
      <div className="sale-sheet">
        <header className="sale-head">
          <div>
            <p className="oe-kicker">Nueva guía a nueva dirección</p>
            <h2>{order.orderNumber}</h2>
          </div>
          <button type="button" onClick={onClose} disabled={Boolean(busy)} className="sale-close">
            Cerrar
          </button>
        </header>

        <div className="sale-body">
          <fieldset disabled={Boolean(busy)} className="m-0 min-w-0 border-0 p-0">
            {pieces.length ? (
              <div className="mb-3 text-[13px]">
                <p className="sale-hint">Van en esta guía</p>
                <ul>
                  {kind === "sizer" ? (
                    <li>Medidor de tallas</li>
                  ) : (
                    pieces.map((item, index) => <li key={index}>{commerceLineLabel(item)}</li>)
                  )}
                </ul>
              </div>
            ) : null}
            {unshipped ? (
              <p className="mb-3 rounded-2xl bg-amber-50 px-4 py-3 text-[13px] leading-5 text-amber-900">
                La venta sigue pendiente por despachar.
              </p>
            ) : null}
            <div className="sale-card sale-geo">
              <label className="sale-field">
                <span>Nombre de quien recibe</span>
                <input value={nombre} maxLength={80} autoComplete="off" onChange={(e) => edit(setNombre)(e.target.value)} />
              </label>
              <label className="sale-field">
                <span>Teléfono</span>
                <input
                  value={telefono}
                  maxLength={20}
                  inputMode="tel"
                  autoComplete="off"
                  onChange={(e) => edit(setTelefono)(e.target.value)}
                />
              </label>
              <ColombiaFields
                departamento={departamento}
                ciudad={ciudad}
                onDepartamento={(value) => {
                  edit(setDepartamento)(value);
                  setCiudad("");
                }}
                onCiudad={edit(setCiudad)}
              />
              <div className="sale-grid">
                <label className="sale-field">
                  <span>Dirección</span>
                  <input
                    value={direccion}
                    maxLength={200}
                    autoComplete="off"
                    onChange={(e) => edit(setDireccion)(e.target.value)}
                  />
                </label>
                <label className="sale-field">
                  <span>Apto, barrio o indicaciones</span>
                  <input
                    value={referencia}
                    maxLength={200}
                    autoComplete="off"
                    onChange={(e) => edit(setReferencia)(e.target.value)}
                  />
                </label>
              </div>
            </div>
            <p className="sale-note">La transportadora puede contactar este número.</p>

            {quote ? (
              <section className="sale-step">
                <p className="sale-hint">
                  {quote.provider === "dropi" ? "Dropi" : "Heka"}
                  {quote.sandbox ? " · modo de pruebas" : ""} · el flete lo paga Mora
                </p>
                {quote.options.map((option) => (
                  <label key={option.carrier} className="mt-2 flex items-center justify-between gap-3 text-[14px]">
                    <span className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="extra-carrier"
                        checked={carrier === option.carrier}
                        onChange={() => setCarrier(option.carrier)}
                      />
                      {option.carrierLabel}
                      {option.deliveryEstimate ? ` · ${option.deliveryEstimate}` : ""}
                    </span>
                    <span>{formatMoney(option.totalPriceCop)}</span>
                  </label>
                ))}
                {quote.provider === "heka" ? (
                  <label className="mt-3 flex items-center gap-2 text-[14px]">
                    <input type="checkbox" checked={pickup} onChange={(e) => setPickup(e.target.checked)} />
                    Pedir recogida
                  </label>
                ) : null}
              </section>
            ) : null}
          </fieldset>
        </div>

        <footer className="sale-foot">
          {error ? (
            <p className="sale-error" role="alert">
              {error}
            </p>
          ) : null}
          <button
            type="button"
            className="admin-cta h-11 w-full disabled:opacity-40"
            disabled={!complete || Boolean(busy)}
            onClick={() => void send(quote ? "create" : "quote")}
          >
            {busy === "quote"
              ? "Cotizando…"
              : busy === "create"
                ? "Creando la guía…"
                : quote
                  ? "Crear guía"
                  : "Ver transportadoras"}
          </button>
          <p className="sale-note">Al cliente no se le envía correo ni aviso.</p>
        </footer>
      </div>
    </div>
  );
}
