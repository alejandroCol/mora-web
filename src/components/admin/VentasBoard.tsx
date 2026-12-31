"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ORDER_CHANNEL_LABEL,
  ORDER_STATUS_LABEL,
  PAYMENT_METHOD_LABEL,
} from "@/commerce/labels";
import type {
  CommerceSettings,
  MoraOrder,
  OrderStatus,
  RefundPreview,
  ShippingQuoteOption,
} from "@/commerce/types";
import {
  addressChangeBlocker,
  guideProviderLabel,
  guideRefs,
  liveGuide,
  UNATTACHED_GUIDE_MARK,
  unattachedGuides,
} from "@/commerce/addressChange";
import { courtesyKind, courtesyLabel } from "@/commerce/courtesy";
import { UNCERTAIN_GUIDE_MARK } from "@/commerce/guideFallback";
import { giftReceiptRingName, giftReceiptRings, type GiftReceiptRing } from "@/commerce/giftReceipt";
import { isAccessoryLine } from "@/commerce/lines";
import { cancelNeedsRefund } from "@/commerce/orderMachine";
import { isExactOrderNumber, matchesOrderQuery } from "@/commerce/orderSearch";
import { isPrivilegedRole } from "@/commerce/roles";
import { voidSizerGuideAdvice, voidsSizerGuide } from "@/commerce/shipReclass";
import { commerceLineLabel, isSizePending, orderHasSizer, orderNeedsSize } from "@/commerce/sizing";
import {
  awaitsDispatch,
  correctedMeterTraveling,
  enCaminoHasGuide,
  enCaminoTarget,
  guideKindFor,
  isLocalDelivery,
  isLocalLeg,
  localCityName,
  orderStatusLabel,
  ringsGuideId,
  ringsTrackingNumber,
  sizerPending,
  sizerSent,
  trackedKind,
} from "@/commerce/shipments";
import { orderJourney } from "@/commerce/orderJourney";
import { orderGuides, type LegGuide } from "@/commerce/tracking";
import { canFollowUp, followUpPreview } from "@/commerce/followUp";
import {
  isSplitPackage,
  packageItems,
  packageRingUnits,
  planSplit,
  projectPackage,
  rejoinBlocker,
  splitBlocker,
  type PackageSelection,
} from "@/commerce/splitPackage";
import { canAlistar, canMarkEnCurso, daysSince, hasGuide, showsGuideTag } from "@/commerce/orderTags";
import { payLinkPath } from "@/commerce/manualSale";
import { ORDER_NOTES_MAX } from "@/commerce/orderNotes";
import { formatMoney, isModelId, products, type ModelId } from "@/lib/catalog";
import { copyDeferred } from "@/lib/copyDeferred";
import { useAdminAuth } from "./AdminAuth";
import { BACKORDER_LABEL, canManageBackorders, hasBackorder, NO_STOCK_CODE, noStockQuestion } from "@/commerce/backorder";
import type { GiftRecord } from "@/commerce/gifts";
import { GiftForm } from "./GiftForm";
import { GiftsPanel } from "./GiftsPanel";
import { ManualSaleForm } from "./ManualSaleForm";
import { OrderEditDialog } from "./OrderEditDialog";
import { AddressDialog } from "./AddressDialog";
import { ExtraGuidesCard, ExtraGuideSheet } from "./ExtraGuides";
import {
  addonDescendants,
  addonLagsParent,
  addonListVisibility,
  addonOwnNotes,
  addonPackageItems,
  addonPlaceLabel,
  addonRoot,
  addonRootNumber,
  refundDue,
  ridesWithParent,
} from "@/commerce/addonSale";
import { orderCarrierLabel } from "@/commerce/orderCarrier";
import { orderEditBlocker } from "@/commerce/orderEdit";

type Tab = "pipeline" | "awaiting_payment" | "delivered" | "followup" | "cancelled" | "all" | "gifts";

type FollowUpAction = "whatsapp" | "resend" | "manual" | "clear";

type SortOrder = "newest" | "oldest" | "alistados" | "sin_alistar" | "number_desc" | "number_asc";
type DateRange = "all" | "today" | "week" | "older";
type FollowStatus = "all" | "delivered" | "in_transit";

/** Cuántas tarjetas pinta una vista de lista antes de «Ver más». */
const PAGE_SIZE = 60;

const SORT_ORDERS: { id: SortOrder; label: string }[] = [
  { id: "newest", label: "Más recientes" },
  { id: "oldest", label: "Más antiguos" },
  { id: "alistados", label: "Alistados primero" },
  { id: "sin_alistar", label: "Sin alistar primero" },
  { id: "number_desc", label: "Número: mayor a menor" },
  { id: "number_asc", label: "Número: menor a mayor" },
];

/** Valor del filtro para las ventas sin transportadora; "" es «Todas». */
const NO_CARRIER = "__none";

/** Líneas de artículos que muestra la tarjeta antes de «+N más». */
const CARD_ITEM_LINES = 4;

const DATE_RANGES: { id: DateRange; label: string }[] = [
  { id: "all", label: "Cualquier fecha" },
  { id: "today", label: "Hoy" },
  { id: "week", label: "Últimos 7 días" },
  { id: "older", label: "Hace más de 7 días" },
];

const FOLLOW_STATUSES: { id: FollowStatus; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "delivered", label: "Entregados" },
  { id: "in_transit", label: "En camino" },
];

/** Fecha que importa en cada vista: la entrega para el seguimiento, la creación en general. */
function orderDate(order: MoraOrder, tab: Tab) {
  if (tab === "followup") return order.deliveredAt ?? order.dispatchedAt ?? order.updatedAt;
  if (tab === "delivered") return order.deliveredAt ?? order.updatedAt;
  if (tab === "cancelled") return order.cancelledAt ?? order.updatedAt;
  return order.createdAt;
}

/** «Por despachar»: recién creado o con la talla recién puesta va de primero. */
function readySince(order: MoraOrder) {
  return Math.max(order.createdAt, ...order.items.map((item) => item.sizedAt ?? 0));
}

function orderDateLabel(order: MoraOrder, tab: Tab) {
  const when = ago(orderDate(order, tab));
  if (tab === "followup") return `${order.status === "delivered" ? "Entregado" : "Salió"} ${when}`;
  if (tab === "delivered") return `Entregado ${when}`;
  if (tab === "cancelled") return `Cancelado ${when}`;
  return `Creado ${when}`;
}

/** Fecha por la que se ordena cada columna de la pipeline, como se lee en la tarjeta. */
function pipelineDateLabel(order: MoraOrder, column: string) {
  if (column !== "ready") return `Creado ${ago(order.createdAt)}`;
  const at = readySince(order);
  return `${at > order.createdAt ? "Talla puesta" : "Creado"} ${ago(at)}`;
}

/** `MORA-1305` → 1305. Garantías y añadidos salen del mismo consecutivo, sin sufijos. */
function orderSeq(order: MoraOrder) {
  return Number(order.orderNumber.match(/\d+/)?.[0] ?? 0);
}

/** Orden de la lista y de cada columna; entre iguales por alistado, la fecha más reciente va primero. */
function compareOrders(
  sort: SortOrder,
  dateOf: (order: MoraOrder) => number,
  ordersById: Map<string, MoraOrder>,
) {
  // La venta que va en el envío de otra se alista con su original.
  const alistarOf = (order: MoraOrder) =>
    ridesWithParent(order)
      ? (ordersById.get(order.meta?.addonOf?.orderId ?? "") ?? order).alistar
      : order.alistar;
  return (a: MoraOrder, b: MoraOrder) => {
    if (sort === "oldest") return dateOf(a) - dateOf(b);
    if (sort === "number_desc") return orderSeq(b) - orderSeq(a);
    if (sort === "number_asc") return orderSeq(a) - orderSeq(b);
    const packed = Number(Boolean(alistarOf(b))) - Number(Boolean(alistarOf(a)));
    const byPacked = sort === "alistados" ? packed : sort === "sin_alistar" ? -packed : 0;
    return byPacked || dateOf(b) - dateOf(a);
  };
}

function inRange(at: number, range: DateRange) {
  if (range === "all") return true;
  const days = daysSince(at);
  if (range === "today") return days === 0;
  if (range === "week") return days <= 7;
  return days > 7;
}

/** Acciones que piden confirmación antes de tocar el pedido. */
type AskKind = "deliver" | "cancel" | "refund";

type AuthorizedFetch = (input: RequestInfo, init?: RequestInit) => Promise<Response>;

/** Va en camino o entregado y nadie le ha hecho seguimiento. El paquete aparte no es otra venta. */
function needsFollowUp(order: MoraOrder) {
  return canFollowUp(order) && !order.followUp && !order.meta?.splitFrom;
}

/** El paquete aparte no tiene cobro propio: su estado no habla de plata. */
function statusLabel(order: MoraOrder) {
  return order.meta?.splitFrom && order.status === "paid" ? "Por despachar" : orderStatusLabel(order);
}

/** Lo que va en la caja de este pedido. Si la división no cuadra, se ve todo y el porqué. */
function boxContents(order: MoraOrder) {
  try {
    return { items: packageItems(order), error: "" };
  } catch (error) {
    return { items: order.items, error: error instanceof Error ? error.message : "Revisa los paquetes." };
  }
}

const BACKORDER_WARNING = "Ojo: lleva una talla reservada (sin stock). ";

/** La guía de anillos que se va a crear incluye una talla reservada. */
function guideHasBackorder(order: MoraOrder, units?: PackageSelection[]) {
  return hasBackorder(units ? units.flatMap(({ index }) => order.items[index] ?? []) : boxContents(order).items);
}

function BackorderNotice() {
  return <p className="mt-3 rounded-2xl bg-amber-50 px-4 py-3 text-[13px] leading-5 text-amber-900">{BACKORDER_WARNING}</p>;
}

/** Piezas de un paquete aparte, leídas de las líneas del pedido original. */
function splitUnitLabels(order: MoraOrder, units: { index: number; qty: number }[]) {
  return units.flatMap(({ index, qty }) =>
    order.items[index] ? [commerceLineLabel({ ...order.items[index], qty })] : [],
  );
}

/** Se puede elegir qué anillos van en esta guía. */
function canChoosePackage(order: MoraOrder) {
  try {
    return guideKindFor(order) === "rings" && !splitBlocker(order);
  } catch {
    return false;
  }
}

/** Qué sale en esta guía y qué queda pendiente; null si va todo. */
function splitSummary(order: MoraOrder, units?: PackageSelection[]) {
  if (!units) return null;
  try {
    const pending = splitUnitLabels(order, planSplit(order, units));
    if (!pending.length) return null;
    return { going: packageItems(projectPackage(order, units)).map((item) => commerceLineLabel(item)), pending };
  } catch {
    return null;
  }
}

function canRejoin(parent: MoraOrder, child: MoraOrder) {
  return rejoinBlocker(parent, child, Date.now()) === null;
}

/** Crear una guía encadena varias llamadas a Heka o Dropi; más que esto ya no es una espera normal. */
const GUIDE_WAIT_MS = 90_000;
/** Sin respuesta, se revisa el pedido por si la guía igual quedó (el servidor sigue aunque el celular se corte). */
const GUIDE_CHECK_EVERY_MS = 5_000;
const GUIDE_CHECKS = 12;

function legGuideId(order: MoraOrder, kind: "sizer" | "rings") {
  return kind === "sizer" ? order.shipments?.sizer?.hekaGuideId?.trim() || "" : ringsGuideId(order);
}

/** Quién paga el flete de una garantía: Mora, o el cliente con el envío por cobrar. */
type Freight = "mora" | "customer";

type GuideQuote = {
  kind: "sizer" | "rings";
  options: ShippingQuoteOption[];
  suggested: string;
  origin: string;
  sandbox: boolean;
  provider?: "heka" | "dropi" | "mora";
  /** Dropi no dio precio (su motivo): las opciones son de Heka. */
  fallbackReason?: string;
  /** Dónde puede haber ya una guía de este envío sin confirmar. */
  unconfirmed?: string;
  /** Envío por cobrar con Dropi: lo que el cliente paga además del flete. */
  collectExtraCop?: number;
};

type PipelineColumn = "ready" | "transit";

const PIPELINE: { id: PipelineColumn; hint: string }[] = [
  { id: "ready", hint: "Pagados o con la talla ya elegida, listos para salir" },
  { id: "transit", hint: "Medidor o anillos en transporte" },
];

/** Con medidor: en cuanto llega la talla, el pedido vuelve a «Por despachar» (faltan los anillos). */
function pipelineColumn(order: MoraOrder): PipelineColumn | null {
  if (awaitsDispatch(order)) return "ready";
  if (order.status === "sizer_transit" || order.status === "in_transit") return "transit";
  return null;
}

function ago(at: number) {
  const diff = Math.max(0, Date.now() - at);
  const hours = Math.round(diff / 3_600_000);
  if (hours < 1) return "hace minutos";
  if (hours < 48) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  return `hace ${days} d`;
}

function guideNumberFor(order: MoraOrder, kind: "sizer" | "rings", typed = "") {
  const sizer = order.shipments?.sizer?.trackingNumber?.trim() || "";
  const rings = order.shipments?.rings?.trackingNumber?.trim() || "";
  const manual = typed.trim();
  if (kind === "sizer") {
    if (sizer) return sizer;
    if (manual && manual !== rings) return manual;
    return "";
  }
  if (rings) return rings;
  if (manual && manual !== sizer) return manual;
  return ringsTrackingNumber(order);
}

/** Guía que ya existe para el tramo que toca marcar; vacío si no hay (no arrastrar la del medidor). */
function pendingGuideFor(order: MoraOrder) {
  const target = enCaminoTarget(order);
  return target ? guideNumberFor(order, target.kind) : "";
}

/** Ruedita dentro del botón mientras corre su acción. */
function Spin({ on }: { on: boolean }) {
  return on ? <span className="btn-spin" aria-hidden /> : null;
}

function CheckGlyph() {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 12.5l4.5 4.5L19 7" />
    </svg>
  );
}

function TruckGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M2 6.5h11v10H2zM13 10h4.5l3.5 3.5v3H13z" />
      <circle cx="6.5" cy="17.5" r="1.8" />
      <circle cx="17" cy="17.5" r="1.8" />
    </svg>
  );
}

function CloseGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

function formatWhen(at: number) {
  return new Intl.DateTimeFormat("es-CO", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(at);
}

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** «24 dic 10:34 pm» en hora de Colombia; con el año solo si no es el actual. */
function formatUpdated(at: number) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  const read = (time: number) =>
    Object.fromEntries(parts.formatToParts(time).map((part) => [part.type, part.value]));
  const date = read(at);
  const year = date.year === read(Date.now()).year ? "" : ` ${date.year}`;
  return `${date.day} ${MONTHS[Number(date.month) - 1]}${year} ${date.hour}:${date.minute} ${date.dayPeriod.toLowerCase()}`;
}

/** Espera máxima al pedir la guía o el rótulo. */
const GUIDE_TIMEOUT_MS = 40_000;

