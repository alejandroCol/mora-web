"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CART_OFFER_DEFAULT_HOURS,
  CART_OFFER_HOURS,
  CART_OFFER_MAX_HOURS,
  cleanCartOfferHours,
  type AbandonedCart,
  type CartOffer,
  type CartOfferKind,
} from "@/commerce/types";
import { lineUnitPrice } from "@/commerce/lines";
import { commerceLineLabel } from "@/commerce/sizing";
import { formatMoney } from "@/lib/catalog";
import { siteUrl } from "@/lib/site";
import { useAdminAuth } from "./AdminAuth";

type Filter = "all" | "open" | "offered" | "pending" | "followed";
type CartAction = "offer" | "dismiss" | "remind" | "follow";

/** Mismo tope que el servidor: un recordatorio cada 12 h. */
const REMINDER_GAP_MS = 12 * 60 * 60 * 1000;

const FOLLOW_UP_TEMPLATE =
  "¡Hola! 💜 Vimos que estabas a punto de llevarte tu Mora Ring y queríamos saber si podemos ayudarte con algo. ✨ ¿Tienes alguna duda sobre el producto, las tallas o el proceso de compra? ¡Estamos aquí para acompañarte! 🫶🏻";

function ago(at: number) {
  const diff = Math.max(0, Date.now() - at);
  const mins = Math.round(diff / 60_000);
  if (mins < 1) return "ahora";
  if (mins < 60) return `hace ${mins} min`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  return `hace ${days} d`;
}

function validityLabel(hours: number) {
  return hours < 48 ? `${hours} h` : `${hours / 24} días`;
}

/** «vence en 1 d 3 h», «venció hace 2 h» o nada si la oferta no tiene fecha. */
function expiryLabel(offer: CartOffer, now: number) {
  if (!offer.expiresAt) return "";
  if (offer.expiresAt <= now) return `venció ${ago(offer.expiresAt)}`;
  const mins = Math.ceil((offer.expiresAt - now) / 60_000);
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  if (days > 0) return `vence en ${days} d${hours ? ` ${hours} h` : ""}`;
  if (hours > 0) return `vence en ${hours} h`;
  return `vence en ${mins} min`;
}

function contact(cart: AbandonedCart) {
  const name = `${cart.customer.firstName ?? ""} ${cart.customer.lastName ?? ""}`.trim();
  return name || cart.customer.email || cart.customer.phone || "Sin datos aún";
}

function waNumber(cart: AbandonedCart) {
  const phone = (cart.customer.phone ?? "").replace(/\D/g, "");
  if (phone.length < 10) return "";
  return phone.startsWith("57") ? phone : `57${phone}`;
}

function waLink(cart: AbandonedCart) {
  const local = waNumber(cart);
  if (!local) return "";
  const code = cart.offer?.code;
  const text = code
    ? `Hola${cart.customer.firstName ? ` ${cart.customer.firstName}` : ""}, dejamos tu Mora con descuento. Código ${code}. Puedes terminar aquí: ${siteUrl(`/checkout?oferta=${code}`)}`
    : `Hola${cart.customer.firstName ? ` ${cart.customer.firstName}` : ""}, vi que dejaste tu Mora en el checkout. ¿Te ayudo a terminarlo?`;
  return `https://wa.me/${local}?text=${encodeURIComponent(text)}`;
}

function followUpLink(cart: AbandonedCart) {
  const local = waNumber(cart);
  return local ? `https://wa.me/${local}?text=${encodeURIComponent(FOLLOW_UP_TEMPLATE)}` : "";
}

function FollowUpTag({ count }: { count: number }) {
  return (
    <span className="cart-follow-tag">
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      Seguimiento{count > 1 ? ` ×${count}` : ""}
    </span>
  );
}

