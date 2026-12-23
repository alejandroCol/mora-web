import type { MoritaOrderCard } from "@/commerce/morita";
import { roleHasPermission, type StaffPermission, type StaffRole } from "@/commerce/roles";
import { adminDb } from "@/lib/firebaseAdmin";
import { loadSalesAnalytics } from "@/server/salesAnalytics";
import { buscarVenta } from "./findOrder";
import type { ToolDef } from "./llm";

/**
 * Herramientas de Morita: SOLO LECTURA. Este módulo no importa ningún método de escritura de
 * Firestore (set, update, delete, add) y solo expone colecciones de la lista blanca.
 * Quedan fuera: staff y dispositivos, ajustes (guardan tokens de WhatsApp/Meta), intenciones de
 * pago, enlaces compartidos y encuestas por invitación.
 */
/** Colección → permiso que ya exige su pantalla. Morita nunca ve más que quien le pregunta. */
const READABLE: Record<string, StaffPermission> = {
  orders: "sales",
  inventory: "inventory",
  abandonedCarts: "sales",
  statsDaily: "stats",
  whatsappConversations: "whatsapp",
  leads: "growth",
  financeExpenses: "budget",
  financeLoans: "budget",
  financeOrders: "budget",
  discountCodes: "discounts",
  gifts: "sales",
  surveys: "growth",
  supportTickets: "whatsapp",
  insightsDaily: "insights",
  creatorApplications: "growth",
  instagramAutomations: "growth",
};

/** Aquí el id del documento es el teléfono del chat: no sale hacia la IA. */
const PHONE_ID_COLLECTIONS = new Set(["whatsappConversations"]);

const OPS = ["==", "!=", "<", "<=", ">", ">=", "in", "array-contains"] as const;
type Op = (typeof OPS)[number];
type Filter = { field: string; op: Op; value: unknown };

const MAX_DOCS = 40;
const MAX_RESULT_CHARS = 7000;
const SECRET_KEY = /token|secret|password|authorization|apikey|api_key|credential/i;
/** Datos de contacto: no salen hacia la IA (el super admin los ve en el panel). */
const PERSONAL_KEY = /email|phone|tel(efono)?$|whatsapp$|address|direcc|document|cedula|\bnit\b|barrio|waid|waUserId|igUserId|conversationId|referencia|customer|buyer|cliente/i;

/** Quita secretos y recorta textos largos: lo que sale va al modelo y cuesta tokens. */
function clean(value: unknown, depth = 0): unknown {
  if (value == null || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") return value.length > 160 ? `${value.slice(0, 160)}…` : value;
  if (depth > 4) return "…";
  if (Array.isArray(value)) return value.slice(0, 12).map((item) => clean(item, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY.test(key) || PERSONAL_KEY.test(key)) continue;
      out[key] = clean(item, depth + 1);
    }
    return out;
  }
  return String(value);
}

function assertCollection(name: unknown, role: StaffRole): string {
  const permission = typeof name === "string" ? READABLE[name] : undefined;
  if (!permission || !roleHasPermission(role, permission)) {
    const allowed = Object.entries(READABLE)
      .filter(([, need]) => roleHasPermission(role, need))
      .map(([key]) => key);
    throw new Error(`Colección no permitida. Usa: ${allowed.join(", ")}.`);
  }
  return name as string;
}

function parseFilters(raw: unknown): Filter[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 4).map((item) => {
    const f = item as Partial<Filter>;
    if (!f.field || typeof f.field !== "string" || !OPS.includes(f.op as Op)) {
      throw new Error("Filtro inválido: usa {field, op, value}.");
    }
    if (SECRET_KEY.test(f.field) || PERSONAL_KEY.test(f.field)) throw new Error("Ese campo no se puede filtrar.");
    return { field: f.field, op: f.op as Op, value: f.value };
  });
}

function baseQuery(collection: string, filters: Filter[]) {
  let query: FirebaseFirestore.Query = adminDb().collection(collection);
  for (const f of filters) query = query.where(f.field, f.op, f.value);
  return query;
}

function pick(data: Record<string, unknown>, fields?: string[]) {
  if (!fields?.length) return data;
  const out: Record<string, unknown> = {};
  for (const path of fields.slice(0, 20)) {
    let cursor: unknown = data;
    for (const part of path.split(".")) {
      cursor = cursor && typeof cursor === "object" ? (cursor as Record<string, unknown>)[part] : undefined;
    }
    if (cursor !== undefined) out[path] = cursor;
  }
  return out;
}