export function VentasBoard() {
  const { authorizedFetch, me, can } = useAdminAuth();
  const canRefund = me ? isPrivilegedRole(me.role) : false;
  const router = useRouter();
  // `?pedido=<id>` (p. ej. desde el chat del CRM) abre ese pedido aunque no esté en la vista.
  const wanted = useSearchParams().get("pedido");
  const [orders, setOrders] = useState<MoraOrder[]>([]);
  /** El listado llegó bien al menos una vez: solo entonces «vacío» quiere decir vacío. */
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  /** Ingresos históricos (ventas cobradas): no depende de los filtros. */
  const [revenue, setRevenue] = useState<number | null>(null);
  const [selected, setSelected] = useState<MoraOrder | null>(null);
  const [manual, setManual] = useState(false);
  const [gifts, setGifts] = useState<GiftRecord[] | null>(null);
  const [giftOpen, setGiftOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<Tab>("pipeline");
  const [sort, setSort] = useState<SortOrder>("newest");
  const [carrierFilter, setCarrierFilter] = useState("");
  /** Nombre de la opción elegida, para conservarla aunque se quede sin ventas. */
  const [carrierFilterLabel, setCarrierFilterLabel] = useState("");
  const [dateRange, setDateRange] = useState<DateRange>("all");
  const [followStatus, setFollowStatus] = useState<FollowStatus>("all");
  const [tracking, setTracking] = useState("");
  const [busy, setBusy] = useState("");
  const [hekaError, setHekaError] = useState("");
  const [sandbox, setSandbox] = useState(false);
  /** Guías que se están abriendo: solo bloquean su propio botón. */
  const [opening, setOpening] = useState<string[]>([]);
  /** El navegador bloqueó la pestaña de la guía: se ofrece como enlace. */
  const [guideLink, setGuideLink] = useState<{ orderId: string; url: string; extra?: string } | null>(null);
  /** Venta a la que se le está creando una guía extra. */
  const [extraGuiding, setExtraGuiding] = useState<MoraOrder | null>(null);
  const [picker, setPicker] = useState<{
    order: MoraOrder;
    quote: GuideQuote;
    freight?: Freight;
    units?: PackageSelection[];
  } | null>(null);
  /** Pedido con dos o más anillos: antes de cotizar se elige cuáles van. */
  const [packageAsk, setPackageAsk] = useState<MoraOrder | null>(null);
  /** Avisos del cambio de destino (paquetes que siguen con la dirección anterior). */
  const [addressWarnings, setAddressWarnings] = useState<string[]>([]);
  const [freightAsk, setFreightAsk] = useState<MoraOrder | null>(null);
  /** Aviso neutro de la guía que se crea con la ventana de transportadora ya cerrada. */
  const [guideNote, setGuideNote] = useState("");
  /** Cerró la ventana mientras se creaba: al terminar no se le vuelve a abrir la venta. */
  const pickerLeft = useRef(false);
  const [settings, setSettings] = useState<CommerceSettings | null>(null);
  const [followError, setFollowError] = useState("");
  const [ask, setAsk] = useState<{ kind: AskKind; order: MoraOrder } | null>(null);
  const [sure, setSure] = useState<{
    kicker: string;
    title: string;
    body: string;
    confirmLabel: string;
    danger?: boolean;
    run: () => Promise<void>;
  } | null>(null);
  /** Founder: la talla pedida no tiene stock y puede dejarla reservada. */
  const [reserveAsk, setReserveAsk] = useState<{
    order: MoraOrder;
    sizes: { index: number; size: number }[];
    title: string;
  } | null>(null);
  const [editing, setEditing] = useState<MoraOrder | null>(null);
  const [addressing, setAddressing] = useState<MoraOrder | null>(null);
  const [warrantyPick, setWarrantyPick] = useState<MoraOrder | null>(null);

  /** La respuesta del servidor entra a la lista ya, sin esperar la recarga. */
  const putOrder = useCallback((order: MoraOrder) => {
    setOrders((list) => list.map((item) => (item.id === order.id ? order : item)));
    setSelected((current) => (current?.id === order.id ? order : current));
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await authorizedFetch("/api/admin/orders");
      const data = (await res.json()) as { ok: boolean; orders?: MoraOrder[]; revenue?: number | null };
      if (!data.ok) return setLoadFailed(true);
      setOrders(data.orders ?? []);
      setRevenue(typeof data.revenue === "number" ? data.revenue : null);
      setLoaded(true);
      setLoadFailed(false);
    } catch {
      // Lo ya visible se queda; el aviso ofrece reintentar.
      setLoadFailed(true);
    }
  }, [authorizedFetch]);

  const loadGifts = useCallback(async () => {
    const res = await authorizedFetch("/api/admin/gifts");
    const data = (await res.json()) as { ok: boolean; gifts?: GiftRecord[] };
    if (data.ok) setGifts(data.gifts ?? []);
  }, [authorizedFetch]);

  async function voidGift(gift: GiftRecord) {
    const res = await authorizedFetch(`/api/admin/gifts/${gift.id}`, { method: "DELETE" });
    const data = (await res.json()) as { ok: boolean; error?: string };
    if (!data.ok) throw new Error(data.error || "No se pudo anular el regalo.");
    await loadGifts();
  }

  useEffect(() => {
    void load();
    void loadGifts().catch(() => undefined);
    void authorizedFetch("/api/admin/settings")
      .then((res) => res.json())
      .then((data: { ok?: boolean; settings?: CommerceSettings }) => {
        if (data.ok && data.settings) {
          setSettings(data.settings);
          setSandbox(data.settings.hekaSandbox === true);
        }
      })
      .catch(() => undefined);
  }, [authorizedFetch, load, loadGifts]);

  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void authorizedFetch(`/api/admin/orders/${encodeURIComponent(wanted)}`)
      .then((res) => res.json())
      .then((data: { ok?: boolean; order?: MoraOrder }) => {
        if (!live || !data.ok || !data.order) return;
        setSelected(data.order);
        setTracking(pendingGuideFor(data.order));
        setHekaError("");
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [authorizedFetch, wanted]);

  async function setProduction(on: boolean) {
    if (!settings) return;
    const next = { ...settings, hekaSandbox: !on };
    setSettings(next);
    setSandbox(next.hekaSandbox);
    await authorizedFetch("/api/admin/settings", {
      method: "PUT",
      body: JSON.stringify(next),
    });
  }

  async function viewGuide(
    order: MoraOrder,
    leg?: "sizer" | "rings",
    extra?: string,
    report: (message: string) => void = setHekaError,
  ) {
    const key = `${order.id}:view:${extra ?? leg ?? "rings"}`;
    // La pestaña se abre ya, dentro del clic; la guía llega después.
    const win = window.open("about:blank", "_blank");
    if (win) win.opener = null;
    setOpening((list) => [...list, key]);
    setHekaError("");
    if (guideLink) URL.revokeObjectURL(guideLink.url);
    setGuideLink(null);
    const signal = AbortSignal.timeout(GUIDE_TIMEOUT_MS);
    try {
      const res = await authorizedFetch(
        `/api/admin/orders/${order.id}/heka/label${extra ? `?extra=${extra}` : leg ? `?leg=${leg}` : ""}`,
        { signal },
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "No se pudo abrir la guía.");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      if (win && !win.closed) {
        win.location.replace(url);
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else {
        setGuideLink({ orderId: order.id, url, extra });
      }
    } catch (error) {
      win?.close();
      report(
        signal.aborted
          ? "La guía tardó demasiado en responder. Intenta de nuevo."
          : error instanceof Error
            ? error.message
            : "No se pudo abrir la guía.",
      );
    } finally {
      setOpening((list) => list.filter((item) => item !== key));
    }
  }

  const ordersById = useMemo(() => new Map(orders.map((order) => [order.id, order])), [orders]);
  /**
   * Las ventas con tarjeta propia: una añadidura que ya no pide nada se ve dentro de la principal.
   * De aquí salen contadores, pestañas, columnas, filtros y opciones; el detalle usa todas.
   */
  const listed = useMemo(
    () => orders.filter((order) => addonListVisibility(order, ordersById) !== "inside"),
    [orders, ordersById],
  );

  const stats = useMemo(() => {
    const paid = listed.filter((o) => pipelineColumn(o) === "ready").length;
    const transit = listed.filter((o) => pipelineColumn(o) === "transit").length;
    const awaiting = listed.filter((o) => o.status === "awaiting_payment").length;
    const needsSize = listed.filter((o) => o.status === "paid" && orderNeedsSize(o.items)).length;
    const followUp = listed.filter(needsFollowUp).length;
    const refunds = listed.filter(refundDue).length;
    return { paid, transit, awaiting, needsSize, followUp, refunds };
  }, [listed]);

  /** Con texto en el buscador se busca en todos los pedidos, sin importar pestaña ni filtros. */
  const searching = tab !== "gifts" && query.trim() !== "";
  const view: Tab = searching ? "all" : tab;
  /** El filtro por fecha no aplica a las columnas de «Por despachar». */
  const datable = view !== "pipeline" && view !== "gifts";

  const carriers = useMemo(
    () =>
      new Map(
        orders.map((order) => [
          order.id,
          orderCarrierLabel(order, ordersById.get(order.meta?.addonOf?.orderId ?? "")),
        ]),
      ),
    [orders, ordersById],
  );
  /** Sin distinguir mayúsculas: cada transportadora aparece una vez. */
  const carrierOptions = useMemo(() => {
    const options = new Map<string, string>();
    for (const order of listed) {
      const label = carriers.get(order.id);
      if (label && !options.has(label.toLocaleLowerCase("es"))) options.set(label.toLocaleLowerCase("es"), label);
    }
    if (carrierFilter && carrierFilter !== NO_CARRIER && !options.has(carrierFilter)) {
      options.set(carrierFilter, carrierFilterLabel);
    }
    return [...options].sort((a, b) => a[1].localeCompare(b[1], "es"));
  }, [listed, carriers, carrierFilter, carrierFilterLabel]);
  /** Todas las añadiduras de cada venta, también las hechas sobre otra añadidura. */
  const addonsByParent = useMemo(() => addonDescendants(orders), [orders]);

  const filtered = useMemo(() => {
    // La venta y las añadiduras que solo se ven dentro de ella: buscarlas la encuentra.
    const withHidden = (order: MoraOrder) => [
      order,
      ...(addonsByParent.get(order.id) ?? []).filter((child) => addonListVisibility(child, ordersById) === "inside"),
    ];
    const list = listed.filter((order) => {
      if (searching) return withHidden(order).some((item) => matchesOrderQuery(item, query));
      if (view === "pipeline" && !["paid", "sizer_transit", "in_transit"].includes(order.status)) return false;
      if (view === "awaiting_payment" && order.status !== "awaiting_payment") return false;
      if (view === "delivered" && order.status !== "delivered") return false;
      if (view === "followup" && !needsFollowUp(order)) return false;
      if (view === "cancelled" && order.status !== "cancelled") return false;
      if (view === "followup" && followStatus !== "all" && order.status !== followStatus) return false;
      if (carrierFilter) {
        const key = carriers.get(order.id)?.toLocaleLowerCase("es") || NO_CARRIER;
        if (key !== carrierFilter) return false;
      }
      return !datable || inRange(orderDate(order, view), dateRange);
    });
    // Las columnas se ordenan al pintarlas, cada una con su fecha.
    if (!datable) return list;
    // Quien escribe el número de un pedido lo quiere de primero, antes que las coincidencias parciales.
    const exact = (order: MoraOrder) =>
      Number(searching && withHidden(order).some((item) => isExactOrderNumber(item, query)));
    const compare = compareOrders(sort, (order) => orderDate(order, view), ordersById);
    return list.sort((a, b) => exact(b) - exact(a) || compare(a, b));
  }, [
    listed,
    addonsByParent,
    query,
    searching,
    view,
    datable,
    sort,
    dateRange,
    followStatus,
    carrierFilter,
    carriers,
    ordersById,
  ]);

  // Cambiar de pestaña, búsqueda o filtros vuelve a la primera tanda.
  const pageKey = [tab, query.trim(), sort, dateRange, followStatus, carrierFilter].join("|");
  const [page, setPage] = useState({ key: pageKey, size: PAGE_SIZE });
  if (page.key !== pageKey) setPage({ key: pageKey, size: PAGE_SIZE });

  // La respuesta de una acción puede ser más nueva que la lista mientras recarga.
  const selectedFresh = useMemo(() => {
    if (!selected) return null;
    const listed = orders.find((o) => o.id === selected.id);
    return listed && listed.updatedAt > selected.updatedAt ? listed : selected;
  }, [orders, selected]);

  async function followUp(order: MoraOrder, action: FollowUpAction) {
    setBusy(`${order.id}:follow:${action}`);
    setFollowError("");
    try {
      const res = await authorizedFetch(`/api/admin/orders/${order.id}/follow-up`, {
        method: action === "clear" ? "DELETE" : "POST",
        body:
          action === "clear"
            ? undefined
            : JSON.stringify({ mode: action === "manual" ? "manual" : "whatsapp", force: action === "resend" }),
      });
      const data = (await res.json()) as { ok: boolean; error?: string; order?: MoraOrder };
      if (!data.ok || !data.order) {
        // 409: otra persona ya le hizo seguimiento; la recarga trae su etiqueta.
        if (res.status === 409) void load();
        throw new Error(data.error);
      }
      putOrder(data.order);
      void load();
    } catch (error) {
      setFollowError(
        error instanceof Error && error.message ? error.message : "No se pudo hacer el seguimiento.",
      );
    } finally {
      setBusy("");
    }
  }

  /** Observación interna. Lanza el error para que la tarjeta lo muestre junto al campo. */
  async function saveNotes(order: MoraOrder, notes: string) {
    const res = await authorizedFetch(`/api/admin/orders/${order.id}/notes`, {
      method: "PATCH",
      body: JSON.stringify({ notes }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; order?: MoraOrder };
    if (!data.ok || !data.order) throw new Error(data.error || "No se pudo guardar la observación.");
    putOrder(data.order);
  }

  async function setTag(order: MoraOrder, tag: "alistar" | "en_curso", on: boolean) {
    setBusy(`${order.id}:${tag}`);
    setHekaError("");
    try {
      const res = await authorizedFetch(
        `/api/admin/orders/${order.id}/tags${on ? "" : `?tag=${tag}`}`,
        { method: on ? "POST" : "DELETE", body: on ? JSON.stringify({ tag }) : undefined },
      );
      const data = (await res.json()) as { ok: boolean; error?: string; order?: MoraOrder };
      if (!data.ok || !data.order) throw new Error(data.error);
      putOrder(data.order);
      void load();
    } catch (error) {
      setHekaError(error instanceof Error && error.message ? error.message : "No se pudo cambiar la etiqueta.");
    } finally {
      setBusy("");
    }
  }

  /** Cotiza el envío y abre la elección de transportadora; la guía se crea al confirmar. */
  async function pickCarrier(order: MoraOrder, freight?: Freight, units?: PackageSelection[]) {
    setBusy(`${order.id}:heka:create`);
    setHekaError("");
    try {
      const res = await authorizedFetch(`/api/admin/orders/${order.id}/heka`, {
        method: "POST",
        body: JSON.stringify({ action: "quote", freight, units }),
      });
      const data = (await res.json()) as { ok: boolean; error?: string; quote?: GuideQuote };
      if (!data.ok || !data.quote) throw new Error(data.error);
      setPicker({ order, quote: data.quote, freight, units });
      return "";
    } catch (error) {
      const message = error instanceof Error && error.message ? error.message : "No se pudo cotizar el envío.";
      setHekaError(message);
      return message;
    } finally {
      setBusy("");
    }
  }

  async function refreshHeka(order: MoraOrder) {
    setBusy(`${order.id}:heka:refresh`);
    setHekaError("");
    try {
      const res = await authorizedFetch(`/api/admin/orders/${order.id}/heka`, {
        method: "POST",
        body: JSON.stringify({ action: "refresh" }),
      });
      const data = (await res.json()) as { ok: boolean; error?: string; order?: MoraOrder };
      if (!data.ok) throw new Error(data.error);
      setSelected(data.order ?? null);
      if (data.order) setTracking(pendingGuideFor(data.order));
      await load();
    } catch (error) {
      setHekaError(error instanceof Error ? error.message : "No se pudo consultar la guía.");
    } finally {
      setBusy("");
    }
  }

  /** Revisa el pedido hasta ver una guía nueva en ese tramo. */
  async function waitForGuide(orderId: string, kind: "sizer" | "rings", before: string) {
    for (let check = 0; check < GUIDE_CHECKS; check += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, GUIDE_CHECK_EVERY_MS));
      try {
        const res = await authorizedFetch(`/api/admin/orders/${encodeURIComponent(orderId)}`);
        const data = (await res.json()) as { ok?: boolean; order?: MoraOrder };
        if (data.ok && data.order && legGuideId(data.order, kind) && legGuideId(data.order, kind) !== before) {
          return data.order;
        }
      } catch {
        // Sin red todavía: la siguiente vuelta lo intenta otra vez.
      }
    }
    return null;
  }

  /**
   * Crea la guía. El botón de crear queda bloqueado en toda la página hasta saber cómo terminó,
   * así que cerrar la ventana no arriesga una segunda guía (cada una se cobra).
   */
  async function createGuide(
    order: MoraOrder,
    kind: "sizer" | "rings",
    choice: {
      carrier: string;
      pickup: boolean;
      freight?: Freight;
      units?: PackageSelection[];
      provider?: "heka";
    },
  ) {
    const before = legGuideId(order, kind);
    pickerLeft.current = false;
    setBusy(`${order.id}:heka:create`);
    setHekaError("");
    setGuideNote("");
    const showNote = (note: string) => {
      setGuideNote(note);
      window.setTimeout(() => setGuideNote((current) => (current === note ? "" : current)), 6000);
    };
    const created = (fresh: MoraOrder, child?: MoraOrder) => {
      setPicker(null);
      const pending = child ? ` ${child.orderNumber} queda pendiente en Por despachar.` : "";
      if (pickerLeft.current) {
        putOrder(fresh);
        showNote(`Listo: la guía de ${order.orderNumber} quedó creada.${pending}`);
      } else {
        setSelected(fresh);
        setTracking(pendingGuideFor(fresh));
        if (child) showNote(`Listo: la guía de ${order.orderNumber} quedó creada.${pending}`);
      }
    };
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), GUIDE_WAIT_MS);
    // Con respuesta del servidor, su error es definitivo; sin ella, la guía pudo quedar igual.
    let answered = false;
    try {
      const res = await authorizedFetch(`/api/admin/orders/${order.id}/heka`, {
        method: "POST",
        body: JSON.stringify({ action: "create", ...choice }),
        signal: controller.signal,
      });
      const data = (await res.json()) as { ok: boolean; error?: string; order?: MoraOrder; child?: MoraOrder };
      answered = true;
      if (!data.ok) throw new Error(data.error);
      if (data.order) created(data.order, data.child);
      else setPicker(null);
      setGuideNote((current) => (current.startsWith("Creando") ? "" : current));
      await load();
    } catch (error) {
      if (answered) {
        setGuideNote("");
        const message = error instanceof Error && error.message ? error.message : "No se pudo crear la guía.";
        setHekaError(message);
        // Guía suelta o paquete que no se pudo juntar: se cierra la ventana para revisar antes de repetir.
        const separated = message.includes("quedó separado");
        const unsure = message.includes(UNATTACHED_GUIDE_MARK) || message.includes(UNCERTAIN_GUIDE_MARK);
        if (unsure || separated) setPicker(null);
        // Con paquetes aparte, un error puede haber dejado el hermano creado.
        await load();
        if (separated) {
          // La venta original recargada, con el error a la vista (abrirla lo limpia: se pone después).
          await openOrder(order.id);
          setHekaError(message);
        }
        return;
      }
      setGuideNote(`La guía de ${order.orderNumber} está tardando. Reviso si ya quedó…`);
      const fresh = await waitForGuide(order.id, kind, before);
      if (fresh) {
        created(fresh);
        if (!pickerLeft.current) setGuideNote("");
        await load();
      } else {
        setPicker(null);
        setGuideNote("");
        setHekaError(
          `La guía de ${order.orderNumber} no respondió. Actualiza en un par de minutos antes de crearla otra vez: puede que ya haya quedado.`,
        );
        await load();
      }
    } finally {
      window.clearTimeout(timer);
      setBusy("");
    }
  }

  async function markSizerArrived(order: MoraOrder) {
    setBusy(`${order.id}:sizer-delivered`);
    setHekaError("");
    try {
      const res = await authorizedFetch(`/api/admin/orders/${order.id}/sizer-delivered`, { method: "POST" });
      const data = (await res.json()) as { ok: boolean; error?: string; order?: MoraOrder };
      if (!data.ok || !data.order) throw new Error(data.error);
      putOrder(data.order);
      setSelected(data.order);
      void load();
    } catch (error) {
      setHekaError(error instanceof Error && error.message ? error.message : "No se pudo marcar el medidor.");
    } finally {
      setBusy("");
    }
  }

  async function changeStatus(order: MoraOrder, status: OrderStatus, trackingNumber?: string) {
    setBusy(`${order.id}:status:${status}`);
    try {
      const res = await authorizedFetch(`/api/admin/orders/${order.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          status,
          trackingNumber: trackingNumber || undefined,
        }),
      });
      const data = (await res.json()) as { ok: boolean; error?: string; order?: MoraOrder };
      if (!data.ok) throw new Error(data.error);
      setSelected(data.order ?? null);
      await load();
      setTracking("");
    } catch (error) {
      setHekaError(error instanceof Error ? error.message : "No se pudo cambiar el estado.");
    } finally {
      setBusy("");
    }
  }

  /** Para los diálogos: el error se queda en el diálogo, no en el detalle. */
  async function confirmStatus(order: MoraOrder, status: OrderStatus) {
    const res = await authorizedFetch(`/api/admin/orders/${order.id}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
    const data = (await res.json()) as { ok: boolean; error?: string; order?: MoraOrder };
    if (!data.ok || !data.order) throw new Error(data.error || "No se pudo cambiar el estado.");
    putOrder(data.order);
    void load();
  }

  async function refundAction(order: MoraOrder, action: "credit_note" | "settled") {
    setBusy(`${order.id}:refund:${action}`);
    setHekaError("");
    try {
      const res = await authorizedFetch(`/api/admin/orders/${order.id}/refund`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      const data = (await res.json()) as { ok: boolean; error?: string; order?: MoraOrder };
      if (!data.ok || !data.order) throw new Error(data.error);
      putOrder(data.order);
      void load();
    } catch (error) {
      setHekaError(error instanceof Error && error.message ? error.message : "No se pudo guardar la devolución.");
    } finally {
      setBusy("");
    }
  }

  async function saveSizes(order: MoraOrder, sizes: { index: number; size: number }[], allowBackorder = false) {
    setBusy(`${order.id}:size`);
    setHekaError("");
    try {
      const res = await authorizedFetch(`/api/admin/orders/${order.id}/size`, {
        method: "POST",
        body: JSON.stringify({ sizes, ...(allowBackorder ? { allowBackorder } : {}) }),
      });
      const data = (await res.json()) as { ok: boolean; error?: string; code?: string; order?: MoraOrder };
      if (!data.ok && data.code === NO_STOCK_CODE && !allowBackorder && me && canManageBackorders(me.role)) {
        setReserveAsk({ order, sizes, title: noStockQuestion(data.error, sizes[0]?.size ?? 0) });
        return;
      }
      if (!data.ok) throw new Error(data.error);
      setSelected(data.order ?? null);
      setTracking(data.order ? pendingGuideFor(data.order) : "");
      await load();
    } catch (error) {
      setHekaError(error instanceof Error && error.message ? error.message : "No se pudo guardar la talla.");
    } finally {
      setBusy("");
    }
  }

  function askSure(
    order: MoraOrder,
    title: string,
    body: string,
    confirmLabel: string,
    run: () => Promise<void>,
    danger = false,
  ) {
    setSure({ kicker: order.orderNumber, title, body, confirmLabel, danger, run });
  }

  function askAlistar(order: MoraOrder) {
    const on = !order.alistar;
    askSure(
      order,
      on ? "¿Marcar alistado?" : "¿Quitar alistado?",
      on ? "Queda listo para empacar." : "Se quita la etiqueta de alistado.",
      on ? "Sí, alistado" : "Sí, quitar",
      () => setTag(order, "alistar", on),
      !on,
    );
  }

  function askEnCurso(order: MoraOrder) {
    askSure(
      order,
      "¿Sigue en curso?",
      "Queda anotado que hoy lo revisaste.",
      "Sí, en curso",
      () => setTag(order, "en_curso", true),
    );
  }

  function askGuide(order: MoraOrder) {
    const local = isLocalDelivery(order);
    // Anillo de una garantía: antes de cotizar se define quién paga el flete. El medidor va como en una venta.
    if (courtesyKind(order) === "warranty" && !local && enCaminoTarget(order)?.kind !== "sizer") {
      setFreightAsk(order);
      return;
    }
    if (canChoosePackage(order)) {
      setHekaError("");
      setPackageAsk(order);
      return;
    }
    const orphans = unattachedGuides(order);
    const warning = orphans.length
      ? `Ojo: ${orphans.join(" y ")} ${UNATTACHED_GUIDE_MARK}. Revísala antes: crear otra puede cobrarse dos veces. `
      : "";
    askSure(
      order,
      local ? "¿Crear el rótulo?" : "¿Crear la guía?",
      warning +
        (guideKindFor(order) === "rings" && guideHasBackorder(order) ? BACKORDER_WARNING : "") +
        (local ? "Sale con un domiciliario de Mora." : "Se cotiza el envío. La guía se cobra al elegir la transportadora."),
      local ? "Sí, crear rótulo" : "Sí, seguir",
      async () => {
        // Si no hay cotización, el motivo se ve en esta ventana y no al fondo de la pantalla.
        const failure = await pickCarrier(order);
        if (failure) throw new Error(failure);
      },
    );
  }

  function askRefresh(order: MoraOrder) {
    askSure(
      order,
      "¿Actualizar la guía?",
      "Consultamos el estado en la transportadora.",
      "Sí, actualizar",
      () => refreshHeka(order),
    );
  }

  function askEnCamino(order: MoraOrder, typed = "") {
    const target = enCaminoTarget(order);
    if (!target) return;
    const rings =
      target.kind !== "sizer" && canChoosePackage(order)
        ? packageRingUnits(order).reduce((sum, unit) => sum + unit.qty, 0)
        : 0;
    askSure(
      order,
      `¿${target.label}?`,
      (target.kind !== "sizer" && guideHasBackorder(order) ? BACKORDER_WARNING : "") +
        (rings
          ? `El pedido pasa a en camino. Los ${rings} anillos van en esta guía; para enviar solo uno usa Crear guía.`
          : "El pedido pasa a en camino."),
      "Sí, en camino",
      () => changeStatus(order, target.to, guideNumberFor(order, target.kind, typed)),
    );
  }

  function askPaid(order: MoraOrder) {
    askSure(
      order,
      "¿Marcar como pagado?",
      "El pedido queda pagado y listo para despachar.",
      "Sí, pagado",
      () => changeStatus(order, "paid"),
    );
  }

  function askSize(order: MoraOrder, sizes: { index: number; size: number }[]) {
    const next = order.items.map((item, index) => ({
      ...item,
      size: sizes.find((entry) => entry.index === index)?.size ?? item.size,
    }));
    const body = voidsSizerGuide(order, next, true)
      ? `Con esta talla, ${voidSizerGuideAdvice(order)}.`
      : "El pedido sigue con esa talla.";
    askSure(order, "¿Guardar la talla?", body, "Sí, guardar", () => saveSizes(order, sizes));
  }

  function askRejoin(parent: MoraOrder, child: MoraOrder) {
    askSure(
      parent,
      "¿Volver a juntar?",
      `${child.orderNumber} se elimina y sus piezas vuelven a la caja de ${parent.orderNumber}.`,
      "Sí, juntar",
      async () => {
        const res = await authorizedFetch(`/api/admin/orders/${child.id}/rejoin`, { method: "POST" });
        const data = (await res.json()) as { ok: boolean; error?: string; order?: MoraOrder; removedId?: string };
        const fresh = data.order;
        if (!data.ok || !fresh) {
          void load();
          throw new Error(data.error || "No se pudo volver a juntar.");
        }
        setOrders((list) =>
          list.filter((item) => item.id !== data.removedId).map((item) => (item.id === fresh.id ? fresh : item)),
        );
        setSelected((current) =>
          current && (current.id === fresh.id || current.id === data.removedId) ? fresh : current,
        );
        setTracking(pendingGuideFor(fresh));
        void load();
      },
    );
  }

  /** Abre otro pedido en el cajón (la garantía o su venta original). */
  async function openOrder(id: string) {
    setHekaError("");
    try {
      const res = await authorizedFetch(`/api/admin/orders/${encodeURIComponent(id)}`);
      const data = (await res.json()) as { ok?: boolean; error?: string; order?: MoraOrder };
      if (!data.ok || !data.order) throw new Error(data.error);
      setSelected(data.order);
      setTracking(pendingGuideFor(data.order));
    } catch (error) {
      setHekaError(error instanceof Error && error.message ? error.message : "No se pudo abrir el pedido.");
    }
  }

  async function createWarranty(
    order: MoraOrder,
    opts: { lines?: { index: number; qty: number }[]; reason: "size" | "defect"; size?: number; sizer?: boolean },
  ) {
    const res = await authorizedFetch(`/api/admin/orders/${order.id}/warranty`, {
      method: "POST",
      body: JSON.stringify({
        ...(opts.lines ? { lines: opts.lines } : {}),
        reason: opts.reason,
        size: opts.size,
        sizer: opts.sizer,
      }),
    });
    const data = (await res.json()) as { ok: boolean; error?: string; order?: MoraOrder; parent?: MoraOrder };
    if (!data.ok || !data.order) throw new Error(data.error || "No se pudo crear la garantía.");
    if (data.parent) putOrder(data.parent);
    setSelected(data.order);
    setTracking(pendingGuideFor(data.order));
    setHekaError("");
    setWarrantyPick(null);
    void load();
  }

  function askWarranty(order: MoraOrder) {
    setWarrantyPick(order);
  }

  function askWarrantyReceived(order: MoraOrder) {
    askSure(
      order,
      "¿Marcar el anillo dañado como recibido?",
      "Queda anotado en la venta y en la garantía. No frena el envío del anillo nuevo. Si es un cambio por talla, el anillo entra al apartado Garantías del inventario; si es defecto de fábrica, no vuelve al inventario.",
      "Sí, recibido",
      async () => {
        const res = await authorizedFetch(`/api/admin/orders/${order.id}/warranty/received`, { method: "POST" });
        const data = (await res.json()) as {
          ok: boolean;
          error?: string;
          child?: MoraOrder;
          parent?: MoraOrder | null;
        };
        if (!data.ok || !data.child) throw new Error(data.error || "No se pudo marcar el anillo dañado.");
        putOrder(data.child);
        if (data.parent) putOrder(data.parent);
        void load();
      },
    );
  }

  function askFollow(order: MoraOrder, action: FollowUpAction) {
    const who = order.customer.firstName.trim() || "el cliente";
    const copy: Record<FollowUpAction, [string, string, string, boolean]> = {
      whatsapp: ["¿Enviar el seguimiento?", `Le llega el mensaje a ${who} por WhatsApp.`, "Sí, enviar", false],
      resend: ["¿Enviarlo otra vez?", `Le llega otro mensaje a ${who}.`, "Sí, reenviar", false],
      manual: ["¿Marcar el seguimiento?", "Queda anotado que ya le escribiste.", "Sí, marcar", false],
      clear: ["¿Quitar la etiqueta?", "El mensaje que ya se envió sigue en el chat.", "Sí, quitar", true],
    };
    const [title, body, confirmLabel, danger] = copy[action];
    askSure(order, title, body, confirmLabel, () => followUp(order, action), danger);
  }

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "pipeline", label: "Por despachar", count: stats.paid + stats.transit },
    { id: "awaiting_payment", label: "Esperando pago", count: stats.awaiting },
    { id: "delivered", label: "Entregados" },
    { id: "followup", label: "Sin seguimiento", count: stats.followUp },
    { id: "cancelled", label: "Cancelados", count: stats.refunds },
    { id: "all", label: "Todos" },
    { id: "gifts", label: "Regalos", count: gifts?.filter((gift) => gift.status === "given").length },
  ];

  return (
    <div className="ventas-app">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-white/35">Operación</p>
          <h1 className="mt-2 font-display text-4xl tracking-[-0.05em] text-[#f4f1ea]">Ventas.</h1>
          <p className="mt-2 max-w-xl text-sm leading-6 text-white/45">
            Pedidos pagados, envíos y cierre. Un pedido, un estado, una acción clara.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {can("stats") ? (
            <Link href="/superadmin/ventas/analitica" className="ventas-analytics-btn">
              <svg aria-hidden viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="M2.5 13.5V9M6.2 13.5V5.5M9.8 13.5V8M13.5 13.5V2.5" />
              </svg>
              Analítica
            </Link>
          ) : null}
          <Link
            href="/superadmin/carritos"
            className="h-10 rounded-full bg-white/8 px-4 text-[12px] leading-10 text-white/55"
          >
            Carritos abandonados
          </Link>
          <button
            type="button"
            onClick={() => setGiftOpen(true)}
            className="h-10 rounded-full bg-white/8 px-4 text-[12px] text-white/55"
          >
            Regalo
          </button>
          <button
            type="button"
            onClick={() => setManual(true)}
            className="h-10 rounded-full bg-white px-5 text-[13px] text-[#0e0d14]"
          >
            Venta manual
          </button>
        </div>
      </header>

      {settings ? (
        <label className="flex items-start gap-3 rounded-2xl bg-white/[0.05] px-4 py-3 text-sm text-white/80">
          <input
            type="checkbox"
            className="mt-1"
            checked={!sandbox}
            onChange={(event) => void setProduction(event.target.checked)}
          />
          <span>
            Usar Heka de producción
            <span className="mt-1 block text-[12px] leading-5 text-white/45">
              {sandbox
                ? "Ahora las guías salen en el ambiente demo."
                : "Ahora las guías salen en producción y descuentan la billetera."}
            </span>
          </span>
        </label>
      ) : null}
      {hekaError ? (
        <p className="rounded-2xl bg-red-50 px-4 py-3 text-[13px] leading-5 text-red-900">{hekaError}</p>
      ) : null}
      {guideLink ? (
        <p role="status" className="rounded-2xl bg-white/[0.08] px-4 py-3 text-[13px] leading-5 text-white/80">
          El navegador bloqueó la pestaña.{" "}
          <a href={guideLink.url} target="_blank" rel="noopener" className="font-semibold underline">
            Abrir guía
          </a>
        </p>
      ) : null}
      {guideNote ? (
        <p role="status" className="flex items-center rounded-2xl bg-white/[0.08] px-4 py-3 text-[13px] leading-5 text-white/80">
          <Spin on={guideNote.startsWith("Creando") || guideNote.includes("tardando")} />
          {guideNote}
        </p>
      ) : null}

      <div className="ventas-kpis">
        <Kpi label="Por despachar" value={String(stats.paid)} hint="Pagados sin salir" />
        <Kpi label="En camino" value={String(stats.transit)} hint="Con guía o en ruta" />
        <Kpi
          label="Esperando pago"
          value={String(stats.awaiting)}
          hint={stats.awaiting ? "Revisar hoy" : "Nada pendiente"}
          alert={stats.awaiting > 0}
        />
        <Kpi label="Ingresos" value={revenue == null ? "—" : formatMoney(revenue)} hint="Ventas cobradas" />
      </div>

      {stats.refunds > 0 ? (
        <button
          type="button"
          onClick={() => {
            setQuery("");
            setTab("cancelled");
          }}
          className="rounded-2xl border border-amber-200/40 bg-amber-50 px-4 py-3 text-left text-[13px] text-amber-950"
        >
          {stats.refunds === 1
            ? "1 pedido cancelado espera que le devuelvas la plata al cliente."
            : `${stats.refunds} pedidos cancelados esperan que les devuelvas la plata.`}
        </button>
      ) : null}

      {stats.needsSize > 0 ? (
        <p className="rounded-2xl border border-amber-200/40 bg-amber-50 px-4 py-3 text-[13px] text-amber-950">
          {stats.needsSize} pedido(s) pagado(s) esperan talla antes de despachar.
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              if (item.id !== "gifts") setQuery("");
              setTab(item.id);
            }}
            className={`rounded-full px-3 py-1.5 text-[12px] ${
              !searching && tab === item.id ? "bg-[#1d1d1f] text-white" : "bg-white/8 text-white/55"
            }`}
          >
            {item.label}
            {item.count !== undefined && item.count > 0 ? ` · ${item.count}` : ""}
          </button>
        ))}
      </div>

      <input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={tab === "gifts" ? "Buscar persona, pieza o nota" : "Buscar pedido, cliente, teléfono, cédula o guía"}
        className="h-11 w-full max-w-lg rounded-full bg-white/8 px-4 text-[13px] outline-none"
      />

      {view !== "gifts" ? (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value as SortOrder)}
            aria-label="Ordenar ventas"
            className="h-9 rounded-full bg-white/8 px-3 text-[12px] text-white/80 outline-none"
          >
            {SORT_ORDERS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
          {searching ? null : (
            <select
              value={carrierFilter}
              onChange={(event) => {
                setCarrierFilter(event.target.value);
                setCarrierFilterLabel(event.target.selectedOptions[0]?.text ?? "");
              }}
              aria-label="Transportadora"
              className="h-9 rounded-full bg-white/8 px-3 text-[12px] text-white/80 outline-none"
            >
              <option value="">Transportadora: Todas</option>
              {carrierOptions.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
              <option value={NO_CARRIER}>Sin transportadora</option>
            </select>
          )}
          {searching || !datable ? null : (
            <select
              value={dateRange}
              onChange={(event) => setDateRange(event.target.value as DateRange)}
              aria-label="Filtrar por fecha"
              className="h-9 rounded-full bg-white/8 px-3 text-[12px] text-white/80 outline-none"
            >
              {DATE_RANGES.map((range) => (
                <option key={range.id} value={range.id}>
                  {range.label}
                </option>
              ))}
            </select>
          )}
          {view === "followup"
            ? FOLLOW_STATUSES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFollowStatus(item.id)}
                  aria-pressed={followStatus === item.id}
                  className={`h-9 rounded-full px-3 text-[12px] ${
                    followStatus === item.id ? "bg-white text-[#0e0d14]" : "bg-white/8 text-white/55"
                  }`}
                >
                  {item.label}
                </button>
              ))
            : null}
          {loaded ? (
            <span className="text-[12px] text-white/40">
              {filtered.length === 1 ? "1 pedido" : `${filtered.length} pedidos`}
              {searching ? " · buscando en todos" : ""}
            </span>
          ) : null}
          {!searching &&
          (sort !== "newest" ||
            carrierFilter ||
            (datable && dateRange !== "all") ||
            (view === "followup" && followStatus !== "all")) ? (
            <button
              type="button"
              onClick={() => {
                setSort("newest");
                setCarrierFilter("");
                setDateRange("all");
                setFollowStatus("all");
              }}
              className="text-[12px] text-white/55 underline"
            >
              Restablecer
            </button>
          ) : null}
        </div>
      ) : null}

      {loadFailed && tab !== "gifts" ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-red-50 px-4 py-3 text-[13px] text-red-900">
          <span>No se pudieron cargar las ventas.</span>
          <button
            type="button"
            onClick={() => {
              setLoadFailed(false);
              void load();
            }}
            className="underline"
          >
            Reintentar
          </button>
        </div>
      ) : null}

      {tab === "gifts" ? (
        <GiftsPanel gifts={gifts} query={query} onNew={() => setGiftOpen(true)} onVoid={voidGift} />
      ) : view === "pipeline" ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {PIPELINE.map((column) => {
            const list = filtered.filter((order) => pipelineColumn(order) === column.id);
            list.sort(
              compareOrders(sort, column.id === "ready" ? readySince : (order) => order.createdAt, ordersById),
            );
            return (
              <section key={column.id} className="ventas-column">
                <div className="flex items-baseline justify-between px-1">
                  <div>
                    <h2 className="text-[15px] font-medium">
                      {column.id === "ready" ? "Por despachar" : "En camino"}
                    </h2>
                    <p className="mt-0.5 text-[12px] text-[var(--admin-muted)]">{column.hint}</p>
                  </div>
                  <span className="text-[12px] text-[var(--admin-muted)]">{loaded ? list.length : ""}</span>
                </div>
                <ul className="mt-3 space-y-2">
                  {list.length === 0 ? (
                    !loaded && loadFailed ? null : (
                      <li className="rounded-2xl bg-[var(--admin-field)] px-4 py-6 text-[13px] text-[var(--admin-muted)]">
                        {!loaded ? "Cargando ventas…" : carrierFilter ? "Nada con esta transportadora" : "Vacío"}
                      </li>
                    )
                  ) : (
                    list.map((order) => (
                      <OrderCard
                        key={order.id}
                        order={order}
                        when={pipelineDateLabel(order, column.id)}
                        busy={busy}
                        carrier={carriers.get(order.id) ?? ""}
                        addons={addonsByParent.get(order.id)}
                        ordersById={ordersById}
                        onOpen={() => {
                          setSelected(order);
                          setTracking(pendingGuideFor(order));
                          setHekaError("");
                        }}
                        onCreate={() => askGuide(order)}
                        onAlistar={() => askAlistar(order)}
                        onEnCurso={() => askEnCurso(order)}
                        onEnCamino={() => askEnCamino(order)}
                      />
                    ))
                  )}
                </ul>
              </section>
            );
          })}
        </div>
      ) : (
        <ul className="space-y-2">
          {filtered.length === 0 ? (
            !loaded && loadFailed ? null : (
              <li className="rounded-[1.25rem] bg-white px-5 py-8 text-[14px] text-[var(--admin-muted)] shadow-[var(--admin-shadow)]">
                {!loaded
                  ? "Cargando ventas…"
                  : searching
                    ? "Ningún pedido coincide con la búsqueda."
                    : carrierFilter
                      ? "Nada con esta transportadora"
                      : "Nada en esta vista."}
              </li>
            )
          ) : (
            filtered.slice(0, page.size).map((order) => (
              <OrderCard
                key={order.id}
                order={order}
                when={orderDateLabel(order, view)}
                busy={busy}
                carrier={carriers.get(order.id) ?? ""}
                addons={addonsByParent.get(order.id)}
                ordersById={ordersById}
                onOpen={() => {
                  setSelected(order);
                  setTracking(pendingGuideFor(order));
                  setHekaError("");
                }}
                onCreate={() => askGuide(order)}
                onAlistar={() => askAlistar(order)}
                onEnCurso={() => askEnCurso(order)}
                onEnCamino={() => askEnCamino(order)}
              />
            ))
          )}
          {filtered.length > page.size ? (
            <li className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setPage({ key: pageKey, size: page.size + PAGE_SIZE })}
                className="h-10 rounded-full bg-white/8 px-5 text-[13px] text-white/55"
              >
                Ver más
              </button>
            </li>
          ) : null}
        </ul>
      )}

      {selectedFresh ? (
        <OrderDrawer
          key={selectedFresh.id}
          order={selectedFresh}
          carrier={orderCarrierLabel(selectedFresh, ordersById.get(selectedFresh.meta?.addonOf?.orderId ?? ""))}
          tracking={tracking}
          setTracking={setTracking}
          busy={busy}
          opening={opening}
          guideUrl={guideLink?.orderId === selectedFresh.id && !guideLink.extra ? guideLink.url : ""}
          extraGuides={
            <ExtraGuidesCard
              order={selectedFresh}
              authorizedFetch={authorizedFetch}
              disabled={Boolean(busy)}
              opening={(guideId) => opening.includes(`${selectedFresh.id}:view:${guideId}`)}
              guideLink={guideLink?.orderId === selectedFresh.id ? guideLink : null}
              confirm={(spec) => setSure(spec)}
              onCreate={() => setExtraGuiding(selectedFresh)}
              onOrder={(order) => {
                putOrder(order);
                void load();
              }}
              onStale={() => void load()}
              onPdf={(guideId, report) => void viewGuide(selectedFresh, undefined, guideId, report)}
            />
          }
          hekaError={hekaError}
          followError={followError}
          onFollowUp={(action) => askFollow(selectedFresh, action)}
          onClose={() => {
            setSelected(null);
            setFollowError("");
            if (wanted) router.replace("/superadmin/ventas", { scroll: false });
          }}
          onStatus={(status) => {
            if (status === "paid") askPaid(selectedFresh);
            else void changeStatus(selectedFresh, status);
          }}
          canRefund={canRefund}
          onAsk={(kind) => setAsk({ kind, order: selectedFresh })}
          onRefund={(action) => void refundAction(selectedFresh, action)}
          onHeka={(action) => (action === "create" ? askGuide(selectedFresh) : askRefresh(selectedFresh))}
          onView={(leg) => void viewGuide(selectedFresh, leg)}
          onAlistar={() => askAlistar(selectedFresh)}
          onSaveNotes={(notes) => saveNotes(selectedFresh, notes)}
          onEnCurso={() => askEnCurso(selectedFresh)}
          onEnCamino={() => askEnCamino(selectedFresh, tracking)}
          onSize={(sizes) => askSize(selectedFresh, sizes)}
          onSizerDelivered={() => void markSizerArrived(selectedFresh)}
          linkedNumber={
            orders.find(
              (item) =>
                item.id === (selectedFresh.meta?.warranty?.parentOrderId ?? selectedFresh.meta?.warrantyOrderId),
            )?.orderNumber ?? ""
          }
          linkedStatus={
            orders.find((item) => item.id === selectedFresh.meta?.warrantyOrderId)?.status ?? ""
          }
          addons={addonsByParent.get(selectedFresh.id) ?? []}
          ordersById={ordersById}
          lagging={addonLagsParent(selectedFresh, ordersById.get(selectedFresh.meta?.addonOf?.orderId ?? ""))}
          onRejoin={askRejoin}
          onWarranty={() => askWarranty(selectedFresh)}
          onWarrantyReceived={() => askWarrantyReceived(selectedFresh)}
          onOpenOrder={(id) => void openOrder(id)}
          onEdit={
            canRefund && !selectedFresh.meta?.splitFrom && !orderEditBlocker(selectedFresh)
              ? () => setEditing(selectedFresh)
              : undefined
          }
          onAddress={
            canRefund && !addressChangeBlocker(selectedFresh) ? () => setAddressing(selectedFresh) : undefined
          }
        />
      ) : null}

      {addressing ? (
        <AddressDialog
          key={addressing.id}
          order={ordersById.get(addressing.id) ?? addressing}
          addons={orders.filter((item) => item.meta?.addonOf?.orderId === addressing.id)}
          authorizedFetch={authorizedFetch}
          onClose={() => setAddressing(null)}
          onStale={() => void load()}
          onSaved={(order, discarded, warnings) => {
            setAddressing(null);
            setAddressWarnings(warnings);
            putOrder(order);
            setTracking(pendingGuideFor(order));
            setHekaError("");
            void load();
            // La guía nueva sale por el mismo camino de siempre (en el anillo de una garantía vuelve a preguntar el flete).
            if (discarded) askGuide(order);
          }}
        />
      ) : null}

      {extraGuiding ? (
        <ExtraGuideSheet
          key={extraGuiding.id}
          order={ordersById.get(extraGuiding.id) ?? extraGuiding}
          authorizedFetch={authorizedFetch}
          onClose={() => setExtraGuiding(null)}
          onOrder={(order) => {
            putOrder(order);
            void load();
          }}
          onStale={() => void load()}
        />
      ) : null}

      {editing ? (
        <OrderEditDialog
          key={editing.id}
          order={editing}
          authorizedFetch={authorizedFetch}
          onClose={() => setEditing(null)}
          onSaved={(order) => {
            setEditing(null);
            putOrder(order);
            void load();
          }}
          onAddonCreated={() => void load()}
        />
      ) : null}

      {freightAsk ? (
        <Sheet busy={false} onClose={() => setFreightAsk(null)}>
          <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--admin-muted)]">
            {freightAsk.orderNumber} · Garantía
          </p>
          <h2 className="mt-2 text-[20px] font-semibold tracking-[-0.03em]">¿Quién paga el envío?</h2>
          <p className="mt-2 text-[14px] leading-6 text-[var(--admin-muted)]">
            <span className="block">Mora: sale con Dropi y se descuenta de tu cartera.</span>
            <span className="block">El cliente: sale por cobrar con Heka y paga solo el flete al recibir.</span>
          </p>
          <UnattachedGuides order={freightAsk} />
          {guideHasBackorder(freightAsk) ? <BackorderNotice /> : null}
          <button
            type="button"
            onClick={() => {
              const order = freightAsk;
              setFreightAsk(null);
              void pickCarrier(order, "mora");
            }}
            className="admin-cta mt-5 h-11 w-full"
          >
            Lo paga Mora
          </button>
          <button
            type="button"
            onClick={() => {
              const order = freightAsk;
              setFreightAsk(null);
              void pickCarrier(order, "customer");
            }}
            className="order-soft-btn order-soft-btn-outline mt-2 h-11 w-full"
          >
            Lo paga el cliente (por cobrar)
          </button>
          <button
            type="button"
            onClick={() => setFreightAsk(null)}
            className="mt-2 h-10 w-full text-[13px] text-[var(--admin-muted)]"
          >
            Cancelar
          </button>
        </Sheet>
      ) : null}
      {packageAsk ? (
        <PackageSheet
          key={packageAsk.id}
          order={packageAsk}
          quoting={busy === `${packageAsk.id}:heka:create`}
          blocked={Boolean(busy)}
          error={hekaError}
          onClose={() => {
            setPackageAsk(null);
            setHekaError("");
          }}
          onConfirm={(units) =>
            void pickCarrier(packageAsk, undefined, units).then((failure) => {
              if (!failure) setPackageAsk(null);
            })
          }
        />
      ) : null}
      {picker ? (
        <CarrierPicker
          key={picker.order.id}
          order={picker.order}
          quote={picker.quote}
          freight={picker.freight}
          units={picker.units}
          creating={busy === `${picker.order.id}:heka:create`}
          error={hekaError}
          onClose={() => {
            if (busy === `${picker.order.id}:heka:create`) {
              pickerLeft.current = true;
              setGuideNote(`Creando la guía de ${picker.order.orderNumber}. Puedes seguir; aquí te aviso cuando quede.`);
            } else {
              setHekaError("");
            }
            setPicker(null);
          }}
          onConfirm={(choice) =>
            void createGuide(picker.order, picker.quote.kind, {
              ...choice,
              freight: picker.freight,
              units: picker.units,
              ...(picker.quote.fallbackReason ? { provider: "heka" as const } : {}),
            })
          }
        />
      ) : null}

      {ask?.kind === "deliver" ? (
        <ConfirmDialog
          kicker={`${ask.order.orderNumber} · Entrega`}
          title="¿Marcar el pedido como entregado?"
          body={[
            ask.order.status === "in_transit" || isLocalLeg(ask.order.shipments?.rings)
              ? isLocalLeg(ask.order.shipments?.rings)
                ? "Úsalo cuando el domiciliario confirme la entrega."
                : "Úsalo cuando la transportadora confirme la entrega."
              : "No pasó por «en camino». Úsalo si lo entregaste en mano o la transportadora no avisó.",
            ask.order.customer.email.trim()
              ? "Le llega el correo de pedido entregado y queda listo para el seguimiento."
              : "Queda listo para el seguimiento.",
          ].join(" ")}
          confirmLabel="Sí, marcar entregado"
          onClose={() => setAsk(null)}
          onConfirm={() => confirmStatus(ask.order, "delivered")}
        />
      ) : null}

      {ask?.kind === "cancel" ? (
        <ConfirmDialog
          kicker={`${ask.order.orderNumber} · Cancelar`}
          title="¿Cancelar el pedido?"
          body={[
            "No se ha pagado.",
            ask.order.meta?.stockHeld !== false ? "La pieza apartada vuelve a la venta." : "",
            ask.order.meta?.discountCode ? `El código ${ask.order.meta.discountCode} recupera su uso.` : "",
            ask.order.customer.email.trim() ? "Le llega un correo de pedido cancelado." : "",
          ]
            .filter(Boolean)
            .join(" ")}
          confirmLabel="Sí, cancelar"
          danger
          onClose={() => setAsk(null)}
          onConfirm={() => confirmStatus(ask.order, "cancelled")}
        />
      ) : null}

      {warrantyPick ? (
        <WarrantyPickDialog
          order={warrantyPick}
          onClose={() => setWarrantyPick(null)}
          onConfirm={(opts) => createWarranty(warrantyPick, opts)}
        />
      ) : null}

      {sure ? (
        <ConfirmDialog
          kicker={sure.kicker}
          title={sure.title}
          body={sure.body}
          confirmLabel={sure.confirmLabel}
          danger={sure.danger}
          onClose={() => setSure(null)}
          onConfirm={() => sure.run()}
        />
      ) : null}

      {reserveAsk ? (
        <ConfirmDialog
          kicker={reserveAsk.order.orderNumber}
          title={reserveAsk.title}
          body="La venta queda con esa talla sin descontar inventario. Cuando entren unidades, la cubres desde Inventario."
          confirmLabel="Sí, dejar reservada"
          onClose={() => setReserveAsk(null)}
          onConfirm={() => saveSizes(reserveAsk.order, reserveAsk.sizes, true)}
        />
      ) : null}

      {addressWarnings.length ? (
        <Sheet busy={false} onClose={() => setAddressWarnings([])}>
          <h2 className="text-[20px] font-semibold tracking-[-0.03em]">Destino guardado, pero revisa</h2>
          {addressWarnings.map((warning) => (
            <p key={warning} className="mt-3 rounded-2xl bg-amber-50 px-4 py-3 text-[13px] leading-5 text-amber-900">
              {warning}
            </p>
          ))}
          <button type="button" onClick={() => setAddressWarnings([])} className="admin-cta mt-5 h-11 w-full">
            Entendido
          </button>
        </Sheet>
      ) : null}

      {ask?.kind === "refund" ? (
        <RefundDialog
          key={ask.order.id}
          order={ask.order}
          authorizedFetch={authorizedFetch}
          onClose={() => setAsk(null)}
          onDone={(order) => {
            putOrder(order);
            void load();
          }}
        />
      ) : null}

      {manual ? (
        <ManualSaleForm
          authorizedFetch={authorizedFetch}
          onClose={() => setManual(false)}
          onCreated={() => void load()}
        />
      ) : null}

      {giftOpen ? (
        <GiftForm
          authorizedFetch={authorizedFetch}
          onClose={() => setGiftOpen(false)}
          onCreated={() => {
            setTab("gifts");
            void loadGifts();
          }}
        />
      ) : null}
    </div>
  );
}