export function AbandonedCartsModule() {
  const { authorizedFetch } = useAdminAuth();
  const [carts, setCarts] = useState<AbandonedCart[]>([]);
  const [selected, setSelected] = useState<AbandonedCart | null>(null);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [listNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    const res = await authorizedFetch("/api/admin/carts");
    const data = (await res.json()) as { ok: boolean; carts?: AbandonedCart[] };
    if (data.ok) setCarts(data.carts ?? []);
  }, [authorizedFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const stats = useMemo(() => {
    const open = carts.filter((c) => c.status === "open").length;
    const offered = carts.filter((c) => c.status === "offered").length;
    const followed = carts.filter((c) => c.followUp).length;
    const value = carts.reduce((sum, c) => sum + c.subtotal, 0);
    return { open, offered, followed, value, total: carts.length };
  }, [carts]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return carts.filter((cart) => {
      if (filter === "open" && cart.status !== "open") return false;
      if (filter === "offered" && cart.status !== "offered") return false;
      if (filter === "pending" && cart.followUp) return false;
      if (filter === "followed" && !cart.followUp) return false;
      if (!q) return true;
      return (
        contact(cart).toLowerCase().includes(q) ||
        (cart.customer.email ?? "").toLowerCase().includes(q) ||
        (cart.customer.phone ?? "").includes(q)
      );
    });
  }, [carts, filter, query]);

  const selectedFresh = useMemo(
    () => carts.find((cart) => cart.id === selected?.id) ?? selected,
    [carts, selected],
  );

  async function act(
    id: string,
    action: CartAction,
    kind?: CartOfferKind,
    value?: number,
    validHours?: number,
  ) {
    setBusy(true);
    setNote("");
    try {
      const res = await authorizedFetch(`/api/admin/carts/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ action, kind, value, validHours }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        error?: string;
        cart?: AbandonedCart;
        emailed?: boolean;
        checkoutUrl?: string;
      };
      if (!data.ok) throw new Error(data.error);
      if (data.cart) setSelected(data.cart);
      if (action === "offer") {
        const sent = data.emailed ? "Correo enviado." : "Oferta lista. Copia el enlace si no hay correo.";
        setNote(data.checkoutUrl ? `${sent} ${data.checkoutUrl}` : sent);
      }
      if (action === "remind") setNote("Recordatorio enviado.");
      if (action === "follow") setNote("Marcado en seguimiento. Envía el mensaje en WhatsApp.");
      await load();
    } catch (error) {
      setNote(error instanceof Error ? error.message : "No se pudo aplicar.");
    } finally {
      setBusy(false);
    }
  }

  const filters: { id: Filter; label: string }[] = [
    { id: "all", label: "Todos" },
    { id: "open", label: "Sin oferta" },
    { id: "offered", label: "Con oferta" },
    { id: "pending", label: "Sin acompañar" },
    { id: "followed", label: "En seguimiento" },
  ];

  return (
    <div className="ventas-app">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-white/35">Recuperación</p>
          <h1 className="mt-2 font-display text-4xl tracking-[-0.05em] text-[#f4f1ea]">
            Carritos abandonados.
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-6 text-white/45">
            Personas que entraron al checkout y no pagaron. Ofrece descuento o escribe por WhatsApp.
          </p>
        </div>
        <Link
          href="/superadmin/ventas"
          className="h-10 rounded-full bg-white/8 px-4 text-[12px] leading-10 text-white/55"
        >
          Ir a ventas
        </Link>
      </header>

      <div className="ventas-kpis">
        <Kpi label="Activos" value={String(stats.total)} hint={`${stats.followed} en seguimiento`} />
        <Kpi label="Sin oferta" value={String(stats.open)} hint="Listos para contactar" />
        <Kpi label="Con oferta" value={String(stats.offered)} hint="Esperando respuesta" />
        <Kpi label="Valor en carrito" value={formatMoney(stats.value)} hint="Subtotal acumulado" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {filters.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setFilter(item.id)}
            className={`rounded-full px-3 py-1.5 text-[12px] ${
              filter === item.id ? "bg-[#1d1d1f] text-white" : "bg-white/8 text-white/55"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Buscar nombre, correo o teléfono"
        className="h-11 w-full max-w-md rounded-full bg-white/8 px-4 text-[13px] outline-none"
      />

      {filtered.length === 0 ? (
        <p className="rounded-[1.25rem] bg-white px-5 py-8 text-[14px] text-[var(--admin-muted)] shadow-[var(--admin-shadow)]">
          {carts.length === 0
            ? "Aún no hay carritos. Aparecen cuando alguien entra al checkout."
            : "Nada en este filtro."}
        </p>
      ) : (
        <ul className="space-y-2">
          {filtered.map((cart) => (
            <li key={cart.id}>
              <button
                type="button"
                onClick={() => {
                  setSelected(cart);
                  setAmount("");
                  setNote("");
                }}
                className="ventas-row w-full text-left"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="flex flex-wrap items-center gap-2 text-[15px] font-medium">
                      {contact(cart)}
                      {cart.followUp ? <FollowUpTag count={cart.followUp.count} /> : null}
                    </p>
                    <p className="mt-1 text-[13px] text-[var(--admin-muted)]">
                      {cart.customer.email || cart.customer.phone || "Aún sin contacto"}
                    </p>
                    <p className="mt-2 text-[11px] uppercase tracking-[0.08em] text-[var(--admin-muted)]">
                      {cart.status === "offered" ? "Con oferta" : "Abierto"} · {ago(cart.updatedAt)}
                      {cart.reminder ? " · Recordado" : ""}
                      {cart.items.length ? ` · ${cart.items.length} anillo(s)` : ""}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[15px]">{formatMoney(cart.subtotal)}</p>
                    {cart.offer ? (
                      <p className="mt-1 text-[12px] text-[var(--admin-muted)]">
                        {cart.offer.code} −{formatMoney(cart.offer.discountCop)}
                        {cart.offer.expiresAt && cart.offer.expiresAt <= listNow ? " · Venció" : ""}
                      </p>
                    ) : null}
                  </div>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      {selectedFresh ? (
        <CartDrawer
          cart={selectedFresh}
          amount={amount}
          setAmount={setAmount}
          busy={busy}
          note={note}
          onClose={() => setSelected(null)}
          onAct={act}
        />
      ) : null}
    </div>
  );
}

function Kpi({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="ventas-kpi">
      <p className="text-[11px] text-[var(--admin-muted)]">{label}</p>
      <p className="mt-1 text-[22px] font-semibold tracking-[-0.03em]">{value}</p>
      <p className="mt-1 text-[11px] text-[var(--admin-muted)]">{hint}</p>
    </div>
  );
}

function CartDrawer({
  cart,
  amount,
  setAmount,
  busy,
  note,
  onClose,
  onAct,
}: {
  cart: AbandonedCart;
  amount: string;
  setAmount: (value: string) => void;
  busy: boolean;
  note: string;
  onClose: () => void;
  onAct: (
    id: string,
    action: CartAction,
    kind?: CartOfferKind,
    value?: number,
    validHours?: number,
  ) => void;
}) {
  const [presetHours, setPresetHours] = useState<number>(CART_OFFER_DEFAULT_HOURS);
  const [customHours, setCustomHours] = useState("");
  const validHours = customHours ? cleanCartOfferHours(customHours) : presetHours;
  const phone = (cart.customer.phone ?? "").replace(/\D/g, "");
  const reminder = cart.reminder;
  const [now] = useState(() => Date.now());
  const remindedRecently = Boolean(reminder && now - reminder.sentAt < REMINDER_GAP_MS);
  const crmHref = phone ? `/superadmin/crm?c=${phone.startsWith("57") ? phone : `57${phone}`}` : null;
  const followHref = followUpLink(cart);

  return (
    <div className="admin-drawer-backdrop" onClick={onClose}>
      <aside className="admin-drawer" onClick={(event) => event.stopPropagation()}>
        <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--admin-muted)]">
          {cart.status === "offered" ? "Oferta enviada" : "Recuperar venta"}
        </p>
        <h2 className="mt-2 font-display text-3xl tracking-[-0.04em]">{contact(cart)}</h2>
        {cart.followUp ? (
          <div className="mt-2">
            <FollowUpTag count={cart.followUp.count} />
          </div>
        ) : null}
        <p className="mt-2 text-sm text-[var(--admin-muted)]">
          {cart.customer.email || "Sin correo"}
          <br />
          {cart.customer.phone || "Sin teléfono"}
        </p>
        {cart.shipping.ciudad ? (
          <p className="mt-3 text-sm">
            {cart.shipping.direccion}
            <br />
            {cart.shipping.ciudad}
            {cart.shipping.departamento ? ` · ${cart.shipping.departamento}` : ""}
          </p>
        ) : null}

        <ul className="mt-6 space-y-2 text-sm">
          {cart.items.map((item) => {
            return (
              <li key={item.key} className="flex justify-between gap-3">
                <span>{commerceLineLabel(item)}</span>
                <span>{formatMoney(lineUnitPrice(item) * item.qty)}</span>
              </li>
            );
          })}
        </ul>
        <p className="mt-4 text-right text-lg font-medium">{formatMoney(cart.subtotal)}</p>
        {cart.offer ? (
          <p className="mt-1 text-right text-[12px] text-[var(--admin-muted)]">
            {cart.offer.code} · −{formatMoney(cart.offer.discountCop)}
            {expiryLabel(cart.offer, now) ? ` · ${expiryLabel(cart.offer, now)}` : ""}
          </p>
        ) : null}

        <section className="cart-follow" aria-label="Acompañamiento por WhatsApp">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[12px] font-medium">Plantilla de acompañamiento</p>
            <span className="text-[11px] text-[var(--admin-muted)]">WhatsApp</span>
          </div>
          <p className="cart-follow-bubble">{FOLLOW_UP_TEMPLATE}</p>
          {followHref ? (
            <a
              href={followHref}
              target="_blank"
              rel="noreferrer"
              aria-disabled={busy}
              onClick={(event) => {
                if (busy) {
                  event.preventDefault();
                  return;
                }
                void onAct(cart.id, "follow");
              }}
              className="cart-follow-cta"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z"
                />
              </svg>
              {cart.followUp ? "Volver a acompañar" : "Hacer acompañamiento"}
            </a>
          ) : (
            <p className="mt-3 text-[12px] text-[var(--admin-muted)]">
              Sin WhatsApp válido: no se puede enviar el acompañamiento.
            </p>
          )}
          <p className="mt-2 text-[12px] leading-5 text-[var(--admin-muted)]">
            {cart.followUp
              ? `Último acompañamiento ${ago(cart.followUp.sentAt)}${cart.followUp.count > 1 ? ` · ${cart.followUp.count} enviados` : ""}.`
              : "Abre WhatsApp con este mensaje y deja el carrito en seguimiento."}
          </p>
        </section>

        {cart.customer.email ? (
          <div className="mt-6">
            <button
              type="button"
              disabled={busy || remindedRecently}
              onClick={() => void onAct(cart.id, "remind")}
              className="flex h-11 w-full items-center justify-center rounded-full border border-[var(--admin-line)] text-[13px] disabled:opacity-40"
            >
              Enviar recordatorio por correo
            </button>
            <p className="mt-2 text-[12px] leading-5 text-[var(--admin-muted)]">
              {reminder
                ? `Último recordatorio ${ago(reminder.sentAt)}${reminder.count > 1 ? ` · ${reminder.count} enviados` : ""}.${remindedRecently ? " Puedes enviar otro 12 h después." : ""}`
                : "Correo amable, sin descuento, con su pedido y un botón para retomarlo."}
            </p>
          </div>
        ) : null}

        <p className="mt-6 text-[13px] leading-6 text-[var(--admin-muted)]">
          El descuento se aplica si vuelven con el código. Puedes copiar el enlace del checkout tras
          crear la oferta.
        </p>

        <p className="mt-5 text-[12px] text-[var(--admin-muted)]">Vigencia del código</p>
        <div className="mt-2 grid grid-cols-5 gap-1 rounded-full bg-[var(--admin-field)] p-1">
          {CART_OFFER_HOURS.map((hours) => {
            const on = !customHours && presetHours === hours;
            return (
              <button
                key={hours}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  setPresetHours(hours);
                  setCustomHours("");
                }}
                className={`h-9 rounded-full text-[12px] ${
                  on ? "bg-white font-medium shadow-sm" : "text-[var(--admin-muted)]"
                }`}
              >
                {validityLabel(hours)}
              </button>
            );
          })}
        </div>
        <label className="mt-2 flex items-center gap-2 text-[12px] text-[var(--admin-muted)]">
          <span className="shrink-0">Otra vigencia</span>
          <input
            value={customHours}
            onChange={(event) =>
              setCustomHours(event.target.value.replace(/\D/g, "").replace(/^0+/, "").slice(0, 3))
            }
            inputMode="numeric"
            placeholder="Horas"
            aria-label="Vigencia en horas"
            className="h-9 w-24 rounded-2xl bg-[var(--admin-field)] px-3 text-[13px] text-[var(--admin-ink,inherit)] outline-none"
          />
          <span>horas</span>
        </label>
        <p className="mt-2 text-[12px] leading-5 text-[var(--admin-muted)]">
          {customHours && Number(customHours) > CART_OFFER_MAX_HOURS
            ? `Máximo ${CART_OFFER_MAX_HOURS} horas (30 días): se guardará con ese tope.`
            : `El código vale ${validHours} h desde que lo envías. El correo muestra cuánto falta y al vencer deja de aplicar.`}
        </p>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void onAct(cart.id, "offer", "percent", 10, validHours)}
            className="admin-cta h-11 disabled:opacity-40"
          >
            Oferta 10%
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onAct(cart.id, "offer", "percent", 15, validHours)}
            className="admin-cta h-11 disabled:opacity-40"
          >
            Oferta 15%
          </button>
        </div>
        <div className="mt-3 flex gap-2">
          <input
            value={amount}
            onChange={(event) => setAmount(event.target.value.replace(/\D/g, ""))}
            placeholder="Descuento en COP"
            className="h-11 flex-1 rounded-2xl bg-[var(--admin-field)] px-3 text-sm outline-none"
          />
          <button
            type="button"
            disabled={busy || !amount}
            onClick={() => void onAct(cart.id, "offer", "amount", Number(amount), validHours)}
            className="admin-cta h-11 shrink-0 px-4 disabled:opacity-40"
          >
            Aplicar
          </button>
        </div>
        {waLink(cart) ? (
          <a
            href={waLink(cart)}
            target="_blank"
            rel="noreferrer"
            className="mt-3 flex h-11 items-center justify-center rounded-full border border-[var(--admin-line)] text-[13px]"
          >
            {cart.offer ? "Enviar código por WhatsApp" : "WhatsApp"}
          </a>
        ) : null}
        {crmHref ? (
          <Link
            href={crmHref}
            className="mt-2 flex h-11 items-center justify-center rounded-full bg-[var(--admin-field)] text-[13px]"
          >
            Abrir en CRM
          </Link>
        ) : null}
        <button
          type="button"
          disabled={busy}
          onClick={() => void onAct(cart.id, "dismiss")}
          className="mt-2 h-11 w-full rounded-full text-[13px] text-[var(--admin-danger)] hover:bg-red-50"
        >
          Archivar
        </button>
        {note ? <p className="mt-4 break-all text-[12px] leading-5 text-[var(--admin-muted)]">{note}</p> : null}
      </aside>
    </div>
  );
}
