"use client";

import { useState } from "react";
import { ColombiaFields } from "@/components/checkout/ColombiaFields";
import {
  addressChangeBlocker,
  addressStamp,
  guideProviderLabel,
  guideRefs,
  planAddressChange,
  type AddressChangeRequest,
} from "@/commerce/addressChange";
import { courtesyKind } from "@/commerce/courtesy";
import type { MoraOrder } from "@/commerce/types";
import {
  buscarDivipolaMunicipio,
  buscarMunicipio,
  COLOMBIA_DEPARTAMENTOS,
  normalizeGeoKey,
} from "@/lib/colombiaGeo";

type Fetcher = (input: RequestInfo, init?: RequestInit) => Promise<Response>;

/** La ciudad guardada escrita como la tiene la lista, para que el selector no salga vacío. */
function savedPlace(order: MoraOrder) {
  const { departamento = "", ciudad = "" } = order.shipping;
  const dept = COLOMBIA_DEPARTAMENTOS.find((item) => normalizeGeoKey(item) === normalizeGeoKey(departamento)) ?? "";
  const exact = dept ? buscarDivipolaMunicipio(dept, ciudad) : null;
  if (exact) return { departamento: dept, ciudad: exact.nom_mpio };
  const guess = buscarMunicipio(departamento ? `${ciudad.split(",")[0]}, ${departamento}` : ciudad);
  if (guess && (!dept || guess.departamento === dept)) return guess;
  return { departamento: dept, ciudad: "" };
}