/** Qué anillos van en esta guía. Lo que se desmarque queda pendiente en un paquete aparte. */
function PackageSheet({
  order,
  quoting,
  blocked,
  error,
  onClose,
  onConfirm,
}: {
  order: MoraOrder;
  quoting: boolean;
  blocked: boolean;
  error: string;
  onClose: () => void;
  /** Lo que va en esta guía; también con todo marcado, para que el servidor note si cambió. */
  onConfirm: (units: PackageSelection[]) => void;
}) {
  // Una fila por anillo, también cuando son dos de la misma línea.
  const rows = packageRingUnits(order).flatMap(({ index, qty }) =>
    Array.from({ length: qty }, (_, n) => ({ key: `${index}-${n}`, index, n, qty })),
  );
  const [off, setOff] = useState<string[]>([]);
  const picked = rows.filter((row) => !off.includes(row.key));
  const rest = rows.length - picked.length;
  const local = isLocalDelivery(order);
  const orphans = unattachedGuides(order);

  function confirm() {
    const units = new Map<number, number>();
    for (const row of picked) units.set(row.index, (units.get(row.index) ?? 0) + 1);
    onConfirm([...units].map(([index, qty]) => ({ index, qty })));
  }

  return (
    <Sheet busy={quoting} onClose={onClose}>
      <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--admin-muted)]">{order.orderNumber} · Anillos</p>
      <h2 className="mt-2 text-[20px] font-semibold tracking-[-0.03em]">¿Qué va en esta guía?</h2>
      <p className="mt-2 text-[14px] leading-6 text-[var(--admin-muted)]">
        {rows.length === 2 ? "Puedes enviar uno o ambos." : "Marca los que salen ahora."} Lo que desmarques queda
        pendiente en Por despachar.
      </p>
      <UnattachedGuides order={order} />
      {picked.some((row) => order.items[row.index]?.backorder) ? <BackorderNotice /> : null}
      {orphans.length ? (
        <p className="order-error">Revísala antes: crear otra puede cobrarse dos veces.</p>
      ) : null}
      <ul className="mt-4 space-y-2">
        {rows.map((row) => {
          const checked = !off.includes(row.key);
          return (
            <li key={row.key}>
              <label
                className={`flex min-h-12 items-center gap-3 rounded-2xl border px-4 py-3 text-[14px] ${
                  checked ? "border-[#1d1d1f] bg-[var(--admin-field)]" : "border-[var(--admin-line)] bg-white"
                }`}
              >
                <input
                  type="checkbox"
                  className="size-5 shrink-0"
                  checked={checked}
                  disabled={quoting}
                  onChange={() =>
                    setOff((list) => (checked ? [...list, row.key] : list.filter((key) => key !== row.key)))
                  }
                />
                <span className="min-w-0 flex-1">
                  {commerceLineLabel({ ...order.items[row.index], qty: 1 })}
                  {row.qty > 1 ? (
                    <span className="block text-[12px] text-[var(--admin-muted)]">
                      Unidad {row.n + 1} de {row.qty}
                    </span>
                  ) : null}
                </span>
                <span className="text-[12px] text-[var(--admin-muted)]">{checked ? "Va ahora" : "Pendiente"}</span>
              </label>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-[12px] leading-5 text-[var(--admin-muted)]">
        Accesorios y obsequios van en esta guía.
        {local ? " Sale con un domiciliario de Mora." : " La guía se cobra al elegir la transportadora."}
      </p>
      {error ? <p className="order-error">{error}</p> : null}
      <button
        type="button"
        disabled={blocked || picked.length === 0}
        onClick={confirm}
        className="admin-cta mt-5 h-11 w-full disabled:opacity-40"
      >
        <Spin on={quoting} />
        {picked.length === 0
          ? "Marca al menos un anillo"
          : `${local ? "Seguir con" : "Cotizar"} ${
              !rest
                ? rows.length === 2
                  ? "los 2 anillos"
                  : "todos los anillos"
                : `${picked.length} ${picked.length === 1 ? "anillo" : "anillos"}`
            }`}
      </button>
      <button
        type="button"
        disabled={quoting}
        onClick={onClose}
        className="mt-2 h-10 w-full text-[13px] text-[var(--admin-muted)] disabled:opacity-40"
      >
        Cancelar
      </button>
    </Sheet>
  );
}

/** Recordatorio, antes de cobrar la guía, de lo que sale y lo que queda. */
function SplitSummary({ order, units }: { order: MoraOrder; units?: PackageSelection[] }) {
  const summary = splitSummary(order, units);
  if (!summary) return null;
  return (
    <div className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-[13px] leading-5 text-amber-900">
      <p>
        <span className="font-medium">Va en esta guía:</span> {summary.going.join(" · ")}
      </p>
      <p className="mt-1">
        <span className="font-medium">Queda pendiente:</span> {summary.pending.join(" · ")}
      </p>
    </div>
  );
}

function CarrierPicker({
  order,
  quote,
  creating,
  error,
  freight,
  units,
  onClose,
  onConfirm,
}: {
  order: MoraOrder;
  quote: GuideQuote;
  freight?: Freight;
  units?: PackageSelection[];
  creating: boolean;
  error: string;
  onClose: () => void;
  onConfirm: (choice: { carrier: string; pickup: boolean }) => void;
}) {
  const [carrier, setCarrier] = useState(quote.suggested || quote.options[0]?.carrier || "");
  const [pickup, setPickup] = useState(true);
  const dropi = quote.provider === "dropi";
  const byCustomer = freight === "customer";
  const chosen = quote.options.find((option) => option.carrier === carrier);
  if (quote.provider === "mora") {
    return (
      <Sheet busy={false} onClose={onClose}>
        <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--admin-muted)]">
          {order.orderNumber} · {quote.kind === "sizer" ? "Medidor" : "Anillos"}
        </p>
        <h2 className="mt-2 text-[20px] font-semibold tracking-[-0.03em]">Entrega local en {localCityName(order)}</h2>
        <p className="mt-2 text-[14px] leading-6 text-[var(--admin-muted)]">
          Sale con un domiciliario de Mora, sin transportadora y sin costo de guía. Se crea el rótulo
          de Mora para pegar en la caja.
        </p>
        <section className="mt-4 rounded-2xl bg-[var(--admin-field)] px-4 py-3 text-[13px] leading-5">
          <p className="font-medium">
            {order.customer.firstName} {order.customer.lastName}
          </p>
          <p className="text-[var(--admin-muted)]">{order.shipping.direccion || "Sin dirección"}</p>
          {order.shipping.referencia ? (
            <p className="text-[var(--admin-muted)]">{order.shipping.referencia}</p>
          ) : null}
          <p className="text-[var(--admin-muted)]">{order.customer.phone || "Sin teléfono"}</p>
        </section>
        <SplitSummary order={order} units={units} />
        {quote.kind === "rings" && guideHasBackorder(order, units) ? <BackorderNotice /> : null}
        {error ? <p className="order-error">{error}</p> : null}
        <button
          type="button"
          disabled={creating}
          onClick={() => onConfirm({ carrier: quote.suggested, pickup: false })}
          className="admin-cta mt-5 h-11 w-full disabled:opacity-40"
        >
          <Spin on={creating} />
          {creating ? "Creando el rótulo…" : "Crear rótulo"}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="mt-2 h-10 w-full text-[13px] text-[var(--admin-muted)]"
        >
          Cancelar
        </button>
      </Sheet>
    );
  }
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-end bg-black/40 sm:place-items-center sm:p-6"
      onClick={onClose}
    >
      <div
        className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-[#1d1d1f] sm:rounded-3xl sm:pb-5"
        onClick={(event) => event.stopPropagation()}
      >
        <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--admin-muted)]">
          {order.orderNumber} · {quote.kind === "sizer" ? "Medidor" : "Anillos"}
        </p>
        <h2 className="mt-2 text-[20px] font-semibold tracking-[-0.03em]">¿Con quién lo envías?</h2>
        <p className="mt-1 text-[13px] text-[var(--admin-muted)]">
          {quote.origin ? `${quote.origin} → ` : ""}
          {order.shipping.ciudad}
          {quote.sandbox ? " · ambiente demo, no cobra" : ""}
          {dropi ? " · con Dropi, se descuenta de tu cartera" : ""}
        </p>
        {quote.fallbackReason ? (
          <p className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-[13px] leading-5 text-amber-900">
            {quote.fallbackReason.replace(/\.?$/, ".")} Estas opciones son de Heka y se cobran en Heka.
          </p>
        ) : null}
        {quote.unconfirmed ? (
          <p className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-[13px] leading-5 text-amber-900">
            Ojo: puede que ya haya una guía de este envío en {quote.unconfirmed}. Revísala antes: crear otra puede cobrarse dos veces.
          </p>
        ) : null}
        {quote.kind === "rings" && guideHasBackorder(order, units) ? <BackorderNotice /> : null}

        <SplitSummary order={order} units={units} />

        <ul className="mt-4 space-y-2">
          {quote.options.map((option) => {
            const active = option.carrier === carrier;
            return (
              <li key={option.carrier}>
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => setCarrier(option.carrier)}
                  aria-pressed={active}
                  className={`flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left ${
                    active
                      ? "border-[#1d1d1f] bg-[var(--admin-field)]"
                      : "border-[var(--admin-line)] bg-white"
                  }`}
                >
                  <span>
                    <span className="block text-[15px] font-medium">{option.carrierLabel}</span>
                    <span className="block text-[12px] text-[var(--admin-muted)]">
                      {[option.deliveryEstimate || (dropi ? "" : "Tiempo sin confirmar"), option.serviceDescription]
                        .filter(Boolean)
                        .join(" · ") || "Tiempo sin confirmar"}
                    </span>
                  </span>
                  <span className="text-[15px] font-medium">{formatMoney(option.totalPriceCop)}</span>
                </button>
              </li>
            );
          })}
        </ul>

        {byCustomer ? (
          <p className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-[13px] leading-5 text-amber-900">
            {dropi
              ? "Esta garantía ya tiene una orden en Dropi: sigue allá con la forma de pago con la que se creó. Revisa en Dropi si va con recaudo."
              : `Envío por cobrar: lo paga el cliente al recibir y Heka se lo cobra. Paga solo el flete, ${chosen ? formatMoney(chosen.totalPriceCop) : ""}.`}
          </p>
        ) : null}

        {dropi ? (
          <p className="mt-4 rounded-2xl bg-[var(--admin-field)] px-4 py-3 text-[12px] leading-5 text-[var(--admin-muted)]">
            Dropi no deja pedir la recogida desde aquí. Con recolección fija, la transportadora pasa
            sola. Si no la tienes, pídela en{" "}
            <a
              href="https://app.dropi.co/"
              target="_blank"
              rel="noreferrer"
              className="underline text-[#1d1d1f]"
            >
              Dropi › Logistic › Recolecciones
            </a>{" "}
            o lleva el paquete a una oficina.
          </p>
        ) : (
          <label className="mt-4 flex items-start gap-3 text-[13px]">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={pickup}
              disabled={creating}
              onChange={(event) => setPickup(event.target.checked)}
            />
            <span>
              Pedir que lo recojan en la bodega
              <span className="mt-0.5 block text-[12px] text-[var(--admin-muted)]">
                Sin marcar, lo llevas tú a una oficina de la transportadora.
              </span>
            </span>
          </label>
        )}

        {error ? <p className="order-error">{error}</p> : null}

        <button
          type="button"
          disabled={creating || !chosen}
          onClick={() => chosen && onConfirm({ carrier: chosen.carrier, pickup })}
          className="admin-cta mt-5 h-11 w-full disabled:opacity-40"
        >
          <Spin on={creating} />
          {creating
            ? "Creando la guía…"
            : chosen
              ? dropi && byCustomer
                ? "Retomar la guía en Dropi"
                : `${byCustomer ? "Crear guía por cobrar" : "Crear guía"} · ${formatMoney(chosen.totalPriceCop)}`
              : "Elige una transportadora"}
        </button>
        {/* Cerrar no corta la creación: sigue en el servidor y el botón de crear queda bloqueado. */}
        <button
          type="button"
          onClick={onClose}
          className="mt-2 h-10 w-full text-[13px] text-[var(--admin-muted)]"
        >
          {creating ? "Cerrar · la guía se sigue creando" : "Cancelar"}
        </button>
      </div>
    </div>
  );
}

