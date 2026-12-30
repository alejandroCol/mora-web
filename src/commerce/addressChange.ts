import { ridesWithParent } from "./addonSale";
import { isLocalDelivery, placeKey } from "./localDelivery";
import { correctedMeterTraveling, guideKindFor, meterGuideHeld, sizerPending } from "./shipments";
import { orderHasSizer, orderNeedsSize } from "./sizing";
import type { DiscardedGuide, GuideProvider, MoraOrder, ShipmentKind, ShippingSnapshot } from "./types";

/**
 * «Editar destino» de una venta. Puro: lo usan el diálogo del super admin y
 * `/api/admin/orders/[id]/address`. Una guía nueva solo se ofrece si el paquete no ha salido.
 */

export type AddressInput = {
  departamento: string;
  ciudad: string;
  direccion: string;
  referencia?: string;
  /** «Descartar la guía actual y generar una nueva». */
  discard?: boolean;
};

export type AddressChangeRequest = AddressInput & {
  /** Lo que el cliente vio (`addressStamp`): si la guía o el estado cambiaron, responde 409. */
  expectedGuide: string;
  /** El vendedor confirmó que el paquete no ha salido. Obligatorio al descartar. */
  notShipped?: boolean;
};

export type LiveGuide = {
  provider: GuideProvider | "manual";
  number: string;
  dropiOrderId: string;
  carrierLabel: string;
};

/** Campos de `order.shipping` que son de la guía. */
const SHIPPING_GUIDE_FIELDS = [
  "trackingNumber",
  "hekaGuideId",
  "hekaStatus",
  "hekaStatusLabel",
  "guideProvider",
  "dropiOrderId",
  "carrier",
  "carrierLabel",
] as const satisfies readonly (keyof ShippingSnapshot)[];

const PROVIDER_LABEL: Record<LiveGuide["provider"], string> = {
  heka: "Heka",
  dropi: "Dropi",
  mora: "el domiciliario",
  manual: "la transportadora",
};

export function guideProviderLabel(provider: LiveGuide["provider"]) {
  return PROVIDER_LABEL[provider];
}

