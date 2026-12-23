import { courtesyLabel } from "@/commerce/courtesy";
import type { MoritaOrderCard } from "@/commerce/morita";
import { isExactOrderNumber, matchesOrderQuery } from "@/commerce/orderSearch";
import { roleHasPermission, type StaffRole } from "@/commerce/roles";
import { orderStatusLabel } from "@/commerce/shipments";
import { commerceLineLabel } from "@/commerce/sizing";
import { orderGuides } from "@/commerce/tracking";
import type { MoraOrder } from "@/commerce/types";
import { listOrders } from "@/server/orders";

const MIN_CHARS = 3;
const MAX_MATCHES = 5;

const bogotaDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" });

function toCard(order: MoraOrder): MoritaOrderCard {
  const { firstName, lastName, documentType, documentNumber, phone } = order.customer;
  const courtesy = courtesyLabel(order);
  return {
    id: order.id,
    number: order.orderNumber,
    createdAt: order.createdAt,
    status: [orderStatusLabel(order), courtesy].filter(Boolean).join(" · "),
    pieces: order.items.map(commerceLineLabel),
    total: order.totals.total,
    name: `${firstName} ${lastName}`.trim(),
    document: documentNumber ? `${documentType?.trim() || "CC"} ${documentNumber}` : undefined,
    phone,
    city: order.shipping.ciudad,
    address: order.shipping.direccion,
    guides: orderGuides(order).map((guide) => ({ title: guide.title, number: guide.number, carrier: guide.carrierLabel })),
  };
}

/** Lo único que ve el modelo: lista blanca sin datos personales (ni notas ni historial). */
function forModel(card: MoritaOrderCard) {
  return {
    numero: card.number,
    fecha: bogotaDay.format(card.createdAt),
    estado: card.status,
    piezas: card.pieces,
    total: card.total,
    guias: card.guides,
  };
}

/** Busca ventas en todo el historial; el detalle completo queda en `cards`, para la pantalla. */
export async function buscarVenta(
  input: Record<string, unknown>,
  role: StaffRole,
  cards: Map<string, MoritaOrderCard>,
) {
  if (!roleHasPermission(role, "sales")) throw new Error("Sin permiso de ventas.");
  const query = String(input.texto ?? "").trim();
  if (query.length < MIN_CHARS) throw new Error(`Escribe al menos ${MIN_CHARS} caracteres para buscar.`);

  const orders = await listOrders();
  // El número exacto gana: «1181» no trae de paso cédulas o teléfonos que lo contengan.
  const exact = orders.filter((order) => isExactOrderNumber(order, query));
  const matches = exact.length ? exact : orders.filter((order) => matchesOrderQuery(order, query));
  const shown = matches.slice(0, MAX_MATCHES).map(toCard);
  for (const card of shown) cards.set(card.id, card);
  return { total: matches.length, mostradas: shown.length, ventas: shown.map(forModel) };
}