/** Hoja inferior en el celular, tarjeta centrada en el escritorio. */
function Sheet({ busy, onClose, children }: { busy: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-end bg-black/40 sm:place-items-center sm:p-6"
      onClick={busy ? undefined : onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-[#1d1d1f] sm:rounded-3xl sm:pb-5"
        onClick={(event) => event.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

function ConfirmDialog({
  kicker,
  title,
  body,
  confirmLabel,
  danger,
  onClose,
  onConfirm,
}: {
  kicker: string;
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  async function run() {
    setRunning(true);
    setError("");
    try {
      await onConfirm();
      onClose();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "No se pudo.");
      setRunning(false);
    }
  }
  return (
    <Sheet busy={running} onClose={onClose}>
      <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--admin-muted)]">{kicker}</p>
      <h2 className="mt-2 text-[20px] font-semibold tracking-[-0.03em]">{title}</h2>
      <p className="mt-2 text-[14px] leading-6 text-[var(--admin-muted)]">{body}</p>
      {error ? <p className="order-error">{error}</p> : null}
      <button
        type="button"
        disabled={running}
        onClick={() => void run()}
        className={
          danger
            ? "mt-5 h-11 w-full rounded-full bg-[var(--admin-danger)] text-[14px] text-white disabled:opacity-40"
            : "admin-cta mt-5 h-11 w-full disabled:opacity-40"
        }
      >
        <Spin on={running} />
        {confirmLabel}
      </button>
      <button
        type="button"
        disabled={running}
        onClick={onClose}
        className="mt-2 h-10 w-full text-[13px] text-[var(--admin-muted)] disabled:opacity-40"
      >
        Volver
      </button>
    </Sheet>
  );
}

/** Garantía: por talla (sale ya con la talla nueva, o primero el medidor) o por defecto de fábrica (primero el medidor). */
function WarrantyPickDialog({
  order,
  onClose,
  onConfirm,
}: {
  order: MoraOrder;
  onClose: () => void;
  onConfirm: (opts: {
    lines?: { index: number; qty: number }[];
    reason: "size" | "defect";
    size?: number;
    sizer?: boolean;
  }) => Promise<void>;
}) {
  const rings = order.items.flatMap((item, index) =>
    item.bonus || isAccessoryLine(item) || !isModelId(item.modelId)
      ? []
      : [{ item, index, max: Math.max(1, Math.round(item.qty || 1)) }],
  );
  const totalUnits = rings.reduce((sum, row) => sum + row.max, 0);
  const [reason, setReason] = useState<"size" | "defect" | null>(null);
  const [qty, setQty] = useState<Record<number, number>>({});
  const [pickIndex, setPickIndex] = useState<number | null>(rings.length === 1 ? rings[0].index : null);
  const [size, setSize] = useState<number | null>(null);
  /** Por talla sin saber la talla: va el medidor. Excluyente con `size`. */
  const [sizer, setSizer] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const defectLines = rings
    .map((row) => ({ index: row.index, qty: qty[row.index] ?? 0 }))
    .filter((row) => row.qty > 0);
  const sizeRing = rings.find((row) => row.index === pickIndex);
  const sizeOptions = sizeRing && isModelId(sizeRing.item.modelId) ? products[sizeRing.item.modelId].sizes : [];

  async function run() {
    setError("");
    if (reason === "size") {
      if (!sizeRing) return setError("Elige qué anillo se cambia.");
      if (!size && !sizer) return setError("Elige la talla que le vas a enviar, o Medidor.");
    } else if (reason === "defect") {
      if (totalUnits > 1 && defectLines.length === 0) return setError("Elige qué anillo se repone.");
    } else {
      return;
    }
    setRunning(true);
    try {
      if (reason === "size") {
        await onConfirm({
          reason: "size",
          ...(sizer ? { sizer: true } : { size: size! }),
          lines: [{ index: sizeRing!.index, qty: 1 }],
        });
      } else {
        await onConfirm({ reason: "defect", ...(defectLines.length ? { lines: defectLines } : {}) });
      }
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "No se pudo crear la garantía.");
      setRunning(false);
    }
  }

  return (
    <Sheet busy={running} onClose={onClose}>
      <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--admin-muted)]">{order.orderNumber}</p>
      <h2 className="mt-2 text-[20px] font-semibold tracking-[-0.03em]">
        {reason === null ? "¿Por qué es la garantía?" : reason === "size" ? "Garantía por talla" : "Defecto de fábrica"}
      </h2>
      {reason === null ? (
        <>
          <p className="mt-2 text-[14px] leading-6 text-[var(--admin-muted)]">
            En los dos casos queda un pedido en cero con etiqueta de garantía. No cuenta como venta.
          </p>
          <button type="button" onClick={() => setReason("size")} className="admin-cta mt-5 h-11 w-full">
            Por talla
          </button>
          <button type="button" onClick={() => setReason("defect")} className="order-soft-btn mt-2 h-11 w-full">
            Defecto de fábrica
          </button>
        </>
      ) : null}
      {reason === "size" ? (
        <>
          <p className="mt-2 text-[14px] leading-6 text-[var(--admin-muted)]">
            {sizer
              ? "Primero sale el medidor: al crear la garantía sigues con su guía. La talla nueva se descuenta del inventario cuando se confirme; el anillo que devuelva el cliente entra al apartado Garantías."
              : "Queda pendiente de envío con etiqueta de garantía. La talla nueva se descuenta del inventario ya; el anillo que devuelva el cliente entra al apartado Garantías."}
          </p>
          {rings.length > 1 ? (
            <ul className="mt-4 space-y-2">
              {rings.map((row) => (
                <li key={row.index}>
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => {
                      setPickIndex(row.index);
                      setSize(null);
                      setSizer(false);
                    }}
                    className={`w-full rounded-xl px-3 py-2 text-left text-[14px] ${
                      pickIndex === row.index ? "bg-[var(--admin-ink,#111)] text-white" : "bg-[var(--admin-field)]"
                    }`}
                  >
                    {commerceLineLabel(row.item)}
                  </button>
                </li>
              ))}
            </ul>
          ) : sizeRing ? (
            <p className="mt-4 text-[14px]">{commerceLineLabel({ ...sizeRing.item, qty: 1 })}</p>
          ) : null}
          {sizeRing ? (
            <>
              <p className="mt-4 text-[12px] text-[var(--admin-muted)]">Qué se envía</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {sizeOptions.map((option) => (
                  <button
                    key={option}
                    type="button"
                    disabled={running}
                    aria-pressed={size === option}
                    onClick={() => {
                      setSize(option);
                      setSizer(false);
                    }}
                    className={`h-9 min-w-9 rounded-full px-3 text-[14px] ${
                      size === option ? "bg-[var(--admin-ink,#111)] text-white" : "bg-[var(--admin-field)]"
                    }`}
                  >
                    {option}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={running}
                  aria-pressed={sizer}
                  onClick={() => {
                    setSizer(true);
                    setSize(null);
                  }}
                  className={`h-9 rounded-full px-3 text-[14px] ${
                    sizer ? "bg-[var(--admin-ink,#111)] text-white" : "bg-[var(--admin-field)]"
                  }`}
                >
                  Medidor
                </button>
              </div>
            </>
          ) : null}
        </>
      ) : null}
      {reason === "defect" ? (
        <>
          <p className="mt-2 text-[14px] leading-6 text-[var(--admin-muted)]">
            Primero sale el medidor. El anillo dañado no vuelve al inventario.
          </p>
          {totalUnits > 1 ? (
            <ul className="mt-4 space-y-2">
              {rings.map((row) => {
                const current = qty[row.index] ?? 0;
                return (
                  <li key={row.index} className="flex items-center justify-between gap-3 text-[14px]">
                    <span>{commerceLineLabel(row.item)}</span>
                    <span className="flex items-center gap-2">
                      <button
                        type="button"
                        className="h-8 w-8 rounded-full bg-[var(--admin-field)]"
                        disabled={running || current <= 0}
                        onClick={() => setQty((prev) => ({ ...prev, [row.index]: Math.max(0, current - 1) }))}
                        aria-label="Quitar uno"
                      >
                        −
                      </button>
                      <output className="w-4 text-center">{current}</output>
                      <button
                        type="button"
                        className="h-8 w-8 rounded-full bg-[var(--admin-field)]"
                        disabled={running || current >= row.max}
                        onClick={() => setQty((prev) => ({ ...prev, [row.index]: Math.min(row.max, current + 1) }))}
                        aria-label="Añadir uno"
                      >
                        +
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </>
      ) : null}
      {error ? <p className="order-error">{error}</p> : null}
      {reason !== null ? (
        <button
          type="button"
          disabled={running}
          onClick={() => void run()}
          className="admin-cta mt-5 h-11 w-full disabled:opacity-40"
        >
          <Spin on={running} />
          {reason === "size" && !sizer ? "Hacer garantía" : "Crear garantía"}
        </button>
      ) : null}
      <button
        type="button"
        disabled={running}
        onClick={() => {
          if (reason === null) return onClose();
          setReason(null);
          setError("");
        }}
        className="mt-2 h-10 w-full text-[13px] text-[var(--admin-muted)] disabled:opacity-40"
      >
        Volver
      </button>
    </Sheet>
  );
}

function CopField({
  label,
  hint,
  value,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <label className="mt-4 block">
      <span className="text-[13px] font-medium">{label}</span>
      <span className="mt-1.5 flex h-11 items-center rounded-2xl bg-[var(--admin-field)] px-4">
        <span className="text-[14px] text-[var(--admin-muted)]">$</span>
        <input
          inputMode="numeric"
          value={value ? value.toLocaleString("es-CO") : ""}
          placeholder="0"
          disabled={disabled}
          onChange={(event) => onChange(Number(event.target.value.replace(/\D/g, "")) || 0)}
          className="ml-2 w-full bg-transparent text-[15px] outline-none"
        />
      </span>
      {hint ? <span className="mt-1 block text-[12px] leading-5 text-[var(--admin-muted)]">{hint}</span> : null}
    </label>
  );
}

const FEE_LABEL: Partial<Record<MoraOrder["payment"]["method"], string>> = {
  bold: "Comisión de Bold que no vuelve",
  wompi: "Comisión de Bold que no vuelve",
  addi: "Comisión de Addi que no vuelve",
  sistecredito: "Comisión de Sistecrédito que no vuelve",
  datafono: "Comisión del datáfono que no vuelve",
};

/**
 * Cancelar un pedido pagado: la plata vuelve al cliente, la pieza al inventario y la
 * factura se anula con nota crédito. La comisión y el envío los pones tú.
 */
function RefundDialog({
  order,
  authorizedFetch,
  onClose,
  onDone,
}: {
  order: MoraOrder;
  authorizedFetch: AuthorizedFetch;
  onClose: () => void;
  onDone: (order: MoraOrder) => void;
}) {
  const [preview, setPreview] = useState<RefundPreview | null>(null);
  const [loadError, setLoadError] = useState("");
  const [restock, setRestock] = useState(true);
  const [fee, setFee] = useState(0);
  const [shipping, setShipping] = useState(0);
  const [reason, setReason] = useState("");
  const hasEmail = Boolean(order.customer.email.trim());
  const [notify, setNotify] = useState(hasEmail);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    void authorizedFetch(`/api/admin/orders/${order.id}/refund`)
      .then((res) => res.json())
      .then((data: { ok?: boolean; error?: string; preview?: RefundPreview }) => {
        if (!live) return;
        if (!data.ok || !data.preview) {
          setLoadError(data.error || "No se pudo preparar la devolución.");
          return;
        }
        setPreview(data.preview);
        setFee(data.preview.feeCop);
        setRestock(!data.preview.oversold);
      })
      .catch(() => {
        if (live) setLoadError("No se pudo preparar la devolución.");
      });
    return () => {
      live = false;
    };
  }, [authorizedFetch, order.id]);

  const returned = order.items.filter((item) => item.sku);
  // Lo reservado nunca salió del inventario: no se ofrece devolverlo.
  const reservedUnits = preview?.reservedUnits ?? 0;
  const restockUnits = preview?.restockUnits ?? returned.length;
  const amount = preview?.amountCop ?? 0;
  const loss = (amount > 0 ? fee : 0) + shipping;
  const delivered = order.status === "delivered";
  const who = order.customer.firstName.trim() || "el cliente";
  const method = PAYMENT_METHOD_LABEL[order.payment.method].toLowerCase();
  const guide = hasGuide(order) && !delivered && order.status !== "in_transit";

  async function run() {
    setRunning(true);
    setError("");
    try {
      const res = await authorizedFetch(`/api/admin/orders/${order.id}/refund`, {
        method: "POST",
        body: JSON.stringify({
          action: "cancel",
          restock: restockUnits > 0 && restock,
          feeCop: amount > 0 ? fee : 0,
          shippingCop: shipping,
          reason: reason.trim() || undefined,
          notify: hasEmail && notify,
        }),
      });
      const data = (await res.json()) as { ok: boolean; error?: string; order?: MoraOrder };
      if (!data.ok || !data.order) throw new Error(data.error);
      onDone(data.order);
      onClose();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "No se pudo cancelar.");
      setRunning(false);
    }
  }

  return (
    <Sheet busy={running} onClose={onClose}>
      <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--admin-muted)]">
        {order.orderNumber} · {delivered ? "Devolución" : "Cancelar"}
      </p>
      <h2 className="mt-2 text-[20px] font-semibold tracking-[-0.03em]">
        {delivered ? "¿Registrar la devolución?" : "¿Cancelar y devolver la plata?"}
      </h2>

      {loadError ? <p className="order-error">{loadError}</p> : null}
      {!preview && !loadError ? (
        <p className="mt-3 text-[13px] text-[var(--admin-muted)]">
          <Spin on /> Revisando el pago y la factura…
        </p>
      ) : null}

      {preview ? (
        <>
          <p className="mt-2 text-[14px] leading-6 text-[var(--admin-muted)]">
            {amount > 0
              ? `Le devuelves ${formatMoney(amount)} a ${who} por ${method}. La venta deja de sumar en ventas, estadísticas y Mis anillos.`
              : "Es un regalo: no hay plata que devolver."}
          </p>

          {preview.releasedAddons?.length ? (
            <p className="mt-3 rounded-2xl bg-amber-50 px-4 py-3 text-[13px] leading-5 text-amber-900">
              {order.status === "in_transit"
                ? `${preview.releasedAddons.join(", ")} ya va en esa caja: no la reenvíes. No se cancela: queda como venta independiente.`
                : `${preview.releasedAddons.join(", ")} iba en este envío. No se cancela: queda independiente y hay que enviarlo aparte o cancelarlo desde su venta.`}
            </p>
          ) : null}

          {preview.splitCancelled?.length ? (
            <p className="mt-3 rounded-2xl bg-amber-50 px-4 py-3 text-[13px] leading-5 text-amber-900">
              También se cancela el paquete aparte {preview.splitCancelled.join(", ")}.
            </p>
          ) : null}
          {preview.splitShipped?.length ? (
            <p className="mt-3 rounded-2xl bg-red-50 px-4 py-3 text-[13px] leading-5 text-red-900">
              {preview.splitShipped.join(", ")} ya salió y no se cancela. Ojo: «vuelve a la venta» repone también lo
              que ya salió en ese paquete; desmárcalo si todavía no ha vuelto.
            </p>
          ) : null}
          {preview.extraGuides?.length ? (
            <p className="mt-3 rounded-2xl bg-amber-50 px-4 py-3 text-[13px] leading-5 text-amber-900">
              Guías extra por anular a mano: {preview.extraGuides.join(" · ")}.
            </p>
          ) : null}
          {preview.splitGuides?.length ? (
            <p className="mt-3 rounded-2xl bg-amber-50 px-4 py-3 text-[13px] leading-5 text-amber-900">
              Anula a mano en Heka o Dropi: {preview.splitGuides.join(" · ")}.
            </p>
          ) : null}

          {preview.extraGuides?.length || preview.splitExtraGuides ? (
            <p className="mt-3 rounded-2xl bg-amber-50 px-4 py-3 text-[13px] leading-5 text-amber-900">
              Si la guía extra ya salió, desmarca abajo la devolución al inventario.
            </p>
          ) : null}

          <section className="mt-4 rounded-2xl bg-[var(--admin-field)] p-4">
            <p className="text-[13px] font-medium">Inventario</p>
            {returned.length && restockUnits > 0 ? (
              <label className="mt-2 flex items-start gap-3 text-[13px]">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={restock}
                  disabled={running}
                  onChange={(event) => setRestock(event.target.checked)}
                />
                <span>
                  {returned
                    .filter((item) => !item.backorder)
                    .map((item) => commerceLineLabel(item))
                    .join(" · ")}{" "}
                  vuelve a la venta
                  <span className="mt-0.5 block text-[12px] leading-5 text-[var(--admin-muted)]">
                    {preview.oversold
                      ? "Se pagó sin stock libre: la pieza nunca salió del inventario. Déjalo sin marcar."
                      : "Desmárcalo si llegó dañada o todavía no ha vuelto. La subes en Inventario cuando llegue."}
                    {reservedUnits ? " La talla reservada no había salido del inventario: no vuelve." : ""}
                  </span>
                </span>
              </label>
            ) : (
              <p className="mt-1 text-[12px] leading-5 text-[var(--admin-muted)]">
                {reservedUnits
                  ? "Talla reservada: no había salido del inventario, así que no vuelve nada. La reserva se quita."
                  : "Todavía no tenía talla: no salió ninguna pieza del inventario."}
              </p>
            )}
          </section>

          <section className="mt-3 rounded-2xl bg-[var(--admin-field)] p-4">
            <p className="text-[13px] font-medium">Factura electrónica</p>
            <p className="mt-1 text-[12px] leading-5 text-[var(--admin-muted)]">
              {preview.invoice === "credit_note"
                ? `La factura ${preview.invoiceLabel} ya está en la DIAN y no se puede borrar. Se emite con MATIAS la nota crédito que la anula, y al cliente le llega por correo.`
                : preview.invoice === "in_flight"
                  ? "La factura se está emitiendo ahora mismo. Espera dos minutos y vuelve a abrir esto."
                  : preview.invoice === "unknown"
                    ? `La factura ${preview.invoiceLabel ?? ""} quedó sin respuesta de MATIAS. Igual puedes cancelar: después revisa en MATIAS si salió y, si salió, anúlala con nota crédito desde allá.`
                    : "No se emitió factura: no hay nada que anular."}
            </p>
          </section>

          {amount > 0 ? (
            <CopField
              label={FEE_LABEL[order.payment.method] ?? "Comisión que no vuelve"}
              value={fee}
              disabled={running}
              onChange={setFee}
              hint={
                preview.feeRate > 0
                  ? `Estimada con tu tarifa de ${preview.feeRate.toLocaleString("es-CO")} % en Mis anillos. Ajústala con lo que diga el extracto.`
                  : "Sin comisión configurada para este medio. Escríbela si te cobraron algo."
              }
            />
          ) : null}
          <CopField
            label="Envío que no vuelve"
            value={shipping}
            disabled={running}
            onChange={setShipping}
            hint={
              guide
                ? "Si la guía no se usó, anúlala en Heka o Dropi y no la cuentes aquí."
                : "La guía ya pagada o el envío de vuelta. Opcional."
            }
          />

          <label className="mt-4 block">
            <span className="text-[13px] font-medium">Motivo</span>
            <textarea
              value={reason}
              disabled={running}
              onChange={(event) => setReason(event.target.value)}
              rows={2}
              maxLength={300}
              placeholder="Opcional. Queda en el historial."
              className="mt-1.5 w-full rounded-2xl bg-[var(--admin-field)] px-4 py-3 text-[14px] outline-none"
            />
          </label>

          {hasEmail ? (
            <label className="mt-3 flex items-start gap-3 text-[13px]">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={notify}
                disabled={running}
                onChange={(event) => setNotify(event.target.checked)}
              />
              <span>Avisarle por correo que cancelamos y le devolvemos la plata</span>
            </label>
          ) : null}

          {loss > 0 ? (
            <p className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-[13px] leading-5 text-red-900">
              Lo pones tú: −{formatMoney(loss)}. Queda como gasto en Presupuesto, en Devoluciones, y
              resta en Mis anillos.
            </p>
          ) : null}
        </>
      ) : null}

      {error ? <p className="order-error">{error}</p> : null}
      <button
        type="button"
        disabled={running || !preview || preview.invoice === "in_flight"}
        onClick={() => void run()}
        className="mt-5 h-11 w-full rounded-full bg-[var(--admin-danger)] text-[14px] text-white disabled:opacity-40"
      >
        <Spin on={running} />
        {running
          ? "Cancelando…"
          : amount > 0
            ? `${delivered ? "Registrar devolución" : "Cancelar y devolver"} ${formatMoney(amount)}`
            : "Cancelar pedido"}
      </button>
      <button
        type="button"
        disabled={running}
        onClick={onClose}
        className="mt-2 h-10 w-full text-[13px] text-[var(--admin-muted)] disabled:opacity-40"
      >
        Volver
      </button>
    </Sheet>
  );
}

/** Qué pasó con la plata, la pieza y la factura de un pedido cancelado ya pagado. */
function RefundCard({
  order,
  busy,
  canRefund,
  onRefund,
}: {
  order: MoraOrder;
  busy: string;
  canRefund: boolean;
  onRefund: (action: "credit_note" | "settled") => void;
}) {
  const refund = order.refund!;
  const note = refund.creditNote;
  const invoice = order.invoice;
  const invoiceNumber = invoice ? `${invoice.prefix ?? ""}${invoice.documentNumber ?? ""}` : "";
  const running = (action: "credit_note" | "settled") => busy === `${order.id}:refund:${action}`;
  const needsNote = invoice?.status === "success" && note?.status !== "success" && note?.status !== "pending";
  return (
    <section className="order-logistics">
      <div className="flex items-center justify-between gap-3">
        <p className="order-follow-title">{refund.fromStatus === "delivered" ? "Devolución" : "Cancelado con devolución"}</p>
        {refund.amountCop > 0 ? (
          refund.settledAt ? (
            <span className="order-follow-tag">
              <CheckGlyph />
              Plata devuelta
            </span>
          ) : (
            <span className="order-follow-pending">Falta devolver</span>
          )
        ) : null}
      </div>
      <ul className="mt-3 space-y-1 text-[13px]">
        {refund.amountCop > 0 ? (
          <li className="flex justify-between gap-3">
            <span>Al cliente</span>
            <span>{formatMoney(refund.amountCop)}</span>
          </li>
        ) : null}
        {refund.feeCop > 0 ? (
          <li className="flex justify-between gap-3">
            <span>Comisión que pones tú</span>
            <span>−{formatMoney(refund.feeCop)}</span>
          </li>
        ) : null}
        {refund.shippingCop > 0 ? (
          <li className="flex justify-between gap-3">
            <span>Envío que no vuelve</span>
            <span>−{formatMoney(refund.shippingCop)}</span>
          </li>
        ) : null}
        <li className="text-[var(--admin-muted)]">
          {refund.reservedOnly
            ? "Talla reservada: no había salido del inventario."
            : refund.restocked
              ? "La pieza volvió al inventario."
              : "La pieza no volvió al inventario."}
        </li>
      </ul>
      <p className="order-follow-body">
        {[formatWhen(refund.at), refund.byName, refund.reason].filter(Boolean).join(" · ")}
      </p>

      {note?.status === "success" ? (
        <p className="order-follow-body">
          Factura {invoiceNumber} anulada con la nota crédito {note.prefix}
          {note.documentNumber}.
          {note.pdfUrl ? (
            <>
              {" "}
              <a href={note.pdfUrl} target="_blank" rel="noreferrer" className="underline">
                Ver PDF
              </a>
            </>
          ) : null}
        </p>
      ) : note?.status === "pending" ? (
        <p className="order-follow-body">La nota crédito que anula la factura {invoiceNumber} se está emitiendo.</p>
      ) : note?.status === "failed" ? (
        <p className="order-error">La nota crédito no salió: {note.error ?? "error"}</p>
      ) : invoice?.status === "pending" ? (
        <p className="order-error">
          La factura {invoiceNumber} quedó sin respuesta de MATIAS. Revisa allá si salió y, si salió,
          anúlala con nota crédito desde MATIAS.
        </p>
      ) : null}

      {canRefund && needsNote ? (
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => onRefund("credit_note")}
          className="order-manual-btn is-soft mt-3"
        >
          <Spin on={running("credit_note")} />
          {note ? "Reintentar nota crédito" : "Emitir nota crédito"}
        </button>
      ) : null}

      {refund.amountCop > 0 && refund.settledAt ? (
        <p className="order-follow-body">Devuelta {formatWhen(refund.settledAt)}.</p>
      ) : null}
      {canRefund && refund.amountCop > 0 && !refund.settledAt ? (
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => onRefund("settled")}
          className="admin-cta mt-3 h-11 w-full disabled:opacity-40"
        >
          <Spin on={running("settled")} />
          Ya le devolví {formatMoney(refund.amountCop)}
        </button>
      ) : null}
    </section>
  );
}

function Kpi({
  label,
  value,
  hint,
  alert,
}: {
  label: string;
  value: string;
  hint: string;
  alert?: boolean;
}) {
  return (
    <div className={`ventas-kpi ${alert ? "is-alert" : ""}`}>
      <p className="text-[11px] text-[var(--admin-muted)]">{label}</p>
      <p className="mt-1 text-[22px] font-semibold tracking-[-0.03em]">{value}</p>
      <p className="mt-1 text-[11px] text-[var(--admin-muted)]">{hint}</p>
    </div>
  );
}

function OrderCard({
  order,
  carrier,
  addons,
  ordersById,
  when,
  busy,
  onOpen,
  onCreate,
  onAlistar,
  onEnCurso,
  onEnCamino,
}: {
  order: MoraOrder;
  carrier: string;
  /** Añadiduras de esta venta, de cualquier nivel. */
  addons?: MoraOrder[];
  ordersById: Map<string, MoraOrder>;
  /** Fecha que importa en la vista (creación, talla puesta, entrega o cancelación). */
  when?: string;
  busy: string;
  onOpen: () => void;
  onCreate: () => void;
  onAlistar: () => void;
  onEnCurso: () => void;
  onEnCamino: () => void;
}) {
  const pendingSize = orderNeedsSize(order.items);
  const guideTag = showsGuideTag(order);
  const enCursoOpen = canMarkEnCurso(order);
  const enCurso = enCursoOpen ? order.enCurso : undefined;
  const addonOf = order.meta?.addonOf;
  const guide = guideKindFor(order);
  const local = isLocalDelivery(order);
  // Sin guía del tramo, primero se crea; la guía a mano se escribe en el detalle.
  const camino = enCaminoHasGuide(order) ? enCaminoTarget(order) : null;
  // La del tramo más reciente: con medidor, `order.shipping` puede traer la del medidor.
  const latestGuide = orderGuides(order).at(-1);
  const notes = order.notes?.trim();
  const box = boxContents(order);
  const splitFrom = order.meta?.splitFrom;
  return (
    <li className="ventas-row">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
            <p className="font-medium tracking-[0.02em]">
              {addonOf ? `Añadidura de ${addonRootNumber(order, ordersById)}` : order.orderNumber}
            </p>
            {addonOf ? <p className="text-[11px] text-[var(--admin-muted)]">{order.orderNumber}</p> : null}
            {splitFrom ? (
              <p className="text-[12px] font-medium text-amber-800">Paquete aparte de {splitFrom.orderNumber}</p>
            ) : null}
            <p className="mt-1 text-[14px]">
              {order.customer.firstName} {order.customer.lastName}
            </p>
            <p className="mt-1 text-[13px] text-[var(--admin-muted)]">
              {order.shipping.ciudad || "Sin ciudad"} · {ORDER_CHANNEL_LABEL[order.channel]}
            </p>
            <span className="order-card-items">
              {box.items.slice(0, CARD_ITEM_LINES).map((item, index) => (
                <span key={`${item.key}-${index}`} className="order-card-item">
                  <span>{commerceLineLabel(item)}</span>
                  {item.bonus ? <span className="order-gift-tag">Obsequio</span> : null}
                </span>
              ))}
              {box.items.length > CARD_ITEM_LINES ? (
                <span className="order-card-item order-card-item-more">
                  +{box.items.length - CARD_ITEM_LINES} más
                </span>
              ) : null}
              {(order.meta?.splitOut ?? []).map((part) => (
                <span key={part.childId} className="order-card-item text-amber-800">
                  Va aparte en {part.childNumber}: {splitUnitLabels(order, part.units).join(" · ")}
                </span>
              ))}
              {box.error ? <span className="order-card-item text-amber-800">{box.error}</span> : null}
            </span>
            {(addons ?? []).map((child) => {
              const own = addonOwnNotes(child);
              return (
                <span
                  key={child.id}
                  className={`order-card-addon${child.status === "cancelled" ? " is-cancelled" : ""}`}
                >
                  <span className="order-card-addon-title">
                    Añadidura {child.orderNumber} · {formatMoney(child.totals.total)}
                  </span>
                  <span className="order-card-addon-place">
                    {addonPlaceLabel(child, order.id, ordersById.get(child.meta?.addonOf?.orderId ?? ""))}
                  </span>
                  <span className="order-card-addon-items">
                    {child.items.map((item) => commerceLineLabel(item)).join(" · ")}
                  </span>
                  {child.status !== "cancelled" && child.invoice?.status === "failed" ? (
                    <span className="order-card-addon-error">
                      Factura sin emitir: {child.invoice.error ?? "error"}
                    </span>
                  ) : null}
                  {own ? <span className="order-card-notes-text">{own}</span> : null}
                </span>
              );
            })}
            <p className="mt-2 flex flex-wrap gap-2 text-[11px] text-[var(--admin-muted)]">
              {courtesyLabel(order) ? (
                <span className={`order-courtesy-pill is-${courtesyKind(order)}`}>{courtesyLabel(order)}</span>
              ) : splitFrom ? null : (
                <span>{PAYMENT_METHOD_LABEL[order.payment.method]}</span>
              )}
              {when ? (
                <>
                  {splitFrom ? null : <span>·</span>}
                  <span>{when}</span>
                </>
              ) : null}
              {latestGuide ? (
                <>
                  <span>·</span>
                  <span>
                    {latestGuide.kind === "sizer" ? "Guía del medidor" : "Guía"} {latestGuide.number}
                  </span>
                </>
              ) : null}
              {ridesWithParent(order) ? (
                <>
                  <span>·</span>
                  <span className="text-amber-800">Va con {order.meta?.addonOf?.orderNumber}</span>
                </>
              ) : null}
              {pendingSize ? (
                <>
                  <span>·</span>
                  <span className="text-amber-800">Esperando talla</span>
                </>
              ) : null}
            </p>
            <p className="mt-2 flex flex-wrap gap-1.5">
              {hasBackorder(box.items) ? (
                <span className="order-logistics-tag is-backorder">{BACKORDER_LABEL}</span>
              ) : null}
              {carrier ? <CarrierTag label={carrier} /> : null}
              {order.alistar ? <LogisticsTag kind="alistar" /> : null}
              {guideTag ? <LogisticsTag kind="guide" /> : null}
              {enCurso ? <EnCursoTag at={enCurso.at} /> : null}
              {order.followUp ? <FollowUpTag /> : null}
              <span className="order-logistics-tag is-updated">Actualizado {formatUpdated(order.updatedAt)}</span>
            </p>
            {notes ? (
              <span className="order-card-notes">
                <span className="order-card-notes-label">Observaciones</span>
                <span className="order-card-notes-text">{notes}</span>
              </span>
            ) : null}
        </button>
          <div className="flex flex-col items-end gap-2">
            {splitFrom ? null : <p className="text-[15px] font-medium">{formatMoney(order.totals.total)}</p>}
            <p className="text-[11px] text-[var(--admin-muted)]">{statusLabel(order)}</p>
            {canAlistar(order) && !order.alistar ? (
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={onAlistar}
                className="h-9 rounded-full bg-[var(--admin-field)] px-4 text-[12px] disabled:opacity-40"
              >
                <Spin on={busy === `${order.id}:alistar`} />
                Marcar alistado
              </button>
            ) : null}
            {enCursoOpen && !(enCurso && daysSince(enCurso.at) === 0) ? (
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={onEnCurso}
                className="h-9 rounded-full bg-[var(--admin-field)] px-4 text-[12px] disabled:opacity-40"
              >
                <Spin on={busy === `${order.id}:en_curso`} />
                Sigue en curso
              </button>
            ) : null}
            {guide ? (
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={onCreate}
                className="h-9 rounded-full bg-[#1d1d1f] px-4 text-[12px] text-white disabled:opacity-40"
              >
                <Spin on={busy === `${order.id}:heka:create`} />
                {local
                  ? guide === "sizer"
                    ? "Rótulo del medidor"
                    : orderHasSizer(order.items)
                      ? "Rótulo de los anillos"
                      : "Crear rótulo"
                  : guide === "sizer"
                    ? "Guía del medidor"
                    : orderHasSizer(order.items)
                      ? "Guía de los anillos"
                      : "Crear guía"}
              </button>
            ) : null}
            {camino ? (
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={onEnCamino}
                className="h-9 rounded-full bg-[#1d1d1f] px-4 text-[12px] text-white disabled:opacity-40"
              >
                <Spin on={busy === `${order.id}:status:${camino.to}`} />
                {camino.label}
              </button>
            ) : null}
          </div>
        </div>
    </li>
  );
}

/** El equipo pone la talla cuando el cliente la dice por chat. */
function SizePicker({
  order,
  busy,
  onSave,
}: {
  order: MoraOrder;
  busy: string;
  onSave: (sizes: { index: number; size: number }[]) => void;
}) {
  const lines = order.items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => isSizePending(item) && isModelId(item.modelId));
  const [picks, setPicks] = useState<Record<number, number>>({});
  if (lines.length === 0) return null;
  const complete = lines.every(({ index }) => picks[index]);
  const skipsSizer = !sizerSent(order);
  // El aviso va antes de elegir: cuenta como si cada talla pendiente ya estuviera puesta.
  const voidsGuide = voidsSizerGuide(
    order,
    order.items.map((item) => (isSizePending(item) ? { ...item, size: 1 } : item)),
    true,
  );
  return (
    <div className="order-manual">
      <p className="order-manual-label">
        ¿Ya sabes la talla? Ponla tú
        {voidsGuide
          ? ` y ${voidSizerGuideAdvice(order)}.`
          : skipsSizer
            ? " y el pedido sigue sin enviar el medidor."
            : " y siguen los anillos."}
      </p>
      {lines.map(({ item, index }) => (
        <div key={item.key} className="order-manual-row">
          <select
            value={picks[index] ?? ""}
            disabled={Boolean(busy)}
            onChange={(event) => setPicks({ ...picks, [index]: Number(event.target.value) })}
            className="order-manual-input"
            aria-label={`Talla de ${commerceLineLabel(item)}`}
          >
            <option value="">
              {lines.length > 1 ? `${commerceLineLabel(item)} · talla` : "Elige la talla"}
            </option>
            {products[item.modelId as ModelId].sizes.map((size) => (
              <option key={size} value={size}>
                Talla {size}
              </option>
            ))}
          </select>
        </div>
      ))}
      <button
        type="button"
        disabled={Boolean(busy) || !complete}
        onClick={() => onSave(lines.map(({ index }) => ({ index, size: picks[index] })))}
        className="admin-cta mt-3 h-11 w-full disabled:opacity-40"
      >
        <Spin on={busy === `${order.id}:size`} />
        Guardar talla
      </button>
    </div>
  );
}