/** «guía 123, orden 456»: lo que hay que anular a mano. */
export function guideRefs(guide: Pick<LiveGuide, "number" | "dropiOrderId" | "provider">) {
  return [
    guide.number && `${guide.provider === "mora" ? "rótulo" : "guía"} ${guide.number}`,
    guide.dropiOrderId && `orden ${guide.dropiOrderId}`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** Tramo al que apunta el cambio de destino: el que va en camino o el que sigue por salir. */
export function addressLeg(order: MoraOrder): ShipmentKind {
  if (correctedMeterTraveling(order) || sizerPending(order) || meterGuideHeld(order)) return "sizer";
  if (orderHasSizer(order.items) && orderNeedsSize(order.items)) return "sizer";
  return "rings";
}

/** El paquete de ese tramo ya salió. */
function legDeparted(order: MoraOrder, leg: ShipmentKind) {
  if (order.status === "in_transit") return true;
  const status = order.shipments?.[leg]?.status;
  if (status === "in_transit" || status === "delivered") return true;
  return order.status === "sizer_transit" && leg === "sizer";
}

/** Guía, número u orden de Dropi vigente del tramo (en el tramo o en `order.shipping`). */
export function liveGuide(order: MoraOrder, leg: ShipmentKind): LiveGuide | null {
  const own = order.shipments?.[leg];
  // Con medidor, `shipping` arrastra la guía del medidor: la de los anillos solo vale en su tramo.
  const rings = order.shipments?.rings;
  const shared =
    leg === "rings"
      ? !orderHasSizer(order.items)
      : !(rings?.hekaGuideId?.trim() || rings?.trackingNumber?.trim() || rings?.dropiOrderId?.trim());
  const from = shared ? order.shipping : undefined;
  const pick = (field: "hekaGuideId" | "trackingNumber" | "dropiOrderId") =>
    own?.[field]?.trim() || from?.[field]?.trim() || "";
  const hekaGuideId = pick("hekaGuideId");
  const trackingNumber = pick("trackingNumber");
  const dropiOrderId = pick("dropiOrderId");
  if (!hekaGuideId && !trackingNumber && !dropiOrderId) return null;
  const provider: LiveGuide["provider"] =
    own?.guideProvider ?? from?.guideProvider ?? (dropiOrderId ? "dropi" : hekaGuideId ? "heka" : "manual");
  return {
    provider,
    // En Dropi `hekaGuideId` es el id de la orden, no un número de guía.
    number: trackingNumber || (provider === "dropi" ? "" : hekaGuideId),
    dropiOrderId,
    carrierLabel: own?.carrierLabel?.trim() || from?.carrierLabel?.trim() || "",
  };
}

export function addressStamp(order: MoraOrder) {
  const leg = addressLeg(order);
  const guide = liveGuide(order, leg);
  return [
    order.status,
    leg,
    order.shipments?.[leg]?.status ?? "",
    guide?.number ?? "",
    guide?.dropiOrderId ?? "",
  ].join("|");
}

/** Por qué no se puede editar el destino, o null. */
export function addressChangeBlocker(order: Pick<MoraOrder, "status" | "meta">): string | null {
  if (order.status === "cancelled") return "Ese pedido está cancelado.";
  if (order.status === "delivered") return "Ese pedido ya se entregó.";
  if (order.meta?.splitFrom) {
    return `Es un paquete aparte: cámbialo desde la venta original ${order.meta.splitFrom.orderNumber}.`;
  }
  if (ridesWithParent(order)) {
    return `Va con el envío de ${order.meta?.addonOf?.orderNumber}: cambia el destino en esa venta.`;
  }
  return null;
}

export function formatAddress(shipping: Pick<ShippingSnapshot, "direccion" | "referencia" | "ciudad" | "departamento">) {
  // «Bogotá, D.C.» o «Cali, Valle del Cauca» como ciudad ya traen el departamento.
  const city = shipping.ciudad?.trim() ?? "";
  const dept = shipping.departamento?.trim() ?? "";
  const repeated =
    Boolean(dept) && (placeKey(city) === placeKey(dept) || placeKey(city.split(",").slice(1).join(",")) === placeKey(dept));
  return [shipping.direccion, shipping.referencia, city, repeated ? "" : dept]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(", ");
}

function clean(raw: unknown) {
  return typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
}

/** La ciudad cambió de verdad (no solo mayúsculas, tildes o «Cali» por «Santiago de Cali»). */
function sameCity(before: ShippingSnapshot, after: ShippingSnapshot) {
  const city = (value: string) => placeKey(value.split(",")[0] ?? "").replace(/^santiago de cali$/, "cali");
  return (
    city(before.ciudad) === city(after.ciudad) &&
    (!before.departamento || placeKey(before.departamento) === placeKey(after.departamento))
  );
}

/** Cómo queda la venta sin la guía de ese tramo. */
function withoutGuide(order: MoraOrder, leg: ShipmentKind, shipping: ShippingSnapshot): MoraOrder {
  const shipments = { ...order.shipments };
  delete shipments[leg];
  const next = { ...shipping };
  for (const field of SHIPPING_GUIDE_FIELDS) delete next[field];
  return {
    ...order,
    shipments: shipments.sizer || shipments.rings ? shipments : undefined,
    shipping: next,
  };
}

export function planAddressChange(order: MoraOrder, input: AddressInput) {
  const leg = addressLeg(order);
  const departed = legDeparted(order, leg);
  const live = liveGuide(order, leg);

  const address = {
    departamento: clean(input.departamento),
    ciudad: clean(input.ciudad),
    direccion: clean(input.direccion),
    referencia: clean(input.referencia),
  };
  const moved: ShippingSnapshot = { ...order.shipping, ...address };
  if (!address.referencia) delete moved.referencia;
  const cityChanged = !sameCity(order.shipping, moved);
  const changed =
    cityChanged ||
    address.direccion !== clean(order.shipping.direccion) ||
    address.referencia !== clean(order.shipping.referencia);
  // El plazo que se cotizó era para la otra ciudad.
  if (cityChanged && !departed) delete moved.deliveryEstimate;

  let blocker = addressChangeBlocker(order);
  let discard: "none" | "optional" | "required" | "blocked" = "none";
  let discardNote = "";

  if (live) {
    const dropiWithoutGuide = Boolean(live.dropiOrderId) && !live.number;
    const localLabelLeaves = live.provider === "mora" && !isLocalDelivery({ shipping: moved });
    // Sin cambio de destino no hay nada que obligue a descartar.
    const mustDiscard = changed && (dropiWithoutGuide || localLabelLeaves);
    const next = withoutGuide(order, leg, moved);
    const held =
      leg === "sizer" && (Boolean(order.shipments?.sizer?.corrected) || meterGuideHeld(order))
        ? "La guía de este medidor no se puede descartar desde aquí."
        : guideKindFor(next) !== leg
          ? "Sin esta guía la venta no quedaría lista para crear otra de este envío."
          : "";
    if (departed) {
      discard = "blocked";
      discardNote = "El paquete ya va en camino: la guía vigente sigue con la dirección anterior.";
    } else if (held) {
      discard = "blocked";
      discardNote = `${held} Sigue con la dirección anterior.`;
      if (mustDiscard) {
        blocker ??= `${held} Con ese destino tocaría descartarla, así que no se puede cambiar.`;
      }
    } else if (mustDiscard) {
      discard = "required";
      discardNote = dropiWithoutGuide
        ? "La orden de Dropi quedó con la dirección anterior: hay que anularla y crear otra."
        : "El rótulo es de domiciliario y el nuevo destino no es local: hay que descartarlo.";
    } else {
      discard = "optional";
    }
  }

  const willDiscard = discard === "required" || (discard === "optional" && input.discard === true);
  // Local → local solo reimprime el rótulo; una guía de transportadora con la dirección vieja no sirve.
  const suggestDiscard = discard === "optional" && changed && live?.provider !== "mora";
  const next = willDiscard ? withoutGuide(order, leg, moved) : { ...order, shipping: moved };
  const removedShipping = SHIPPING_GUIDE_FIELDS.filter((field) => willDiscard && field in order.shipping);

  return {
    blocker,
    leg,
    departed,
    live,
    discard,
    discardNote,
    suggestDiscard,
    willDiscard,
    address,
    changed,
    cityChanged,
    /** `order.shipping` y `order.shipments` después del cambio. */
    shipping: next.shipping,
    shipments: next.shipments,
    removedShippingFields: [
      ...removedShipping,
      ...(!address.referencia && order.shipping.referencia !== undefined ? (["referencia"] as const) : []),
      ...(!moved.deliveryEstimate && order.shipping.deliveryEstimate !== undefined
        ? (["deliveryEstimate"] as const)
        : []),
    ],
    /** Marcas de correo de ese tramo: la guía nueva vuelve a avisar. */
    emailKeys: willDiscard
      ? leg === "sizer"
        ? (["sizerGuideReadySentAt", "sizerDispatchedSentAt"] as const)
        : (["guideReadySentAt", "dispatchedSentAt"] as const)
      : [],
    discarded:
      willDiscard && live
        ? ({
            leg,
            provider: live.provider,
            ...(live.number ? { number: live.number } : {}),
            ...(live.dropiOrderId ? { dropiOrderId: live.dropiOrderId } : {}),
            ...(live.carrierLabel ? { carrierLabel: live.carrierLabel } : {}),
            previousAddress: formatAddress(order.shipping),
            addressChanged: changed,
            notified: Boolean(
              leg === "sizer"
                ? order.emails?.sizerGuideReadySentAt || order.emails?.sizerDispatchedSentAt
                : order.emails?.guideReadySentAt || order.emails?.dispatchedSentAt,
            ),
          } satisfies Omit<DiscardedGuide, "at" | "by" | "byName">)
        : null,
  };
}

/** La dirección cambió desde la última guía de ese tramo que se le avisó al cliente. */
export function replacedAddressChanged(order: Pick<MoraOrder, "discardedGuides">, leg: ShipmentKind) {
  const guides = order.discardedGuides?.filter((guide) => guide.leg === leg) ?? [];
  const from = guides.map((guide) => guide.notified).lastIndexOf(true);
  return guides.slice(Math.max(from, 0)).some((guide) => guide.addressChanged);
}

/** Texto del historial cuando una guía se creó (y quizá se cobró) pero no se pudo adjuntar. */
export const UNATTACHED_GUIDE_MARK = "se creó pero no quedó adjunta a la venta";

/** «La guía 123 de Heka»: guías sueltas según el historial, menos las que la venta ya tiene. */
export function unattachedGuides(order: Pick<MoraOrder, "timeline" | "shipping" | "shipments">) {
  const attached = [order.shipping, order.shipments?.sizer, order.shipments?.rings]
    .flatMap((row) => [row?.trackingNumber, row?.hekaGuideId, row?.dropiOrderId])
    .flatMap((value) => (value?.trim() ? [value.trim()] : []));
  return order.timeline.flatMap((event) => {
    const end = event.note?.indexOf(` ${UNATTACHED_GUIDE_MARK}`) ?? -1;
    if (end < 0) return [];
    const ref = event.note!.slice(0, end);
    return attached.some((value) => ` ${ref} `.includes(` ${value} `)) ? [] : [ref];
  });
}

/** La guía nueva reemplaza una que ya se le había avisado al cliente. */
export function replacesNotifiedGuide(order: Pick<MoraOrder, "discardedGuides">, leg: ShipmentKind) {
  return Boolean(order.discardedGuides?.some((guide) => guide.leg === leg && guide.notified));
}
