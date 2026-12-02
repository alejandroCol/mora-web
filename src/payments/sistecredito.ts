import { createHmac, timingSafeEqual } from "node:crypto";
import type { MoraOrder } from "@/commerce/types";
import { colombianMobile } from "./bold";
import type {
  PaymentIntentStatus,
  SistecreditoCheckoutSession,
  SistecreditoOrigin,
  SistecreditoStatus,
  SistecreditoTransaction,
} from "./types";

/**
 * Sistecrédito por su pasarela (guías G-ALI-08/09/10/12, G-SCL-21 en `docs/sistecredito/`).
 * `create` deja la transacción en `PendingForPaymentMethod` sin URL; la URL del medio de pago
 * aparece al consultar `GetTransactionResponse` (un solo uso, vive ~15 min). El estado final
 * llega a `urlConfirmation` y siempre se vuelve a confirmar con el GET antes de aplicarlo.
 */

const API_DEFAULT = "https://api.credinet.co";
/** `paymentMethodId` de Sistecrédito en Staging y en Production. */
const PAYMENT_METHOD_ID_DEFAULT = 2;
const REQUEST_TIMEOUT_MS = 15_000;

const SANDBOX_STATUSES = ["PendingForPaymentMethod", "Rejected", "Pending", "Approved", "Cancelled"];
const TERMINAL: SistecreditoStatus[] = [
  "Approved",
  "Rejected",
  "Cancelled",
  "Expired",
  "Abandoned",
  "Failed",
];

function env(name: string) {
  return process.env[name]?.trim() ?? "";
}

function apiUrl() {
  return (env("SISTECREDITO_API_URL") || API_DEFAULT).replace(/\/$/, "");
}

function paymentMethodId() {
  const n = Number.parseInt(env("SISTECREDITO_PAYMENT_METHOD_ID"), 10);
  return Number.isFinite(n) && n > 0 ? n : PAYMENT_METHOD_ID_DEFAULT;
}

export function sistecreditoOrigin(): SistecreditoOrigin {
  return /^stag/i.test(env("SISTECREDITO_ORIGIN")) ? "Staging" : "Production";
}

export function sistecreditoIsConfigured() {
  return Boolean(
    env("SISTECREDITO_SUBSCRIPTION_KEY") &&
      env("SISTECREDITO_APPLICATION_KEY") &&
      env("SISTECREDITO_APPLICATION_TOKEN"),
  );
}

/** El checkout lo ofrece: tiene llaves y el super admin lo encendió en Ajustes. */
export async function sistecreditoAvailable() {
  if (!sistecreditoIsConfigured()) return false;
  const { isSistecreditoShown } = await import("@/server/paymentsPolicy");
  return isSistecreditoShown();
}

/**
 * Estado que la pasarela simula (`sandbox.isActive`), o `null` para cobrar de verdad.
 * `SISTECREDITO_SANDBOX`: vacío = sigue «Pasarela en producción» del super admin (apagada
 * simula Approved); `off` = nunca simula; un estado admitido = siempre simula ese estado.
 */
export async function resolveSistecreditoSandbox(): Promise<SistecreditoStatus | null> {
  const forced = env("SISTECREDITO_SANDBOX");
  if (/^(off|false|0|no)$/i.test(forced)) return null;
  const named = SANDBOX_STATUSES.find((status) => status.toLowerCase() === forced.toLowerCase());
  if (named) return named;
  const { isPaymentsLive } = await import("@/server/paymentsPolicy");
  return (await isPaymentsLive()) ? null : "Approved";
}

export class SistecreditoError extends Error {
  constructor(
    message: string,
    readonly code: number,
    readonly detail: string,
  ) {
    super(message);
    this.name = "SistecreditoError";
  }
}