function FollowUpTag() {
  return (
    <span className="order-follow-tag">
      <CheckGlyph />
      Seguimiento
    </span>
  );
}

function LogisticsTag({ kind }: { kind: "alistar" | "guide" }) {
  return (
    <span className={`order-logistics-tag is-${kind}`}>
      {kind === "alistar" ? "Alistado" : "Guía creada"}
    </span>
  );
}

function enCursoWhen(at: number) {
  const days = daysSince(at);
  return days === 0 ? "hoy" : days === 1 ? "ayer" : `hace ${days} d`;
}

/** Verde si se revisó hoy; gris desde ayer, para saber a cuál le falta seguimiento. */
function EnCursoTag({ at }: { at: number }) {
  const today = daysSince(at) === 0;
  return (
    <span className={`order-logistics-tag is-en-curso ${today ? "is-today" : ""}`}>
      {today ? "Sigue en curso" : `Sigue en curso · ${enCursoWhen(at)}`}
    </span>
  );
}

/** Transportadora con la que sale el paquete que está por despachar. */
function CarrierTag({ label }: { label: string }) {
  return (
    <span className="order-logistics-tag is-carrier">
      <TruckGlyph />
      {label}
    </span>
  );
}

/**
 * Etiquetas internas para logística. «Guía creada» y la transportadora salen solas;
 * «Alistado» y «Sigue en curso» las pone el equipo.
 */