const RAW_TOOLS: { name: string; description: string; input_schema: Record<string, unknown> }[] = [
  {
    name: "consultar",
    description: `Lee documentos de Firestore (solo lectura). Colecciones: ${Object.keys(READABLE).join(", ")} (según permisos). Pide solo los campos que necesitas en "fields" (rutas con punto, ej. "totals.total"). Máx ${MAX_DOCS} documentos.`,
    input_schema: {
      type: "object",
      properties: {
        collection: { type: "string" },
        filters: {
          type: "array",
          items: {
            type: "object",
            properties: { field: { type: "string" }, op: { type: "string", enum: [...OPS] }, value: {} },
            required: ["field", "op", "value"],
          },
        },
        orderBy: { type: "string" },
        direction: { type: "string", enum: ["asc", "desc"] },
        limit: { type: "integer" },
        fields: { type: "array", items: { type: "string" } },
      },
      required: ["collection"],
    },
  },
  {
    name: "contar",
    description: "Cuenta documentos de una colección con filtros opcionales. Barato: úsalo antes de listar.",
    input_schema: {
      type: "object",
      properties: {
        collection: { type: "string" },
        filters: {
          type: "array",
          items: {
            type: "object",
            properties: { field: { type: "string" }, op: { type: "string", enum: [...OPS] }, value: {} },
            required: ["field", "op", "value"],
          },
        },
      },
      required: ["collection"],
    },
  },
  {
    name: "buscar_venta",
    description:
      "Busca UNA venta concreta en todos los pedidos (pagados o no). Úsalo en vez de consultar. El detalle completo con datos del cliente sale en una tarjeta en pantalla.",
    input_schema: {
      type: "object",
      properties: {
        texto: {
          type: "string",
          description: "Solo el dato: número de venta, cédula, nombre, teléfono o guía. Mínimo 3 caracteres.",
        },
      },
      required: ["texto"],
    },
  },
  {
    name: "ventas",
    description:
      "Resumen de ventas cobradas (sin cortesías), ya calculado: unidades, pedidos e ingresos COP. Úsalo para cualquier pregunta de ventas en vez de leer orders. SIEMPRE pasa periodo (o desde/hasta): sin rango devuelve todo el historial. La respuesta trae el rango usado.",
    input_schema: {
      type: "object",
      properties: {
        periodo: {
          type: "string",
          enum: ["hoy", "ayer", "semana", "semana_pasada", "mes", "mes_pasado", "anio"],
          description: "Atajo calculado en el servidor (hora de Bogotá, semana desde el lunes). Preferido sobre desde/hasta.",
        },
        desde: { type: "string", description: "YYYY-MM-DD, opcional" },
        hasta: { type: "string", description: "YYYY-MM-DD, opcional" },
        agrupar: { type: "string", enum: ["dia", "mes", "modelo", "acabado", "canal", "pago", "talla"] },
      },
    },
  },
];

export const MORITA_TOOLS: ToolDef[] = RAW_TOOLS.map((tool) => ({
  type: "function",
  function: { name: tool.name, description: tool.description, parameters: tool.input_schema },
}));

async function consultar(input: Record<string, unknown>, role: StaffRole) {
  const collection = assertCollection(input.collection, role);
  const filters = parseFilters(input.filters);
  let query = baseQuery(collection, filters);
  if (typeof input.orderBy === "string" && input.orderBy) {
    query = query.orderBy(input.orderBy, input.direction === "asc" ? "asc" : "desc");
  }
  const limit = Math.min(Math.max(Math.floor(Number(input.limit) || 10), 1), MAX_DOCS);
  const snap = await query.limit(limit).get();
  const fields = Array.isArray(input.fields) ? input.fields.map(String) : undefined;
  return {
    n: snap.size,
    docs: snap.docs.map((doc) => {
      const data = clean(pick(doc.data(), fields)) as Record<string, unknown>;
      if (!PHONE_ID_COLLECTIONS.has(collection)) return { id: doc.id, ...data };
      // El documento puede repetir el teléfono en su propio campo `id`.
      delete data.id;
      return data;
    }),
  };
}

async function contar(input: Record<string, unknown>, role: StaffRole) {
  const collection = assertCollection(input.collection, role);
  const snap = await baseQuery(collection, parseFilters(input.filters)).count().get();
  return { count: snap.data().count };
}