/** Cambiar ciudad, departamento y dirección de una venta, y descartar la guía si el paquete no ha salido. */
export function AddressDialog({
  order,
  addons,
  authorizedFetch,
  onClose,
  onSaved,
  onStale,
}: {
  order: MoraOrder;
  /** Ventas hijas de «Añadir artículo». */
  addons: MoraOrder[];
  authorizedFetch: Fetcher;
  onClose: () => void;
  onSaved: (order: MoraOrder, discarded: boolean, warnings: string[]) => void;
  /** La venta cambió en el servidor: recargar la lista. */
  onStale: () => void;
}) {
  const [saved] = useState(() => savedPlace(order));
  const [departamento, setDepartamento] = useState(saved.departamento);
  const [ciudad, setCiudad] = useState(saved.ciudad);
  const [direccion, setDireccion] = useState(order.shipping.direccion ?? "");
  const [referencia, setReferencia] = useState(order.shipping.referencia ?? "");
  /** Null mientras no toque la casilla: manda la sugerencia. */
  const [discardChoice, setDiscardChoice] = useState<boolean | null>(null);
  const [notShipped, setNotShipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Sin ciudad elegida todavía, el aviso se calcula con la guardada: no anuncia un destino a medias.
  const input = {
    ...(ciudad ? { departamento, ciudad } : order.shipping),
    direccion,
    referencia,
  };
  const suggestion = planAddressChange(order, input).suggestDiscard;
  const plan = planAddressChange(order, { ...input, discard: discardChoice ?? suggestion });
  const { live, discard, willDiscard } = plan;
  const complete = Boolean(departamento && ciudad && direccion.trim());
  const ready =
    complete && !plan.blocker && (plan.changed || willDiscard) && (!willDiscard || notShipped) && !busy;
  const collects =
    courtesyKind(order) === "warranty" && order.timeline.some((event) => event.note?.includes("envío por cobrar"));
  /** Añadidas con envío propio: su destino se cambia aparte. */
  const separate = addons.filter((child) => !addressChangeBlocker(child));

  async function save() {
    if (!ready) return;
    setBusy(true);
    setError("");
    const body: AddressChangeRequest = {
      departamento,
      ciudad,
      direccion,
      referencia,
      discard: willDiscard,
      notShipped: willDiscard && notShipped,
      expectedGuide: addressStamp(order),
    };
    try {
      const res = await authorizedFetch(`/api/admin/orders/${order.id}/address`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { ok: boolean; error?: string; order?: MoraOrder; warnings?: string[] };
      if (!data.ok || !data.order) {
        if (res.status === 409) {
          // La venta cambió: hay que volver a confirmar.
          setNotShipped(false);
          onStale();
        }
        throw new Error(data.error);
      }
      onSaved(data.order, willDiscard, data.warnings ?? []);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "No se pudo guardar el destino.");
      setBusy(false);
    }
  }

  return (
    <div className="sale-backdrop" role="dialog" aria-modal="true" aria-label={`Editar destino de ${order.orderNumber}`}>
      <div className="sale-sheet">
        <header className="sale-head">
          <div>
            <p className="oe-kicker">Editar destino</p>
            <h2>{order.orderNumber}</h2>
          </div>
          <button type="button" onClick={onClose} disabled={busy} className="sale-close">
            Cerrar
          </button>
        </header>

        <div className="sale-body">
          <div className="sale-card sale-geo">
            <ColombiaFields
              departamento={departamento}
              ciudad={ciudad}
              onDepartamento={(value) => {
                setDepartamento(value);
                setCiudad("");
              }}
              onCiudad={setCiudad}
            />
            <div className="sale-grid">
              <label className="sale-field">
                <span>Dirección</span>
                <input
                  value={direccion}
                  maxLength={200}
                  autoComplete="off"
                  onChange={(event) => setDireccion(event.target.value)}
                />
              </label>
              <label className="sale-field">
                <span>Apto, barrio o indicaciones</span>
                <input
                  value={referencia}
                  maxLength={200}
                  autoComplete="off"
                  onChange={(event) => setReferencia(event.target.value)}
                />
              </label>
            </div>
          </div>

          {plan.blocker ? (
            <p className="sale-error" role="alert">
              {plan.blocker}
            </p>
          ) : null}

          {plan.changed ? (
            <>
              {plan.cityChanged ? <p className="sale-note">El total de la venta no cambia.</p> : null}
              {separate.map((child) => (
                <p key={child.id} className="sale-note oe-ship-warn" role="status">
                  {child.orderNumber}: cambia también su destino.
                </p>
              ))}
            </>
          ) : null}

          {live ? (
            <section className="sale-step">
              <p className="sale-hint">
                Guía actual: {guideRefs(live)} · {guideProviderLabel(live.provider)}
                {live.carrierLabel && live.provider !== "mora" ? ` (${live.carrierLabel})` : ""}
              </p>
              {discard === "optional" || discard === "required" ? (
                <label className="flex items-start gap-2 text-[14px]">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={willDiscard}
                    disabled={discard === "required" || busy}
                    onChange={(event) => setDiscardChoice(event.target.checked)}
                  />
                  <span>Descartar la guía actual y generar una nueva</span>
                </label>
              ) : null}
              {plan.changed && plan.discardNote && !plan.blocker ? (
                <p className="sale-note oe-ship-warn" role="status">
                  {plan.discardNote}
                </p>
              ) : null}
              {willDiscard ? (
                <>
                  <p className="sale-note oe-ship-warn" role="status">
                    {live.provider === "mora"
                      ? `Bota el ${guideRefs(live)}.`
                      : `Anula a mano ${guideRefs(live)} en ${guideProviderLabel(live.provider)}. Desde aquí no se anula.`}
                    {collects ? " Tiene envío por cobrar: si no la anulas, el cliente podría recibir dos cobros." : ""}
                  </p>
                  <label className="mt-3 flex items-start gap-2 text-[14px]">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={notShipped}
                      disabled={busy}
                      onChange={(event) => setNotShipped(event.target.checked)}
                    />
                    <span>Confirmo que el paquete no ha salido</span>
                  </label>
                </>
              ) : discard === "optional" && plan.changed ? (
                <p className="sale-note">
                  {live.provider === "mora"
                    ? "Vuelve a imprimir el rótulo: saldrá con la dirección nueva."
                    : "La guía vigente sigue con la dirección anterior."}
                </p>
              ) : null}
            </section>
          ) : null}
        </div>

        <footer className="sale-foot">
          {error ? (
            <p className="sale-error" role="alert">
              {error}
            </p>
          ) : null}
          <button type="button" className="admin-cta h-11 w-full disabled:opacity-40" disabled={!ready} onClick={() => void save()}>
            {busy ? "Guardando…" : willDiscard ? "Guardar y continuar con la guía" : "Guardar destino"}
          </button>
          {willDiscard ? (
            <p className="sale-note">Al crear la guía le llega el correo al cliente.</p>
          ) : plan.changed ? (
            <p className="sale-note">Al cliente no se le envía correo.</p>
          ) : null}
        </footer>
      </div>
    </div>
  );
}