function LogisticsCard({
  order,
  carrier,
  busy,
  onAlistar,
  onEnCurso,
}: {
  order: MoraOrder;
  carrier: string;
  busy: string;
  onAlistar: () => void;
  onEnCurso: () => void;
}) {
  const mark = order.alistar;
  const guideTag = showsGuideTag(order);
  const enCursoOpen = canMarkEnCurso(order);
  const enCurso = enCursoOpen ? order.enCurso : undefined;
  const enCursoToday = Boolean(enCurso && daysSince(enCurso.at) === 0);
  return (
    <section className="order-logistics">
      <div className="flex items-center justify-between gap-3">
        <p className="order-follow-title">Etiquetas internas</p>
        <div className="flex flex-wrap justify-end gap-1.5">
          {carrier ? <CarrierTag label={carrier} /> : null}
          {mark ? <LogisticsTag kind="alistar" /> : null}
          {guideTag ? <LogisticsTag kind="guide" /> : null}
          {enCurso ? <EnCursoTag at={enCurso.at} /> : null}
          {!mark && !guideTag && !carrier && !enCurso ? (
            <span className="order-follow-pending">Sin etiquetas</span>
          ) : null}
        </div>
      </div>
      {mark ? (
        <p className="order-follow-body">
          {["Alistado", formatWhen(mark.at), mark.byName].filter(Boolean).join(" · ")}
        </p>
      ) : null}
      {enCurso ? (
        <p className="order-follow-body">
          {["Sigue en curso", formatWhen(enCurso.at), enCurso.byName].filter(Boolean).join(" · ")}
        </p>
      ) : null}
      {mark || canAlistar(order) || (enCursoOpen && !enCursoToday) ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {mark || canAlistar(order) ? (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={onAlistar}
              className="order-manual-btn is-soft"
            >
              <Spin on={busy === `${order.id}:alistar`} />
              {mark ? "Quitar alistado" : "Marcar alistado"}
            </button>
          ) : null}
          {enCursoOpen && !enCursoToday ? (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={onEnCurso}
              className="order-manual-btn is-soft"
            >
              <Spin on={busy === `${order.id}:en_curso`} />
              {enCurso ? "Sigue en curso hoy" : "Marcar sigue en curso"}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/**
 * Observación interna de la venta. El cliente no la ve (no sale en la vista pública ni en la
 * línea de tiempo). Si la venta se actualiza por otra acción, el borrador sin guardar se respeta.
 */
function NotesCard({ order, onSave }: { order: MoraOrder; onSave: (notes: string) => Promise<void> }) {
  const saved = order.notes ?? "";
  const [draft, setDraft] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [error, setError] = useState("");
  const base = useRef(saved);

  useEffect(() => {
    if (saved === base.current) return;
    const previous = base.current;
    base.current = saved;
    setDraft((current) => (current === previous ? saved : current));
  }, [saved]);

  const length = draft.trim().length;
  const tooLong = length > ORDER_NOTES_MAX;
  const dirty = draft.trim() !== saved.trim();

  async function save() {
    const sent = draft;
    setSaving(true);
    setError("");
    try {
      await onSave(sent.trim());
      setDraft((current) => (current === sent ? sent.trim() : current));
      setSavedFlash(true);
      window.setTimeout(() => setSavedFlash(false), 2000);
    } catch (failure) {
      setError(
        failure instanceof Error && failure.message ? failure.message : "No se pudo guardar la observación.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="order-notes">
      <div className="flex items-center justify-between gap-3">
        <p className="order-follow-title">Observaciones</p>
        <span className={`order-notes-count ${tooLong ? "is-over" : ""}`}>
          {length}/{ORDER_NOTES_MAX}
        </span>
      </div>
      <textarea
        className="order-notes-field"
        rows={3}
        value={draft}
        disabled={saving}
        placeholder="Comentario interno. El cliente no lo ve."
        aria-label="Observaciones de la venta"
        onChange={(event) => {
          setDraft(event.target.value);
          if (error) setError("");
          if (savedFlash) setSavedFlash(false);
        }}
      />
      {tooLong ? (
        <p className="order-follow-note">La observación puede tener hasta {ORDER_NOTES_MAX} caracteres.</p>
      ) : null}
      {error ? <p className="order-error">{error}</p> : null}
      <div className="mt-3 flex items-center justify-end gap-3">
        {savedFlash && !dirty ? <p className="order-follow-note">Guardada</p> : null}
        <button
          type="button"
          disabled={!dirty || tooLong || saving}
          onClick={() => void save()}
          className="order-manual-btn is-soft"
        >
          <Spin on={saving} />
          {saving ? "Guardando…" : !draft.trim() && saved.trim() ? "Borrar observación" : "Guardar"}
        </button>
      </div>
    </section>
  );
}

/** Cédula del cliente con copia en un toque (facturas, transportadora, domiciliario). */
function DocumentLine({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  if (!value) return <p className="text-[var(--admin-muted)]">Sin cédula</p>;
  return (
    <p className="flex items-center gap-2 text-[var(--admin-muted)]">
      <span>{value}</span>
      <button
        type="button"
        onClick={() =>
          void navigator.clipboard
            ?.writeText(value.replace(/^\S+\s+/, ""))
            .then(() => setCopied(true))
            .catch(() => undefined)
        }
        className="text-[12px] text-[#1d1d1f] underline"
      >
        {copied ? "Copiada" : "Copiar"}
      </button>
    </p>
  );
}

/** Número de guía a la vista, con copia y rastreo en la página de la transportadora. */
function GuideCard({ guide }: { guide: LegGuide }) {
  const [copied, setCopied] = useState<"" | "copy" | "track">("");
  const carrier = guide.carrierLabel;
  const tracking = guide.tracking;
  function copy(why: "copy" | "track") {
    void navigator.clipboard
      ?.writeText(guide.number)
      .then(() => setCopied(why))
      .catch(() => undefined);
  }
  return (
    <section className="order-guide">
      <p className="order-guide-kicker">
        {guide.title}
        {carrier ? ` · ${carrier}` : ""}
      </p>
      <div className="order-guide-row">
        <p className="order-guide-number">{guide.number}</p>
        <button type="button" className="order-guide-copy" onClick={() => copy("copy")}>
          {copied === "copy" ? "Copiada" : "Copiar"}
        </button>
      </div>
      {guide.statusLabel ? <p className="order-guide-status">{guide.statusLabel}</p> : null}
      {tracking ? (
        <a
          href={tracking.url}
          target="_blank"
          rel="noreferrer"
          onClick={() => {
            if (!tracking.prefilled) copy("track");
          }}
          className="order-soft-btn mt-3"
        >
          {tracking.search ? "Hacer rastreo (buscar la guía)" : `Hacer rastreo${carrier ? ` en ${carrier}` : ""}`}
        </a>
      ) : null}
      {copied === "track" ? (
        <p className="order-guide-hint">Guía copiada. Pégala en la página de {carrier || "la transportadora"}.</p>
      ) : null}
    </section>
  );
}

/** Guías creadas que no quedaron en la venta: hay que revisarlas antes de crear otra. */
function UnattachedGuides({ order }: { order: MoraOrder }) {
  return unattachedGuides(order).map((guide) => (
    <p key={guide} role="alert" className="order-error">
      {guide} {UNATTACHED_GUIDE_MARK}. Revísala antes de crear otra.
    </p>
  ));
}

/** Guías descartadas al cambiar el destino: se anulan a mano. Con guía nueva, si el correo salió. */
function DiscardedGuidesCard({ order }: { order: MoraOrder }) {
  const discarded = order.discardedGuides ?? [];
  if (discarded.length === 0) return null;
  const notices = (["rings", "sizer"] as const).flatMap((kind) => {
    if (!discarded.some((guide) => guide.leg === kind) || !liveGuide(order, kind)?.number) return [];
    const sent =
      kind === "sizer"
        ? order.emails?.sizerGuideReadySentAt || order.emails?.sizerDispatchedSentAt
        : order.emails?.guideReadySentAt || order.emails?.dispatchedSentAt;
    const what = kind === "sizer" ? "guía nueva del medidor" : "guía nueva";
    return [
      sent
        ? `Correo al cliente con la ${what}: enviado.`
        : `Correo al cliente con la ${what}: todavía no ha salido. Actualiza en un momento y, si sigue igual, avísale.`,
    ];
  });
  return (
    <section className="order-guide mt-3">
      <p className="order-guide-kicker">Guías descartadas</p>
      <p className="order-guide-hint">Verifica que estén anuladas.</p>
      <ul className="mt-2 space-y-2 text-[13px]">
        {discarded.map((guide) => (
          <li key={`${guide.at}-${guide.leg}`}>
            {guide.provider === "mora" ? "Bota el " : ""}
            <span className="font-medium">
              {guideRefs({ number: guide.number ?? "", dropiOrderId: guide.dropiOrderId ?? "", provider: guide.provider })}
            </span>
            {guide.provider === "mora" ? "" : ` en ${guideProviderLabel(guide.provider)}`}
            {guide.carrierLabel && guide.provider !== "mora" ? ` (${guide.carrierLabel})` : ""}
            <span className="block text-[12px] text-[var(--admin-muted)]">
              {formatWhen(guide.at)} · iba a {guide.previousAddress}
            </span>
          </li>
        ))}
      </ul>
      {notices.map((notice) => (
        <p key={notice} className="order-guide-hint">
          {notice}
        </p>
      ))}
    </section>
  );
}

/** Mensaje «Post-entrega» por WhatsApp en un clic, y la etiqueta de que ya se hizo. */
function FollowUpCard({
  order,
  busy,
  error,
  crmHref,
  onAction,
}: {
  order: MoraOrder;
  busy: string;
  error: string;
  crmHref: string | null;
  onAction: (action: FollowUpAction) => void;
}) {
  const done = order.followUp;
  const open = canFollowUp(order);
  const hasPhone = order.customer.phone.replace(/\D/g, "").length >= 10;
  const running = (action: FollowUpAction) => busy === `${order.id}:follow:${action}`;
  return (
    <section className={`order-follow ${done ? "is-done" : ""}`}>
      <div className="flex items-center justify-between gap-3">
        <p className="order-follow-title">Seguimiento de entrega</p>
        {done ? <FollowUpTag /> : <span className="order-follow-pending">Pendiente</span>}
      </div>
      <p className="order-follow-body">
        {done
          ? [
              done.via === "whatsapp" ? "Mensaje enviado por WhatsApp" : "Marcado a mano",
              formatWhen(done.at),
              done.byName,
              done.count && done.count > 1 ? `${done.count} envíos` : "",
            ]
              .filter(Boolean)
              .join(" · ")
          : order.status === "delivered"
            ? "Ya le llegó. Pregúntale cómo le fue con su Mora."
            : "Va en camino. Lo ideal es escribirle cuando la transportadora lo entregue."}
      </p>
      <details className="order-follow-preview">
        <summary>Ver el mensaje</summary>
        <p>{followUpPreview(order)}</p>
      </details>

      {open && !done ? (
        <>
          <button
            type="button"
            disabled={Boolean(busy) || !hasPhone}
            onClick={() => onAction("whatsapp")}
            className="admin-cta mt-3 h-11 w-full disabled:opacity-40"
          >
            <Spin on={running("whatsapp")} />
            {running("whatsapp") ? "Enviando por WhatsApp…" : "Hacer seguimiento de entrega"}
          </button>
          {!hasPhone ? (
            <p className="order-follow-note">El pedido no tiene celular. Escríbele por otro lado y márcalo.</p>
          ) : null}
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => onAction("manual")}
            className="order-step-link mt-3"
          >
            <Spin on={running("manual")} />
            Ya le escribí por otro lado · marcar como seguimiento
          </button>
        </>
      ) : null}

      {done ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {crmHref ? (
            <Link href={crmHref} className="order-manual-btn is-soft inline-flex items-center">
              Ver chat
            </Link>
          ) : null}
          {open && hasPhone ? (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => onAction("resend")}
              className="order-manual-btn is-soft"
            >
              <Spin on={running("resend")} />
              Reenviar
            </button>
          ) : null}
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => onAction("clear")}
            className="order-manual-btn is-soft"
          >
            <Spin on={running("clear")} />
            Quitar etiqueta
          </button>
        </div>
      ) : null}

      {error ? <p className="order-error">{error}</p> : null}
    </section>
  );
}

/** Venta entregada, que no es regalo ni garantía, con al menos un anillo: admite garantía de fábrica. */
function canOpenWarranty(order: MoraOrder) {
  return (
    order.status === "delivered" &&
    !courtesyLabel(order) &&
    !order.meta?.splitFrom &&
    order.items.some((item) => !item.bonus && !isAccessoryLine(item))
  );
}

/**
 * Garantía de fábrica. En la venta original: crear, ver la garantía y marcar el anillo dañado.
 * En la garantía: enlace a la venta y el mismo botón. Los botones son del super admin.
 */
function WarrantyCard({
  order,
  linkedNumber,
  linkedStatus,
  busy,
  canManage,
  onCreate,
  onReceived,
  onOpen,
}: {
  order: MoraOrder;
  linkedNumber: string;
  linkedStatus: string;
  busy: string;
  canManage: boolean;
  onCreate: () => void;
  onReceived: () => void;
  onOpen: (id: string) => void;
}) {
  const parentId = order.meta?.warranty?.parentOrderId;
  const childId = order.meta?.warrantyOrderId;
  const damagedAt = order.meta?.warranty?.damagedReceivedAt;
  const warrantyClosed = linkedStatus === "delivered" || linkedStatus === "cancelled";
  // Si la garantía no está en la lista, el servidor decide si se puede abrir otra.
  const open = parentId ? order.status !== "cancelled" : Boolean(childId) && !warrantyClosed;
  const eligible =
    !parentId && canManage && canOpenWarranty(order) && (!childId || warrantyClosed || linkedStatus === "");
  if (!parentId && !childId && !eligible) return null;

  // El hijo lo trae en su meta. La venta original guarda la fecha de la garantía abierta, no la del historial.
  const received = parentId ? Boolean(damagedAt) : Boolean(order.meta?.warrantyDamagedAt);

  return (
    <section className="order-warranty mt-4 rounded-2xl bg-[var(--admin-field)] p-4 text-[13px]">
      <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--admin-muted)]">Garantía</p>
      {parentId ? (
        <button type="button" onClick={() => onOpen(parentId)} className="order-step-link mt-2">
          Ver venta original{linkedNumber ? ` ${linkedNumber}` : ""}
        </button>
      ) : null}
      {childId ? (
        <button type="button" onClick={() => onOpen(childId)} className="order-step-link mt-2">
          Ver garantía{linkedNumber ? ` ${linkedNumber}` : ""}
        </button>
      ) : null}
      {childId && order.status === "cancelled" ? (
        <p className="mt-2 text-[12px] text-amber-900">
          Esta venta está cancelada y su garantía sigue abierta.
        </p>
      ) : null}
      {open && canManage && !(parentId && order.status === "cancelled") ? (
        received ? (
          <p className="mt-2 text-[var(--admin-muted)]">Anillo dañado recibido</p>
        ) : (
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={onReceived}
            className="order-soft-btn mt-3"
          >
            Llegó el anillo devuelto
          </button>
        )
      ) : null}
      {eligible ? (
        <button type="button" disabled={Boolean(busy)} onClick={onCreate} className="order-soft-btn mt-3">
          Garantía
        </button>
      ) : null}
    </section>
  );
}

/** Los dos lados de un envío repartido, con «Volver a juntar» mientras ninguno tenga guía ni haya salido. */
function SplitCard({
  order,
  ordersById,
  busy,
  onRejoin,
  onOpen,
}: {
  order: MoraOrder;
  ordersById: Map<string, MoraOrder>;
  busy: string;
  onRejoin: (parent: MoraOrder, child: MoraOrder) => void;
  onOpen: (id: string) => void;
}) {
  if (!isSplitPackage(order)) return null;
  const from = order.meta?.splitFrom;
  const parent = from ? ordersById.get(from.orderId) : order;
  const rejoinButton = (child: MoraOrder | undefined) =>
    parent && child && canRejoin(parent, child) ? (
      <button type="button" disabled={Boolean(busy)} onClick={() => onRejoin(parent, child)} className="order-soft-btn mt-2">
        Volver a juntar
      </button>
    ) : null;
  return (
    <section className="order-warranty mt-4 rounded-2xl bg-[var(--admin-field)] p-4 text-[13px]">
      <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--admin-muted)]">
        {from ? "Paquete aparte" : "Paquetes aparte"}
      </p>
      {from ? (
        <>
          <button type="button" onClick={() => onOpen(from.orderId)} className="order-step-link mt-2">
            Ver pedido original {from.orderNumber}
          </button>
          {rejoinButton(order)}
        </>
      ) : (
        (order.meta?.splitOut ?? []).map((part) => {
          const child = ordersById.get(part.childId);
          return (
            <div key={part.childId} className="mt-2">
              <button type="button" onClick={() => onOpen(part.childId)} className="order-step-link">
                {part.childNumber}
                {child ? ` · ${statusLabel(child)}` : ""}
              </button>
              <p className="text-[12px]">{splitUnitLabels(order, part.units).join(" · ")}</p>
              {rejoinButton(child)}
            </div>
          );
        })
      )}
    </section>
  );
}