/** Fecha de hoy en Bogotá (UTC-5, sin horario de verano) como Date en UTC. */
function bogotaToday() {
  const d = new Date(Date.now() - 5 * 3600_000);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

export function periodRange(periodo: string): { desde: string; hasta: string } | null {
  const today = bogotaToday();
  const monday = addDays(today, -((today.getUTCDay() + 6) % 7));
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  switch (periodo) {
    case "hoy": return { desde: iso(today), hasta: iso(today) };
    case "ayer": return { desde: iso(addDays(today, -1)), hasta: iso(addDays(today, -1)) };
    case "semana": return { desde: iso(monday), hasta: iso(today) };
    case "semana_pasada": return { desde: iso(addDays(monday, -7)), hasta: iso(addDays(monday, -1)) };
    case "mes": return { desde: iso(new Date(Date.UTC(y, m, 1))), hasta: iso(today) };
    case "mes_pasado": return { desde: iso(new Date(Date.UTC(y, m - 1, 1))), hasta: iso(new Date(Date.UTC(y, m, 0))) };
    case "anio": return { desde: `${y}-01-01`, hasta: iso(today) };
    default: return null;
  }
}

/** Línea con la fecha de hoy para el prompt del sistema. */
export function todayLine() {
  const today = bogotaToday();
  const dia = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"][today.getUTCDay()];
  return `Hoy es ${dia} ${iso(today)} (Bogotá).`;
}

let salesCache: { at: number; sales: Awaited<ReturnType<typeof loadSalesAnalytics>>["sales"] } | null = null;
/** Leer todas las ventas es lo más caro: se reutiliza 2 minutos. */
async function loadSales() {
  if (!salesCache || Date.now() - salesCache.at > 120_000) {
    salesCache = { at: Date.now(), sales: (await loadSalesAnalytics(false)).sales };
  }
  return salesCache.sales;
}

async function ventas(input: Record<string, unknown>, role: StaffRole) {
  if (!roleHasPermission(role, "sales")) throw new Error("Sin permiso de ventas.");
  const range = typeof input.periodo === "string" ? periodRange(input.periodo) : null;
  const desde = range?.desde ?? (typeof input.desde === "string" ? input.desde : "");
  const hasta = range?.hasta ?? (typeof input.hasta === "string" ? input.hasta : "9999-99-99");
  const rango = desde || hasta !== "9999-99-99" ? `${desde || "inicio"} a ${hasta === "9999-99-99" ? "hoy" : hasta}` : "TODO EL HISTORIAL (sin rango)";
  const by = typeof input.agrupar === "string" ? input.agrupar : "";
  const sales = await loadSales();
  const groups = new Map<string, { pedidos: number; unidades: number; cop: number }>();
  for (const sale of sales) {
    if (sale.d < desde || sale.d > hasta) continue;
    // Unidades por clave de grupo dentro de este pedido.
    const units = new Map<string, number>();
    const add = (key: string, q: number) => units.set(key, (units.get(key) ?? 0) + q);
    const all = sale.rings.reduce((sum, r) => sum + r.q, 0);
    if (by === "modelo") sale.rings.forEach((r) => add(r.m, r.q));
    else if (by === "acabado") sale.rings.forEach((r) => add(`${r.m}/${r.f}`, r.q));
    else if (by === "talla") sale.rings.forEach((r) => add(String(r.s), r.q));
    else add(by === "dia" ? sale.d : by === "mes" ? sale.d.slice(0, 7) : by === "canal" ? sale.channel : by === "pago" ? sale.method : "total", all);
    for (const [key, q] of units) {
      const g = groups.get(key) ?? { pedidos: 0, unidades: 0, cop: 0 };
      g.pedidos += 1;
      g.unidades += q;
      g.cop += sale.total;
      groups.set(key, g);
    }
  }
  const all = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b, "es", { numeric: true }));
  const rows = all.slice(-60);
  return { rango, nota: `aero=Mora Pro, titan=Mora Ultra. Con modelo/acabado/talla, pedidos y cop se repiten entre grupos si un pedido mezcla varios: no sumes grupos, usa sin agrupar para el total.${all.length > 60 ? " Se muestran los últimos 60 grupos." : ""}`, grupos: Object.fromEntries(rows) };
}

/** Ejecuta una herramienta y devuelve texto compacto para el modelo. Las ventas halladas se suman a `cards`. Nunca escribe. */
export async function runMoritaTool(
  name: string,
  input: Record<string, unknown>,
  role: StaffRole,
  cards: Map<string, MoritaOrderCard>,
): Promise<string> {
  let result: unknown;
  if (name === "consultar") result = await consultar(input, role);
  else if (name === "contar") result = await contar(input, role);
  else if (name === "ventas") result = await ventas(input, role);
  else if (name === "buscar_venta") result = await buscarVenta(input, role, cards);
  else throw new Error("Herramienta desconocida.");
  const text = JSON.stringify(result);
  return text.length > MAX_RESULT_CHARS
    ? `${text.slice(0, MAX_RESULT_CHARS)}…[recortado: pide menos campos o filtra más]`
    : text;
}