/** Códigos de la pasarela (G-ALI-09) y del medio de pago (G-ALI-12) en palabras del cliente. */
export function sistecreditoErrorMessage(code: number) {
  if (code === 738 || code === 801) {
    return "Ya tienes una solicitud abierta con Sistecrédito. Termínala o espera unos minutos.";
  }
  if (code === 802 || code === 615 || code === 613 || code === 614) {
    return "Este total es menor al mínimo que financia Sistecrédito. Paga con otro medio.";
  }
  if (code === 698) return "Este total supera el cupo que financia Sistecrédito. Paga con otro medio.";
  if (code === 686 || code === 688 || code === 739) {
    return "Sistecrédito no está disponible para esta cédula. Prueba con otro medio de pago.";
  }
  if ((code >= 624 && code <= 629) || code === 725 || code === 726) {
    return "Sistecrédito no reconoce la cédula. Revisa el documento.";
  }
  if ((code >= 630 && code <= 635) || code === 727 || code === 728) {
    return "Sistecrédito no aceptó el nombre. Revisa nombre y apellido.";
  }
  if (code >= 636 && code <= 638) return "Sistecrédito no aceptó el correo. Revisa el correo.";
  if ((code >= 639 && code <= 644) || code === 729 || code === 730) {
    return "Sistecrédito pide un celular colombiano de 10 dígitos, empezando en 3 (ej. 300 123 4567).";
  }
  if ((code >= 645 && code <= 653) || (code >= 731 && code <= 733)) {
    return "Sistecrédito no aceptó la dirección. Revisa la dirección de envío.";
  }
  return "Sistecrédito no pudo abrir el crédito. Intenta de nuevo o paga con otro medio.";
}

function headers() {
  return {
    SCLocation: "0,0",
    SCOrigen: sistecreditoOrigin(),
    country: "co",
    "Content-Type": "application/json",
    Accept: "application/json",
    "Ocp-Apim-Subscription-Key": env("SISTECREDITO_SUBSCRIPTION_KEY"),
    ApplicationKey: env("SISTECREDITO_APPLICATION_KEY"),
    ApplicationToken: env("SISTECREDITO_APPLICATION_TOKEN"),
  };
}

type Envelope = {
  function?: string;
  errorCode?: number;
  message?: string;
  country?: string;
  data?: SistecreditoTransaction | null;
  statusCode?: number;
};