/** Ventas enlazadas de «Añadir artículo»: en la original, sus hijas; en la hija, la original. */
function AddonCard({
  order,
  addons,
  ordersById,
  onOpen,
}: {
  order: MoraOrder;
  addons: MoraOrder[];
  ordersById: Map<string, MoraOrder>;
  onOpen: (id: string) => void;
}) {
  const parent = order.meta?.addonOf;
  if (!parent && addons.length === 0) return null;
  const root = addonRoot(order, ordersById);
  return (
    <section className="order-warranty mt-4 rounded-2xl bg-[var(--admin-field)] p-4 text-[13px]">
      <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--admin-muted)]">Ventas enlazadas</p>
      {parent ? (
        <>
          <button
            type="button"
            onClick={() => onOpen(root.id === order.id ? parent.orderId : root.id)}
            className="order-step-link mt-2"
          >
            Ver venta original {addonRootNumber(order, ordersById)}
          </button>
          {parent.withShipment ? <p className="mt-2">Va con {parent.orderNumber}. No lleva guía propia.</p> : null}
          {parent.released ? (
            <p className="mt-2 text-[12px] text-amber-900">
              {parent.orderNumber} se canceló: esta venta quedó independiente,{" "}
              {order.status === "in_transit" ? "ya va en esa caja: no la reenvíes." : "revisa su envío."}
            </p>
          ) : null}
        </>
      ) : null}
      {addons.map((child) => (
        <div key={child.id} className="mt-2">
          <button type="button" onClick={() => onOpen(child.id)} className="order-step-link">
            {child.orderNumber} · {formatMoney(child.totals.total)} · {PAYMENT_METHOD_LABEL[child.payment.method]}
          </button>
          <p className="text-[12px]">{child.items.map((item) => commerceLineLabel(item)).join(" · ")}</p>
          <p className="text-[12px] text-[var(--admin-muted)]">
            {child.status === "cancelled"
              ? "Cancelada"
              : child.invoice?.status === "success"
                ? `Factura ${child.invoice.prefix ?? ""}${child.invoice.documentNumber ?? ""}`
                : child.invoice?.status === "failed"
                  ? `Factura sin emitir: ${child.invoice.error ?? "error"}`
                  : "Factura pendiente"}
            {!ridesWithParent(child)
              ? ""
              : child.meta?.addonOf?.orderId === order.id
                ? " · va en este envío"
                : ` · va con ${child.meta?.addonOf?.orderNumber}`}
          </p>
          {child.status !== "cancelled" && child.invoice?.status === "failed" ? (
            <p className="text-[12px] text-amber-900" role="alert">
              Emítela a mano en MATIAS; no vuelvas a crear la venta.
            </p>
          ) : null}
        </div>
      ))}
    </section>
  );
}