/** La pasarela responde con el `errorCode` como estado HTTP (708, 638…): no se lee `res.ok`. */
async function call(path: string, init: RequestInit): Promise<SistecreditoTransaction> {
  if (!sistecreditoIsConfigured()) {
    throw new SistecreditoError("Sistecrédito aún no está configurado.", 0, "not_configured");
  }
  const res = await fetch(`${apiUrl()}${path}`, {
    ...init,
    headers: headers(),
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const raw = await res.text();
  let body: Envelope = {};
  try {
    body = raw ? (JSON.parse(raw) as Envelope) : {};
  } catch {
    body = {};
  }
  const code = Number(body.errorCode ?? (res.status >= 400 ? res.status : 0));
  if (code !== 0 || !body.data?._id) {
    const detail = body.message || `HTTP ${res.status}`;
    if (code !== 708) console.error("[sistecredito]", path.split("?")[0], code, detail);
    throw new SistecreditoError(sistecreditoErrorMessage(code), code, detail);
  }
  return body.data;
}

export function sistecreditoStatusOf(tx: SistecreditoTransaction): SistecreditoStatus {
  return tx.transactionStatus || tx.paymentMethodResponse?.statusResponse || "Started";
}

export function isTerminalSistecreditoStatus(status: SistecreditoStatus) {
  return TERMINAL.some((value) => value.toLowerCase() === status.toLowerCase());
}

/** Estado del intent. Abandonada o vencida = anulada; las demás no terminales siguen pendientes. */
export function mapSistecreditoStatus(status: SistecreditoStatus): PaymentIntentStatus {
  switch (status.toLowerCase()) {
    case "approved":
      return "approved";
    case "rejected":
      return "declined";
    case "cancelled":
    case "expired":
    case "abandoned":
      return "voided";
    case "failed":
      return "error";
    default:
      return "pending";
  }
}

/** Vocabulario de `fulfillOrderDoc` (el de Bold). */
export function sistecreditoOrderStatus(status: SistecreditoStatus) {
  switch (mapSistecreditoStatus(status)) {
    case "approved":
      return "APPROVED";
    case "declined":
      return "REJECTED";
    case "voided":
      return "VOIDED";
    case "error":
      return "FAILED";
    default:
      return "PENDING";
  }
}

/**
 * URL de la experiencia de Sistecrédito, o vacío si aún no está. En sandbox la pasarela pone
 * un marcador (`www.mysite.com`) desde el `create`: nunca se usa.
 */
export function sistecreditoRedirectUrl(tx: SistecreditoTransaction) {
  if (tx.sandbox?.isActive) return "";
  const status = sistecreditoStatusOf(tx);
  if (status === "Started" || status === "PendingForPaymentMethod" || isTerminalSistecreditoStatus(status)) {
    return "";
  }
  const raw = tx.paymentMethodResponse?.paymentRedirectUrl?.trim() ?? "";
  if (!raw) return "";
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : "";
  } catch {
    return "";
  }
}

/** Mensaje del medio de pago cuando la transacción termina sin aprobarse (801, 802…). */
export function sistecreditoFailureMessage(tx: SistecreditoTransaction) {
  const code = Number.parseInt(tx.paymentMethodResponse?.codeResponse ?? "", 10);
  if (code >= 600) return sistecreditoErrorMessage(code);
  switch (mapSistecreditoStatus(sistecreditoStatusOf(tx))) {
    case "declined":
      return "Sistecrédito no aprobó el crédito. Puedes pagar con otro medio.";
    case "voided":
      return "La solicitud de Sistecrédito se cerró. Puedes intentarlo otra vez.";
    default:
      return "Sistecrédito no pudo abrir el crédito. Intenta de nuevo o paga con otro medio.";
  }
}

function webhookSecret() {
  return env("SISTECREDITO_WEBHOOK_SECRET") || env("SISTECREDITO_SUBSCRIPTION_KEY");
}

/** Firma que viaja en `extraData` y vuelve, intacta, en cada notificación. */
export function sistecreditoSignature(reference: string) {
  return createHmac("sha256", webhookSecret()).update(`mora:${reference}`).digest("hex");
}

export function verifySistecreditoSignature(reference: string, signature: unknown) {
  if (typeof signature !== "string" || !signature) return false;
  const expected = Buffer.from(sistecreditoSignature(reference));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

function ascii(value: string, max: number) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 #.,\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/**
 * `invoice` que se manda a Sistecrédito. Con `_` el medio de pago responde 709
 * (ErrorRequestingTransactionToPaymentMethod) en producción, no 711: viaja con `-`.
 */
export function sistecreditoInvoice(reference: string) {
  return reference.replace(/_/g, "-");
}

/** Referencia del intent a partir del `invoice` que devuelve Sistecrédito. */
export function referenceFromSistecreditoInvoice(invoice: string) {
  return invoice.trim().replace(/-/g, "_");
}

export function isSistecreditoInvoiceOf(invoice: string | undefined, reference: string) {
  return Boolean(invoice) && referenceFromSistecreditoInvoice(invoice!) === reference;
}

function docType(value: string | undefined) {
  const normalized = (value ?? "CC").trim().toUpperCase();
  if (normalized === "PP" || normalized === "PASAPORTE") return "PA";
  return ["CC", "CE", "NIT", "TI", "PA"].includes(normalized) ? normalized : "CC";
}

export async function createSistecreditoTransaction(input: {
  order: MoraOrder;
  reference: string;
  origin: string;
  ipAddress?: string;
}): Promise<SistecreditoCheckoutSession> {
  const { order, reference } = input;
  const phone = colombianMobile(order.customer.phone);
  if (!/^3\d{9}$/.test(phone)) {
    throw new SistecreditoError(sistecreditoErrorMessage(644), 644, "local_phone");
  }
  const document = (order.customer.documentNumber ?? "").replace(/\D/g, "");
  if (document.length < 5) {
    throw new SistecreditoError(sistecreditoErrorMessage(627), 627, "local_document");
  }
  if (order.totals.total <= 0) {
    throw new SistecreditoError(sistecreditoErrorMessage(615), 615, "local_value");
  }

  const origin = input.origin.replace(/\/$/, "");
  const sandbox = await resolveSistecreditoSandbox();
  const type = docType(order.customer.documentType);
  const value = Math.round(order.totals.total);
  const tx = await call("/pay/create", {
    method: "POST",
    body: JSON.stringify({
      invoice: sistecreditoInvoice(reference),
      description: ascii(`Mora Ring ${order.orderNumber}`, 60),
      paymentMethod: {
        paymentMethodId: paymentMethodId(),
        bankCode: 1,
        userType: type === "NIT" ? 1 : 0,
      },
      currency: "COP",
      value,
      tax: 0,
      taxBase: value,
      sandbox: { isActive: Boolean(sandbox), status: sandbox ?? "Approved" },
      urlResponse: `${origin}/pago?ref=${encodeURIComponent(reference)}`,
      urlConfirmation: `${origin}/api/sistecredito/events`,
      methodConfirmation: "POST",
      client: {
        docType: type,
        document,
        name: ascii(order.customer.firstName, 50) || "Cliente",
        lastName: ascii(order.customer.lastName || order.customer.firstName, 50) || "Mora",
        email: order.customer.email.trim().toLowerCase(),
        indCountry: "57",
        phone,
        country: "co",
        city: ascii(order.shipping.ciudad, 60) || "Bogota",
        address: ascii(order.shipping.direccion, 100) || "Colombia",
        ipAddress: input.ipAddress || "0.0.0.0",
      },
      extraData: {
        reference,
        orderNumber: order.orderNumber,
        signature: sistecreditoSignature(reference),
      },
    }),
  });

  return {
    reference,
    amountCop: value,
    currency: "COP",
    purpose: "order",
    redirectPath: `/pedido/${order.orderNumber}`,
    transactionId: tx._id,
    // En sandbox no hay experiencia: el cliente vuelve directo a confirmar en /pago.
    redirectUrl: sandbox
      ? `${origin}/pago?ref=${encodeURIComponent(reference)}&paymentRef=${encodeURIComponent(tx._id)}`
      : sistecreditoRedirectUrl(tx),
    metadata: { orderId: order.id, orderNumber: order.orderNumber },
  };
}

export async function getSistecreditoTransaction(transactionId: string) {
  const id = transactionId.trim();
  if (!/^[A-Za-z0-9]{6,64}$/.test(id)) return null;
  try {
    return await call(`/pay/GetTransactionResponse?transactionId=${encodeURIComponent(id)}`, {
      method: "GET",
    });
  } catch (error) {
    if (error instanceof SistecreditoError && error.code === 708) return null;
    throw error;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Consulta hasta que el medio de pago entrega la URL o la transacción termina.
 * `redirectUrl` vacío y sin `failure` = sigue en `PendingForPaymentMethod`.
 */
export async function waitForSistecreditoRedirect(
  transactionId: string,
  timeoutMs = 20_000,
): Promise<{
  status: SistecreditoStatus;
  redirectUrl: string;
  failure?: string;
  transaction: SistecreditoTransaction | null;
}> {
  const deadline = Date.now() + timeoutMs;
  let delay = 600;
  let last: SistecreditoTransaction | null = null;
  for (;;) {
    last = (await getSistecreditoTransaction(transactionId)) ?? last;
    if (last) {
      const status = sistecreditoStatusOf(last);
      const redirectUrl = sistecreditoRedirectUrl(last);
      if (redirectUrl) return { status, redirectUrl, transaction: last };
      if (isTerminalSistecreditoStatus(status)) {
        return {
          status,
          redirectUrl: "",
          failure: status === "Approved" ? undefined : sistecreditoFailureMessage(last),
          transaction: last,
        };
      }
    }
    if (Date.now() + delay > deadline) break;
    await sleep(delay);
    delay = Math.min(2_000, Math.round(delay * 1.4));
  }
  return {
    status: last ? sistecreditoStatusOf(last) : "PendingForPaymentMethod",
    redirectUrl: "",
    transaction: last,
  };
}

/** La notificación trae el mismo cuerpo que `data`; algunas integraciones lo envuelven. */
export function readSistecreditoNotification(payload: unknown): SistecreditoTransaction | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  const body = (root.data && typeof root.data === "object" ? root.data : root) as Record<
    string,
    unknown
  >;
  const id = String(body._id ?? body.paymentRef ?? body.transactionId ?? "").trim();
  if (!id) return null;
  let extraData = body.extraData;
  if (typeof extraData === "string") {
    try {
      extraData = JSON.parse(extraData);
    } catch {
      extraData = undefined;
    }
  }
  return {
    ...(body as SistecreditoTransaction),
    _id: id,
    invoice: String(body.invoice ?? body.orderId ?? "").trim() || undefined,
    extraData:
      extraData && typeof extraData === "object" ? (extraData as Record<string, unknown>) : undefined,
  };
}

/** La transacción es de esta tienda: `storeId`/`vendorId` = `ApplicationKey`/`ApplicationToken`. */
export function isOwnSistecreditoTransaction(tx: SistecreditoTransaction) {
  const store = env("SISTECREDITO_APPLICATION_KEY");
  const vendor = env("SISTECREDITO_APPLICATION_TOKEN");
  return (!tx.storeId || tx.storeId === store) && (!tx.vendorId || tx.vendorId === vendor);
}