/** Enlace de la página navideña del regalo, uno por anillo. */
function GiftReceiptLinks({ orderId, rings }: { orderId: string; rings: GiftReceiptRing[] }) {
  const { authorizedFetch } = useAdminAuth();
  const [copied, setCopied] = useState<number | null>(null);
  const [error, setError] = useState("");
  if (rings.length === 0) return null;

  async function giftUrl(index: number) {
    const res = await authorizedFetch(`/api/admin/orders/${orderId}/gift-link`, { method: "POST" });
    const data = (await res.json()) as { ok: boolean; error?: string; path?: string };
    if (!data.ok || !data.path) throw new Error(data.error ?? "No pudimos crear el enlace.");
    return `${window.location.origin}${data.path}${index > 0 ? `?a=${index}` : ""}`;
  }

  async function copy(index: number) {
    setError("");
    setCopied(null);
    try {
      await copyDeferred(giftUrl(index));
      setCopied(index);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos copiar el enlace.");
    }
  }

  async function open(index: number) {
    setError("");
    // La pestaña se abre ya, dentro del clic; el enlace llega después.
    const tab = window.open("", "_blank");
    try {
      const url = await giftUrl(index);
      if (tab) {
        tab.opener = null;
        tab.location.replace(url);
      } else {
        window.location.assign(url);
      }
    } catch (err) {
      tab?.close();
      setError(err instanceof Error ? err.message : "No pudimos abrir el enlace.");
    }
  }

  return (
    <div className="order-paylink">
      <p>Comprobante de regalo: página navideña para quien recibe el anillo. No muestra precio ni datos.</p>
      {rings.map((ring, index) => (
        <div key={index}>
          {rings.length > 1 ? <p className="mt-2 font-medium">{giftReceiptRingName(ring)}</p> : null}
          <div className="order-gift-actions">
            <button type="button" className="order-soft-btn" onClick={() => void copy(index)}>
              {copied === index ? "Enlace copiado" : "Copiar link de regalo"}
            </button>
            <button type="button" className="order-soft-btn" onClick={() => void open(index)}>
              Abrir
            </button>
          </div>
        </div>
      ))}
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}

function OrderDrawer({
  order,
  carrier,
  tracking,
  setTracking,
  busy,
  opening,
  guideUrl,
  hekaError,
  followError,
  onFollowUp,
  onClose,
  onStatus,
  canRefund,
  onAsk,
  onRefund,
  onHeka,
  onView,
  onAlistar,
  onSaveNotes,
  onEnCurso,
  onEnCamino,
  onSize,
  onSizerDelivered,
  onEdit,
  onAddress,
  linkedNumber,
  linkedStatus,
  onRejoin,
  onWarranty,
  onWarrantyReceived,
  onOpenOrder,
  addons,
  ordersById,
  lagging,
  extraGuides,
}: {
  order: MoraOrder;
  carrier: string;
  /** Botón y lista de guías a otra dirección. */
  extraGuides: ReactNode;
  /** Añadiduras de «Añadir artículo», de cualquier nivel. */
  addons: MoraOrder[];
  ordersById: Map<string, MoraOrder>;
  /** Añadidura que viaja con otra venta que ya avanzó sin ella. */
  lagging: boolean;
  tracking: string;
  setTracking: (value: string) => void;
  busy: string;
  opening: string[];
  /** Enlace a la guía cuando el navegador bloqueó la pestaña. */
  guideUrl: string;
  hekaError: string;
  followError: string;
  onFollowUp: (action: FollowUpAction) => void;
  onClose: () => void;
  onStatus: (status: OrderStatus) => void;
  canRefund: boolean;
  onAsk: (kind: AskKind) => void;
  onRefund: (action: "credit_note" | "settled") => void;
  onHeka: (action: "create" | "refresh") => void;
  onView: (leg?: "sizer" | "rings") => void;
  onAlistar: () => void;
  onSaveNotes: (notes: string) => Promise<void>;
  onEnCurso: () => void;
  onEnCamino: () => void;
  onSize: (sizes: { index: number; size: number }[]) => void;
  onSizerDelivered: () => void;
  /** Solo super admin y con la venta pagada: cambiar piezas y añadir obsequios. */
  onEdit?: () => void;
  /** Solo super admin: cambiar ciudad y dirección de entrega. */
  onAddress?: () => void;
  /** Número de la venta o de la garantía enlazada, si ya está en la lista. */
  linkedNumber: string;
  linkedStatus: string;
  onRejoin: (parent: MoraOrder, child: MoraOrder) => void;
  onWarranty: () => void;
  onWarrantyReceived: () => void;
  onOpenOrder: (id: string) => void;
}) {
  const phone = order.customer.phone.replace(/\D/g, "");
  const crmHref =
    order.conversationId || phone
      ? `/superadmin/crm?c=${order.conversationId || (phone.startsWith("57") ? phone : `57${phone}`)}`
      : null;
  // Para clientes sin chat en el CRM: abre «Nuevo chat» con el celular y el nombre de la venta.
  const customerName = `${order.customer.firstName} ${order.customer.lastName}`.trim();
  const newChatHref = phone
    ? `/superadmin/crm?desk=sales&nuevo=${encodeURIComponent(phone)}&nombre=${encodeURIComponent(customerName)}`
    : null;
  const { steps, next } = orderJourney(order);
  const packageExtraRows = addonPackageItems(order.id, addons);
  const splitFrom = order.meta?.splitFrom;
  const box = boxContents(order);
  const camino = enCaminoTarget(order);
  const pendingSize =
    orderNeedsSize(order.items) && (order.status === "paid" || order.status === "sizer_transit");
  // Sin pasar por «en camino»: entregado en mano o la transportadora no avisó.
  const rides = ridesWithParent(order);
  const deliverByHand =
    !rides &&
    (order.status === "paid" || order.status === "sizer_transit") &&
    !orderNeedsSize(order.items) &&
    !sizerPending(order) &&
    !correctedMeterTraveling(order);
  // Envío local (Cali o Jamundí) con rótulo de Mora: el domiciliario lo entrega el mismo día, se puede marcar entregado ya.
  const localDeliver =
    deliverByHand && camino?.kind === "rings" && isLocalLeg(order.shipments?.rings) && Boolean(ringsGuideId(order));
  const [copied, setCopied] = useState(false);
  // Venta manual por enlace que aún no se paga.
  const payUrl =
    order.status === "awaiting_payment" && order.meta?.payLink && typeof window !== "undefined"
      ? `${window.location.origin}${payLinkPath(order.orderNumber)}`
      : "";
  const invoiceLine =
    order.invoice?.status === "success"
      ? `Factura ${order.invoice.prefix ?? ""}${order.invoice.documentNumber ?? ""}${
          order.refund?.creditNote?.status === "success" ? " · anulada" : ""
        }`
      : order.invoice?.status === "failed"
        ? `Factura sin emitir: ${order.invoice.error ?? "error"}`
        : order.meta?.invoiceRequested && order.status === "awaiting_payment"
          ? "Factura electrónica al recibir el pago"
          : "";
  const sizerGuide = Boolean(order.shipments?.sizer?.hekaGuideId);
  const ringsGuide = Boolean(ringsGuideId(order));
  // Los anillos primero: es la guía que el cliente pregunta.
  const guides = orderGuides(order).reverse();
  const caminoReady = enCaminoHasGuide(order) || Boolean(tracking.trim());
  const sizerLocal = isLocalLeg(order.shipments?.sizer);
  const ringsLocal = isLocalLeg(order.shipments?.rings);
  const idDocument = order.customer.documentNumber?.trim()
    ? `${order.customer.documentType?.trim() || "CC"} ${order.customer.documentNumber.trim()}`
    : "";
  const canRefreshHeka =
    (order.status === "sizer_transit" || order.status === "in_transit") &&
    !isLocalLeg(order.shipments?.[trackedKind(order)]) &&
    Boolean(
      order.shipments?.rings?.trackingNumber ||
        order.shipments?.sizer?.trackingNumber ||
        order.shipping.trackingNumber,
    );

  return (
    <div className="admin-drawer-backdrop" onClick={onClose}>
      <aside className="admin-drawer" onClick={(event) => event.stopPropagation()}>
        {/* En el celular la hoja tapa casi todo el fondo: sin la X no hay dónde tocar para salir. */}
        <button type="button" className="admin-drawer-close" onClick={onClose} aria-label="Cerrar venta">
          <CloseGlyph />
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--admin-muted)]">
            {courtesyLabel(order) ? `${courtesyLabel(order)} · ` : ""}
            {statusLabel(order)}
          </p>
          {carrier ? <CarrierTag label={carrier} /> : null}
        </div>
        <h2 className="mt-2 font-display text-3xl tracking-[-0.04em]">{order.orderNumber}</h2>
        <p className="mt-1 text-[13px] text-[var(--admin-muted)]">
          {ORDER_CHANNEL_LABEL[order.channel]} · {formatWhen(order.createdAt)}
        </p>
        {splitFrom ? (
          <p className="mt-1 text-[13px] font-medium text-amber-800">Paquete aparte de {splitFrom.orderNumber}</p>
        ) : null}

        <section className="mt-6 rounded-2xl bg-[var(--admin-field)] p-4 text-[13px]">
          <p className="font-medium">
            {order.customer.firstName} {order.customer.lastName}
          </p>
          <p className="mt-1 text-[var(--admin-muted)]">{order.customer.email || "Sin correo"}</p>
          <p className="text-[var(--admin-muted)]">{order.customer.phone || "Sin teléfono"}</p>
          <DocumentLine value={idDocument} />
          <p className="mt-3">
            {order.shipping.direccion || "Sin dirección"}
            <br />
            {order.shipping.ciudad}
            {order.shipping.departamento ? `, ${order.shipping.departamento}` : ""}
          </p>
          {order.shipping.referencia ? (
            <p className="text-[var(--admin-muted)]">{order.shipping.referencia}</p>
          ) : null}
          {onAddress ? (
            <button type="button" disabled={Boolean(busy)} onClick={onAddress} className="order-edit-btn mt-3">
              Editar destino
            </button>
          ) : null}
          {splitFrom && canRefund && order.status !== "delivered" && order.status !== "cancelled" ? (
            <p className="mt-3 text-[12px] text-[var(--admin-muted)]">
              Para cambiar el destino, cámbialo desde la venta original{" "}
              <button type="button" onClick={() => onOpenOrder(splitFrom.orderId)} className="order-step-link">
                {splitFrom.orderNumber}
              </button>
            </p>
          ) : null}
        </section>

        <div className="mt-6 flex items-center justify-between gap-3">
          <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--admin-muted)]">Piezas</p>
          {onEdit ? (
            <button type="button" disabled={Boolean(busy)} onClick={onEdit} className="order-edit-btn">
              <svg aria-hidden viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M10.5 2.5l3 3L6 13H3v-3l7.5-7.5z" />
              </svg>
              {isSplitPackage(order) ? "Añadir artículo" : "Editar venta"}
            </button>
          ) : null}
        </div>
        <ul className="mt-2 space-y-2 text-sm">
          {order.items.map((item, index) => (
            <li key={`${item.key}-${index}`} className="flex justify-between gap-3">
              <span>
                {commerceLineLabel(item)}
                {item.backorder ? (
                  <span className="block text-[12px] font-medium text-amber-800">{BACKORDER_LABEL}</span>
                ) : null}
                {(order.meta?.splitOut ?? []).flatMap((part) =>
                  part.units
                    .filter((unit) => unit.index === index)
                    .map((unit) => (
                      <span key={part.childId} className="block text-[12px] text-amber-800">
                        {unit.qty < item.qty ? `${unit.qty} de ${item.qty} va` : "Va"} aparte en {part.childNumber}
                      </span>
                    )),
                )}
              </span>
              {item.bonus ? (
                <span className="order-gift-tag">Obsequio</span>
              ) : splitFrom ? null : (
                <span>{formatMoney(item.unitPrice * item.qty)}</span>
              )}
            </li>
          ))}
        </ul>
        {box.error ? <p className="order-error">{box.error}</p> : null}
        {splitFrom ? (
          <p className="mt-2 text-[12px] text-[var(--admin-muted)]">
            Sin cobro propio: la venta está en {splitFrom.orderNumber}.
          </p>
        ) : null}
        {order.totals.discount ? (
          <p className="mt-2 text-right text-[12px] text-[var(--admin-muted)]">
            Descuento{order.meta?.offerCode ? ` · ${order.meta.offerCode}` : ""} −
            {formatMoney(order.totals.discount)}
          </p>
        ) : null}
        {order.totals.shipping > 0 ? (
          <p className="mt-2 text-right text-[12px] text-[var(--admin-muted)]">
            Envío{order.shipping.carrierLabel ? ` · ${order.shipping.carrierLabel}` : ""}{" "}
            {formatMoney(order.totals.shipping)}
          </p>
        ) : null}
        {splitFrom ? null : (
          <>
            <p className="mt-3 text-right text-lg font-medium">{formatMoney(order.totals.total)}</p>
            <p className="mt-1 text-right text-[12px] text-[var(--admin-muted)]">
              {PAYMENT_METHOD_LABEL[order.payment.method]}
              {order.payment.boldPaymentType ?? order.payment.wompiPaymentType
                ? ` · ${order.payment.boldPaymentType ?? order.payment.wompiPaymentType}`
                : ""}
              {order.payment.reference ? ` · ${order.payment.reference}` : ""}
            </p>
          </>
        )}
        {invoiceLine ? (
          <p className="mt-1 text-right text-[12px] text-[var(--admin-muted)]">{invoiceLine}</p>
        ) : null}
        {payUrl ? (
          <div className="order-paylink">
            <p>El cliente paga desde este enlace. Al pagar, el pedido se confirma solo.</p>
            <button
              type="button"
              className="order-soft-btn"
              onClick={() => void navigator.clipboard?.writeText(payUrl).then(() => setCopied(true))}
            >
              {copied ? "Enlace copiado" : "Copiar enlace de pago"}
            </button>
          </div>
        ) : null}

        <GiftReceiptLinks key={order.id} orderId={order.id} rings={giftReceiptRings(order)} />

        {(order.meta?.splitOut ?? [])
          .filter((part) => ordersById.get(part.childId)?.status === "paid")
          .map((part) => (
            <p key={part.childId} className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-[13px] leading-5 text-amber-900">
              Queda pendiente: {splitUnitLabels(order, part.units).join(" · ")} en{" "}
              <button type="button" onClick={() => onOpenOrder(part.childId)} className="order-step-link">
                {part.childNumber}
              </button>
            </p>
          ))}

        {/* Qué sigue: una tarjeta, una acción. */}
        <section className={`order-next is-${next.tone}`}>
          <p className="order-next-kicker">
            <span className="order-next-dot" aria-hidden />
            {next.tone === "done"
              ? "Cerrado"
              : next.tone === "cancelled"
                ? "Cancelado"
                : rides
                  ? "Con otro envío"
                  : next.waiting
                  ? "En espera de otro"
                  : "Te toca a ti"}
          </p>
          <h3 className="order-next-title">{next.title}</h3>
          {/* Atrasada ya no se puede empacar en esa caja: queda solo el aviso de abajo. */}
          {lagging ? null : <p className="order-next-body">{next.body}</p>}
          {packageExtraRows.length > 0 && next.tone !== "done" && next.tone !== "cancelled" ? (
            <p className="order-next-body">
              Incluye también:{" "}
              {packageExtraRows.map((row) => `${commerceLineLabel(row.item)} (${row.orderNumber})`).join(" · ")}
            </p>
          ) : null}

          {next.action === "confirm_paid" ? (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => onStatus("paid")}
              className="admin-cta mt-4 h-11 w-full disabled:opacity-40"
            >
              <Spin on={busy === `${order.id}:status:paid`} />
              {next.actionLabel}
            </button>
          ) : null}

          {next.action === "sizer_delivered" ? (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={onSizerDelivered}
              className="admin-cta mt-4 h-11 w-full disabled:opacity-40"
            >
              <Spin on={busy === `${order.id}:sizer-delivered`} />
              {next.actionLabel}
            </button>
          ) : null}

          {next.action === "heka_create" ? (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => onHeka("create")}
              className="admin-cta mt-4 h-11 w-full disabled:opacity-40"
            >
              <Spin on={busy === `${order.id}:heka:create`} />
              {busy === `${order.id}:heka:create` ? "Creando la guía…" : next.actionLabel}
            </button>
          ) : null}

          {next.action === "en_camino" && camino && (camino.kind === "sizer" ? sizerGuide : ringsGuide) ? (
            <button
              type="button"
              disabled={Boolean(busy) || opening.includes(`${order.id}:view:${camino.kind}`)}
              onClick={() => onView(camino.kind)}
              className="admin-cta mt-4 h-11 w-full disabled:opacity-40"
            >
              <Spin on={opening.includes(`${order.id}:view:${camino.kind}`)} />
              {(camino.kind === "sizer" ? sizerLocal : ringsLocal) ? "Imprimir el rótulo" : "Imprimir la guía (PDF)"}
            </button>
          ) : null}

          {next.manualGuide && camino ? (
            <div className="order-manual">
              <label className="order-manual-label" htmlFor="order-guide">
                {next.action === "en_camino" ? "Número de guía" : "¿Ya tienes la guía? Escríbela y márcalo en camino"}
              </label>
              <div className="order-manual-row">
                <input
                  id="order-guide"
                  value={tracking}
                  onChange={(event) => setTracking(event.target.value)}
                  placeholder="Número de guía"
                  className="order-manual-input"
                />
                <button
                  type="button"
                  disabled={Boolean(busy) || !caminoReady}
                  onClick={onEnCamino}
                  className={`${next.action === "en_camino" ? "admin-cta order-manual-btn" : "order-manual-btn is-soft"} disabled:opacity-40`}
                >
                  <Spin on={busy === `${order.id}:status:${camino.to}`} />
                  {camino.label}
                </button>
              </div>
            </div>
          ) : null}

          {pendingSize ? (
            <SizePicker order={order} busy={busy} onSave={onSize} />
          ) : null}

          {localDeliver ? (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => onAsk("deliver")}
              className="admin-cta mt-3 h-11 w-full disabled:opacity-40"
            >
              Marcar entregado
            </button>
          ) : null}

          {lagging ? (
            <>
              <p className="order-next-body">
                {order.meta?.addonOf?.orderNumber} ya avanzó y esta añadidura quedó atrás. Si el cliente ya la
                recibió, márcala entregada.
              </p>
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => onAsk("deliver")}
                className="admin-cta mt-3 h-11 w-full disabled:opacity-40"
              >
                Marcar entregado
              </button>
            </>
          ) : null}

          {next.action === "deliver" ? (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => onAsk("deliver")}
              className="admin-cta mt-4 h-11 w-full disabled:opacity-40"
            >
              {next.actionLabel}
            </button>
          ) : null}

          {next.action === "none" && next.waiting && crmHref ? (
            <Link href={crmHref} className="order-soft-btn mt-4">
              Recordarle por el chat
            </Link>
          ) : null}

          {hekaError ? <p className="order-error">{hekaError}</p> : null}
          {guideUrl ? (
            <a href={guideUrl} target="_blank" rel="noopener" className="order-soft-btn mt-4">
              Abrir guía
            </a>
          ) : null}
        </section>

        <SplitCard
          order={order}
          ordersById={ordersById}
          busy={busy}
          onRejoin={onRejoin}
          onOpen={onOpenOrder}
        />

        <AddonCard order={order} addons={addons} ordersById={ordersById} onOpen={onOpenOrder} />

        <WarrantyCard
          order={order}
          linkedNumber={linkedNumber}
          linkedStatus={linkedStatus}
          busy={busy}
          canManage={canRefund}
          onCreate={onWarranty}
          onReceived={onWarrantyReceived}
          onOpen={onOpenOrder}
        />

        {order.refund ? (
          <RefundCard order={order} busy={busy} canRefund={canRefund} onRefund={onRefund} />
        ) : null}

        <NotesCard order={order} onSave={onSaveNotes} />

        {order.alistar || canAlistar(order) || showsGuideTag(order) || canMarkEnCurso(order) ? (
          <LogisticsCard order={order} carrier={carrier} busy={busy} onAlistar={onAlistar} onEnCurso={onEnCurso} />
        ) : null}

        {guides.length > 0 ? (
          <div className="mt-3 space-y-3">
            {guides.map((guide) => (
              <GuideCard key={guide.kind} guide={guide} />
            ))}
          </div>
        ) : null}

        <DiscardedGuidesCard order={order} />

        <UnattachedGuides order={order} />

        {extraGuides}

        {canFollowUp(order) || order.followUp ? (
          <FollowUpCard
            order={order}
            busy={busy}
            error={followError}
            crmHref={crmHref}
            onAction={onFollowUp}
          />
        ) : null}

        {/* Ruta del pedido: dónde va. */}
        <ol className="order-journey">
          {steps.map((step) => (
            <li key={step.id} className={`order-step is-${step.state}`}>
              <span className="order-step-dot" aria-hidden>
                {step.state === "done" ? <CheckGlyph /> : null}
              </span>
              <div className="order-step-body">
                <p className="order-step-title">
                  {step.title}
                  {step.at ? <span className="order-step-when">{formatWhen(step.at)}</span> : null}
                </p>
                {step.detail ? <p className="order-step-detail">{step.detail}</p> : null}
                {step.id === "sizer" && sizerGuide ? (
                  <button
                    type="button"
                    disabled={Boolean(busy) || opening.includes(`${order.id}:view:sizer`)}
                    onClick={() => onView("sizer")}
                    className="order-step-link"
                  >
                    <Spin on={opening.includes(`${order.id}:view:sizer`)} />
                    {sizerLocal ? "Ver rótulo del medidor" : "Ver guía del medidor"}
                  </button>
                ) : null}
                {step.id === "rings" && ringsGuide ? (
                  <button
                    type="button"
                    disabled={Boolean(busy) || opening.includes(`${order.id}:view:rings`)}
                    onClick={() => onView("rings")}
                    className="order-step-link"
                  >
                    <Spin on={opening.includes(`${order.id}:view:rings`)} />
                    {ringsLocal ? "Ver rótulo de los anillos" : "Ver guía de los anillos"}
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ol>

        {/* Con la talla ya sin medidor no hay paso donde colgar su guía. */}
        {sizerGuide && !steps.some((step) => step.id === "sizer") ? (
          <button
            type="button"
            disabled={Boolean(busy) || opening.includes(`${order.id}:view:sizer`)}
            onClick={() => onView("sizer")}
            className="order-step-link"
          >
            <Spin on={opening.includes(`${order.id}:view:sizer`)} />
            {sizerLocal ? "Ver rótulo del medidor" : "Ver guía del medidor"}
          </button>
        ) : null}

        {canRefreshHeka ? (
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => onHeka("refresh")}
            className="order-soft-btn mt-6"
          >
            <Spin on={busy === `${order.id}:heka:refresh`} />
            {busy === `${order.id}:heka:refresh` ? "Consultando la guía…" : "Actualizar estado de la guía"}
          </button>
        ) : null}

        {crmHref ? (
          <Link href={crmHref} className="order-soft-btn mt-3">
            Ver chat en CRM
          </Link>
        ) : null}

        {newChatHref ? (
          <Link href={newChatHref} className="order-soft-btn mt-3">
            Crear nuevo chat
          </Link>
        ) : null}

        {order.timeline.length > 0 ? (
          <details className="order-history">
            <summary>Historial</summary>
            <ul>
              {order.timeline.map((event, index) => (
                <li key={`${event.at}-${index}`}>
                  <span>{formatWhen(event.at)}</span>
                  {ORDER_STATUS_LABEL[event.status]}
                  {event.note ? ` · ${event.note}` : ""}
                </li>
              ))}
            </ul>
          </details>
        ) : null}

        {deliverByHand && !localDeliver ? (
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => onAsk("deliver")}
            className="order-soft-btn mt-3"
          >
            Marcar entregado
          </button>
        ) : null}

        {order.status === "awaiting_payment" ? (
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => onAsk("cancel")}
            className="mt-3 h-11 w-full rounded-full text-[13px] text-[var(--admin-danger)] hover:bg-red-50"
          >
            Cancelar pedido
          </button>
        ) : cancelNeedsRefund(order) ? (
          splitFrom ? (
            <p className="mt-3 text-center text-[12px] text-[var(--admin-muted)]">
              Para cancelar, hazlo desde la venta{" "}
              <button type="button" onClick={() => onOpenOrder(splitFrom.orderId)} className="order-step-link">
                {splitFrom.orderNumber}
              </button>
            </p>
          ) : canRefund ? (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => onAsk("refund")}
              className="mt-3 h-11 w-full rounded-full text-[13px] text-[var(--admin-danger)] hover:bg-red-50"
            >
              {order.status === "delivered" ? "Registrar devolución" : "Cancelar y devolver la plata"}
            </button>
          ) : (
            <p className="mt-3 text-center text-[12px] text-[var(--admin-muted)]">
              Cancelar un pedido pagado lo hace un super admin.
            </p>
          )
        ) : null}
      </aside>
    </div>
  );
}
