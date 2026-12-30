import { BRAND } from "@/brand";
import { ridesWithParent } from "@/commerce/addonSale";
import { cartHasRing, isAccessoryLine, isCaseLine, isComboLine, lineFinishTitle, lineName } from "@/commerce/lines";
import { courtesyKind, courtesyLabel, isCourtesyOrder } from "@/commerce/courtesy";
import { packageItems, splitNotice } from "@/commerce/splitPackage";
import { COLLECTIONS } from "@/commerce/paths";
import { adminDb } from "@/lib/firebaseAdmin";
import { replacedAddressChanged, replacesNotifiedGuide } from "@/commerce/addressChange";
import { isLocalLeg, localCityName } from "@/commerce/shipments";
import { giftReceiptPath, giftReceiptRingName, giftReceiptRings } from "@/commerce/giftReceipt";
import { orderNeedsSize, sizeCopy, tallaPath } from "@/commerce/sizing";
import { caseColor } from "@/lib/cases";
import { COMBO_PRODUCT } from "@/lib/combo";
import { offerDeadline } from "@/lib/offerDeadline";
import { finishPhoto, formatMoney, isFinishId, isModelId } from "@/lib/catalog";
import { PAYMENT_METHOD_LABEL } from "@/commerce/labels";
import { getSalesPresentation } from "./salesPolicy";
import { ensureGiftReceiptToken } from "./giftReceipt";
import { listGallery } from "./gallery";
import type { AbandonedCart, CartLine, MoraOrder, OrderItem } from "@/commerce/types";
import { formatoDepartamentoEtiqueta } from "@/lib/colombiaGeo";

function escapeHtml(value: string) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function looksLikeEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

const EMAIL_BRAND = "Mora Ring";
const FONT = "Roboto,'Helvetica Neue',Helvetica,Arial,sans-serif";
const INK = "#16141f";
const SOFT = "#6a6580";
const MUTED = "#8b84a6";
const ACCENT = "#6f61b8";
const LILAC = "#e6e2f4";
const MIST = "#f4f3f8";
const PAPER = "#fbfbfd";
const WHITE = "#ffffff";
const LINE = "#ebe8f5";
const FROM_DEFAULT = `${EMAIL_BRAND} <no-responder@moraring.com>`;
const LOGO = "https://moraring.com/brand/wordmark.png";
const MARK = "https://moraring.com/brand/mark.png";

function siteUrl() {
  return (
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ||
    "https://moraring.com"
  );
}

export function orderTrackingUrl(orderNumber: string) {
  return `${siteUrl()}/pedido/${encodeURIComponent(orderNumber)}`;
}

function absoluteUrl(src: string) {
  if (/^https?:\/\//.test(src)) return src;
  return `${siteUrl()}${src.startsWith("/") ? "" : "/"}${src}`;
}

type PhotoLine = Pick<CartLine, "kind" | "modelId" | "finishId">;

/** La misma foto que el carrito; si la galería falla, la foto fija del color. */
async function linePhotos(lines: PhotoLine[]) {
  const byFinish = new Map<string, Promise<string>>();
  return Promise.all(
    lines.map((line) => {
      if (isCaseLine(line)) return Promise.resolve(absoluteUrl(caseColor(line.finishId).src));
      if (isComboLine(line)) return Promise.resolve(absoluteUrl(COMBO_PRODUCT.hero.src));
      if (!isModelId(line.modelId) || !isFinishId(line.finishId)) return Promise.resolve("");
      const modelId = line.modelId;
      const finishId = line.finishId;
      const key = `${modelId}:${finishId}`;
      let photo = byFinish.get(key);
      if (!photo) {
        photo = listGallery(modelId, { finishId })
          .then((images) => {
            const uploaded = images.find(
              (image) => !image.system && !image.hidden && !image.src.startsWith("data:"),
            );
            return absoluteUrl(uploaded?.src ?? finishPhoto(finishId));
          })
          .catch(() => absoluteUrl(finishPhoto(finishId)));
        byFinish.set(key, photo);
      }
      return photo;
    }),
  );
}

function button(href: string, label: string) {
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center" style="margin:0 auto">
    <tr>
      <td bgcolor="${ACCENT}" style="border-radius:999px;background:${ACCENT}">
        <a href="${escapeHtml(href)}" style="display:inline-block;padding:15px 34px;font-family:${FONT};font-size:15px;font-weight:500;line-height:1;color:${WHITE};text-decoration:none;border-radius:999px">${escapeHtml(label)}</a>
      </td>
    </tr>
  </table>`;
}

function sectionTitle(label: string) {
  return `<div style="margin:32px 0 6px;font-family:${FONT};font-size:12px;letter-spacing:0.1em;text-transform:uppercase;color:${MUTED};font-weight:500">${escapeHtml(label)}</div>`;
}

function nextSteps(steps: string[]) {
  const rows = steps
    .map(
      (text, index) => `<tr>
        <td width="34" valign="top" style="padding:${index === 0 ? "0" : "12px"} 0 0">
          <div style="width:24px;height:24px;border-radius:999px;background:${WHITE};color:${ACCENT};font-family:${FONT};font-size:12px;line-height:24px;text-align:center;font-weight:500">${index + 1}</div>
        </td>
        <td valign="top" style="padding:${index === 0 ? "2px" : "14px"} 0 0;font-family:${FONT};font-size:14px;line-height:1.55;color:${INK}">${escapeHtml(text)}</td>
      </tr>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${MIST};border-radius:16px">
    <tr><td style="padding:20px 22px">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${rows}</table>
    </td></tr>
  </table>`;
}

function itemRows(
  items: (CartLine & { name?: string; finishTitle?: string; unitPrice?: number; bonus?: boolean })[],
  photos: string[],
  withPrice: boolean,
) {
  return items
    .map((item, index) => {
      const photo = photos[index];
      const finish = lineFinishTitle(item);
      const meta = isAccessoryLine(item) ? finish : [finish, sizeCopy(item)].filter(Boolean).join(" · ");
      const qty = item.qty > 1 ? ` <span style="color:${MUTED}">×${item.qty}</span>` : "";
      const border = index === 0 ? "" : `border-top:1px solid ${LINE};`;
      const price =
        withPrice && item.unitPrice != null
          ? `<td align="right" valign="middle" style="${border}padding:14px 0;font-family:${FONT};font-size:15px;color:${INK};white-space:nowrap">${item.bonus ? "Obsequio" : formatMoney(item.unitPrice * item.qty)}</td>`
          : "";
      const thumb = photo
        ? `<img src="${escapeHtml(photo)}" alt="" width="64" height="64" style="display:block;width:64px;height:64px;border:0;border-radius:14px;object-fit:cover;background:${MIST}" />`
        : `<div style="width:64px;height:64px;border-radius:14px;background:${LILAC}"></div>`;
      return `<tr>
        <td width="64" valign="middle" style="${border}padding:14px 0">${thumb}</td>
        <td valign="middle" style="${border}padding:14px 12px 14px 16px;font-family:${FONT}">
          <div style="font-size:15px;line-height:1.3;color:${INK};font-weight:500">${escapeHtml(lineName(item))}${qty}</div>
          <div style="margin-top:4px;font-size:13px;line-height:1.4;color:${SOFT}">${escapeHtml(meta)}</div>
        </td>
        ${price}
      </tr>`;
    })
    .join("");
}

function orderNumberBox(order: MoraOrder) {
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${PAPER};border:1px solid ${LINE};border-radius:16px">
    <tr>
      <td style="padding:18px 20px;font-family:${FONT}">
        <div style="font-size:12px;letter-spacing:0.1em;text-transform:uppercase;color:${MUTED}">Número de pedido</div>
        <div style="margin-top:6px;font-size:21px;letter-spacing:0.04em;font-weight:500;color:${INK}">${escapeHtml(order.orderNumber)}</div>
      </td>
      <td align="right" style="padding:18px 20px;font-family:${FONT}">
        <div style="font-size:12px;letter-spacing:0.1em;text-transform:uppercase;color:${MUTED}">Total</div>
        <div style="margin-top:6px;font-size:21px;font-weight:500;color:${INK};white-space:nowrap">${formatMoney(order.totals.total)}</div>
      </td>
    </tr>
  </table>`;
}

function totalRow(label: string, value: string, strong = false) {
  const top = strong ? `padding-top:14px;border-top:1px solid ${LINE};` : "padding-top:8px;";
  const tone = strong ? `font-size:16px;color:${INK};font-weight:500` : `font-size:14px;color:${SOFT}`;
  return `<tr>
    <td style="${top}font-family:${FONT};${tone}">${label}</td>
    <td align="right" style="${top}font-family:${FONT};${tone};white-space:nowrap">${value}</td>
  </tr>`;
}

function shippingBlock(order: MoraOrder) {
  const depto = formatoDepartamentoEtiqueta(order.shipping.departamento);
  const name = [order.customer.firstName, order.customer.lastName].filter(Boolean).join(" ");
  const lines = [
    name,
    order.shipping.direccion,
    order.shipping.referencia,
    [order.shipping.ciudad, depto].filter(Boolean).join(", "),
  ]
    .map((line) => line?.trim())
    .filter(Boolean)
    .map((line) => escapeHtml(line as string))
    .join("<br />");
  return `${sectionTitle("Lo enviamos a")}
    <p style="margin:0;font-family:${FONT};font-size:14px;line-height:1.6;color:${INK}">${lines}</p>`;
}

function orderSummary(order: MoraOrder, photos: string[]) {
  const shipping = order.totals.shipping === 0 ? "Gratis" : formatMoney(order.totals.shipping);
  const carrier = order.shipping.carrierLabel ? ` · ${escapeHtml(order.shipping.carrierLabel)}` : "";
  const discount = order.totals.discount
    ? totalRow(
        `Descuento${
          order.meta?.promo?.applied
            ? ` · ${escapeHtml(order.meta.promo.label)}`
            : order.meta?.offerCode
              ? ` · ${escapeHtml(order.meta.offerCode)}`
              : ""
        }`,
        `−${formatMoney(order.totals.discount)}`,
      )
    : "";
  return `${orderNumberBox(order)}
    ${sectionTitle("Tu pedido")}
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${itemRows(order.items, photos, true)}</table>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:6px;border-top:1px solid ${LINE}">
      ${totalRow("Subtotal", formatMoney(order.totals.subtotal))}
      ${discount}
      ${totalRow(`Envío${carrier}`, shipping)}
      <tr><td colspan="2" style="height:10px;line-height:10px;font-size:0">&nbsp;</td></tr>
      ${totalRow("Total", formatMoney(order.totals.total), true)}
    </table>
    ${shippingBlock(order)}`;
}

function guideBox(label: string, guide: string, carrier?: string) {
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:24px;background:${MIST};border-radius:16px">
    <tr><td style="padding:18px 20px;font-family:${FONT}">
      <div style="font-size:12px;letter-spacing:0.1em;text-transform:uppercase;color:${MUTED}">${escapeHtml(label)}</div>
      <div style="margin-top:6px;font-size:19px;letter-spacing:0.03em;font-weight:500;color:${INK}">${escapeHtml(guide)}</div>
      ${carrier ? `<div style="margin-top:4px;font-size:13px;color:${SOFT}">con ${escapeHtml(carrier)}</div>` : ""}
    </td></tr>
  </table>`;
}

function shell(opts: {
  preheader: string;
  kicker: string;
  /** `plain` = etiqueta en texto normal, sin píldora ni mayúsculas. */
  kickerTone?: "pill" | "plain";
  title: string;
  intro: string;
  body: string;
  cta?: string;
  after?: string;
  help?: boolean;
  /** Margen lateral de la tarjeta. Por defecto 40; en móvil sin `<style>` conviene 24. */
  pad?: number;
}) {
  const pad = opts.pad ?? 40;
  const kicker =
    opts.kickerTone === "plain"
      ? `<div style="font-family:${FONT};font-size:14px;line-height:1.4;font-weight:500;color:${ACCENT}">${escapeHtml(opts.kicker)}</div>`
      : `<span style="display:inline-block;background:${LILAC};color:${ACCENT};font-size:12px;letter-spacing:0.08em;text-transform:uppercase;font-weight:500;padding:7px 13px;border-radius:999px">${escapeHtml(opts.kicker)}</span>`;
  const help =
    opts.help === false
      ? ""
      : `<tr>
            <td align="center" class="mora-pad" style="padding:28px 32px 0;font-family:${FONT};font-size:13px;line-height:1.6;color:${MUTED}">
              ¿Tienes alguna pregunta? Escríbenos a <a href="mailto:${escapeHtml(BRAND.contact.email)}" style="color:${ACCENT};text-decoration:none">${escapeHtml(BRAND.contact.email)}</a> o por <a href="${escapeHtml(BRAND.contact.whatsapp)}" style="color:${ACCENT};text-decoration:none">WhatsApp</a>. Con gusto te ayudamos.
            </td>
          </tr>`;
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="light" />
<meta name="supported-color-schemes" content="light" />
<title>${escapeHtml(opts.title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Roboto:wght@300;400;500&display=swap" rel="stylesheet" />
<style>
  body, table, td, a, p, div, h1 { font-family: ${FONT}; }
  a { color: ${ACCENT}; }
  @media (max-width: 620px) {
    .mora-pad { padding-left: 22px !important; padding-right: 22px !important; }
    .mora-title { font-size: 26px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:${MIST};-webkit-font-smoothing:antialiased">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${escapeHtml(opts.preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${MIST};padding:32px 12px">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px">
          <tr>
            <td align="center" style="padding:4px 0 24px">
              <img src="${LOGO}" alt="${EMAIL_BRAND}" width="132" style="display:block;margin:0 auto;border:0;outline:none;text-decoration:none;height:auto;width:132px;max-width:132px" />
            </td>
          </tr>
          <tr>
            <td style="background:${WHITE};border:1px solid ${LINE};border-radius:24px">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td class="mora-pad" style="padding:${pad === 40 ? 40 : 30}px ${pad}px 0;font-family:${FONT}">
                    ${kicker}
                    <h1 class="mora-title" style="margin:${opts.kickerTone === "plain" ? "10px" : "18px"} 0 0;font-family:${FONT};font-size:30px;line-height:1.15;font-weight:400;letter-spacing:-0.02em;color:${INK}">${escapeHtml(opts.title)}</h1>
                    <p style="margin:14px 0 0;font-family:${FONT};font-size:16px;line-height:1.6;font-weight:300;color:${SOFT}">${opts.intro}</p>
                  </td>
                </tr>
                <tr>
                  <td class="mora-pad" style="padding:${pad === 40 ? 28 : 22}px ${pad}px ${pad === 40 ? 40 : 30}px;font-family:${FONT};font-size:15px;line-height:1.6;color:${INK}">
                    ${opts.body}
                    ${opts.cta ? `<div style="margin-top:34px;text-align:center">${opts.cta}</div>` : ""}
                    ${opts.after ?? ""}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          ${help}
          <tr>
            <td align="center" style="padding:24px 24px 0">
              <img src="${MARK}" alt="" width="26" height="26" style="display:block;margin:0 auto;border:0;width:26px;height:auto" />
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:10px 24px 0;font-family:${FONT};font-size:12px;letter-spacing:0.16em;text-transform:uppercase;font-weight:500;color:${INK}">${EMAIL_BRAND}</td>
          </tr>
          <tr>
            <td align="center" style="padding:4px 24px 0;font-family:${FONT};font-size:12px;color:${MUTED}">${escapeHtml(BRAND.tagline)}</td>
          </tr>
          <tr>
            <td align="center" style="padding:10px 24px 8px;font-family:${FONT};font-size:12px">
              <a href="https://moraring.com" style="color:${ACCENT};text-decoration:none">moraring.com</a>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:6px 24px 0;font-family:${FONT};font-size:10px;line-height:1.4;color:${MIST}">${Date.now().toString(36)}</td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function plainText(html: string) {
  return html
    .replace(/<head[\s\S]*?<\/head>/i, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|h1|table)>/gi, "\n")
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, "$2 ($1)")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*/g, "\n\n")
    .trim();
}

async function sendResend(
  to: string | string[],
  subject: string,
  html: string,
  extras?: {
    replyTo?: string;
    attachments?: { filename: string; content: Buffer }[];
  },
) {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM?.trim() || FROM_DEFAULT;
  const recipients = (Array.isArray(to) ? to : [to]).map((item) => item.trim()).filter(Boolean);
  if (!key) {
    console.warn("[email] RESEND_API_KEY ausente; no se envió", subject, recipients.join(","));
    return { ok: false as const, error: "missing_resend" };
  }
  if (recipients.length === 0 || recipients.some((item) => !looksLikeEmail(item))) {
    return { ok: false as const, error: "invalid_email" };
  }

  const payload: Record<string, unknown> = {
    from,
    to: recipients,
    reply_to: extras?.replyTo || BRAND.contact.email,
    subject,
    html,
    text: plainText(html),
  };
  if (extras?.attachments?.length) {
    payload.attachments = extras.attachments.map((file) => ({
      filename: file.filename,
      content: file.content.toString("base64"),
    }));
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const text = await res.text();
    console.error("[email] resend", res.status, text.slice(0, 180));
    return { ok: false as const, error: text.slice(0, 300) };
  }
  return { ok: true as const };
}

function staffRecipients() {
  const extra = process.env.MORA_SALES_EMAIL?.trim();
  const to: string[] = [BRAND.contact.email];
  if (extra && extra.toLowerCase() !== BRAND.contact.email.toLowerCase()) to.push(extra);
  return to;
}

function firstNameOf(order: MoraOrder) {
  return escapeHtml(order.customer.firstName?.trim() || "");
}

const GIFT_LINK_TIMEOUT_MS = 2500;

/** Tarjeta «¿Es un regalo?» del correo. Si el enlace falla o tarda, el correo sale sin ella. */
async function giftReceiptCard(order: MoraOrder) {
  if (courtesyKind(order) || !cartHasRing(order.items)) return "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const token = await Promise.race([
      ensureGiftReceiptToken(order.id),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("gift link timeout")), GIFT_LINK_TIMEOUT_MS);
      }),
    ]);
    // El pedido que llega aquí puede no traer el estado recién guardado; el token ya lo validó.
    const rings = giftReceiptRings({ ...order, status: "paid" });
    const buttons = rings
      .map((ring, index) => {
        const href = `${siteUrl()}${giftReceiptPath(token, index)}`;
        const label = rings.length > 1 ? giftReceiptRingName(ring) : "Abrir comprobante de regalo";
        return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center" style="margin:14px auto 0">
          <tr><td bgcolor="#ffdf9e" style="border-radius:999px;background:#ffdf9e">
            <a href="${escapeHtml(href)}" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:14px;font-weight:500;line-height:1;color:#1d1240;text-decoration:none;border-radius:999px">${escapeHtml(label)}</a>
          </td></tr>
        </table>`;
      })
      .join("");
    return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:28px">
      <tr><td align="center" bgcolor="#1d1240" style="background:#1d1240;border-radius:20px;padding:22px 20px 26px;font-family:${FONT}">
        <div style="font-size:16px;letter-spacing:0.5em;line-height:1"><span style="color:#ffd27a">&#9679;</span><span style="color:#ff9ec4">&#9679;</span><span style="color:#b9a6ff">&#9679;</span><span style="color:#9fe0ff">&#9679;</span><span style="color:#ffd27a">&#9679;</span></div>
        <div style="margin-top:14px;font-family:Georgia,'Times New Roman',serif;font-style:italic;font-size:24px;line-height:1.2;color:#ffffff">¿Es un regalo?</div>
        <div style="margin:8px auto 0;max-width:340px;font-size:13px;line-height:1.6;color:#cfc6ee">Compártele una página navideña con su Mora Ring, con imagen y PDF para imprimir. No muestra precios ni tus datos.</div>
        ${buttons}
      </td></tr>
    </table>`;
  } catch (error) {
    console.error("[email gift receipt]", error);
    return "";
  } finally {
    clearTimeout(timer);
  }
}

export async function sendPaidCustomerEmail(order: MoraOrder) {
  const [sales, photos, giftCard] = await Promise.all([
    getSalesPresentation(),
    linePhotos(order.items),
    giftReceiptCard(order),
  ]);
  const withSizer = orderNeedsSize(order.items);
  const name = firstNameOf(order);
  const parentNumber = ridesWithParent(order) ? order.meta?.addonOf?.orderNumber : "";
  const steps = parentNumber
    ? [
        `Va en la misma caja de tu pedido ${parentNumber}. No lleva guía aparte.`,
        `Te avisamos con el pedido ${parentNumber} cuando salga.`,
      ]
    : withSizer
    ? [
        "Te enviamos el medidor de tallas a tu casa. Te escribimos apenas salga, con la guía para que lo sigas.",
        "Te lo pruebas con calma, en el dedo donde vas a llevar tu anillo.",
        "Nos cuentas qué número te quedó mejor, con tu número de pedido.",
        `Te enviamos tu anillo en esa talla.${sales.paidNote ? ` ${sales.paidNote}` : ""}`,
      ]
    : [
        "Ya estamos alistando tu pedido con mucho cariño.",
        "Te escribimos apenas salga, con la guía para que lo sigas.",
        sales.paidNote || "Lo recibes en la dirección que nos diste.",
      ];
  const sizeLink = withSizer
    ? `<p style="margin:22px 0 0;text-align:center;font-family:${FONT};font-size:13px;line-height:1.6;color:${SOFT}">¿Ya tienes tu talla? <a href="${escapeHtml(`${siteUrl()}${tallaPath(order.orderNumber)}`)}" style="color:${ACCENT};text-decoration:none;font-weight:500">Cuéntanos aquí</a></p>`
    : "";
  const courtesy = courtesyKind(order);
  const html = shell({
    preheader:
      courtesy === "warranty"
        ? `Tu reposición por garantía está confirmada. Pedido ${order.orderNumber}.`
        : courtesy === "gift"
          ? `Tu pedido está confirmado. Pedido ${order.orderNumber}.`
          : `Tu pago quedó aprobado. Pedido ${order.orderNumber}.`,
    kicker: courtesy === "warranty" ? "Reposición confirmada" : "Pedido confirmado",
    title:
      courtesy === "warranty"
        ? "Tu reposición está confirmada"
        : courtesy === "gift"
          ? "Tu pedido está confirmado"
          : name
            ? `¡Gracias, ${order.customer.firstName.trim()}!`
            : "¡Gracias por tu compra!",
    intro:
      courtesy === "warranty"
        ? `${
            order.meta?.warranty?.reason === "size"
              ? "Confirmamos tu cambio de talla por garantía."
              : "Confirmamos tu reposición por garantía de fábrica."
          } No tiene costo. Aquí tienes todo el detalle; guarda este correo para seguir cada paso.`
        : courtesy === "gift"
          ? "Tu pedido está confirmado. Es un regalo, no tiene costo. Aquí tienes todo el detalle; guarda este correo para seguir cada paso."
          : "Tu pago quedó aprobado y tu pedido está confirmado. Aquí tienes todo el detalle; guarda este correo para seguir cada paso.",
    body: `${orderSummary(order, photos)}
      ${sectionTitle("Lo que sigue")}
      ${nextSteps(steps)}`,
    cta: button(orderTrackingUrl(order.orderNumber), "Ver mi pedido"),
    after: `${sizeLink}${giftCard}`,
  });
  return sendResend(
    order.customer.email,
    courtesy === "warranty"
      ? `Tu reposición ${order.orderNumber} está confirmada · ${EMAIL_BRAND}`
      : `¡Listo! Tu pedido ${order.orderNumber} está confirmado · ${EMAIL_BRAND}`,
    html,
  );
}

export async function sendSizerDispatchedEmail(order: MoraOrder) {
  const guia = isLocalLeg(order.shipments?.sizer) ? "" : order.shipments?.sizer?.trackingNumber?.trim() || "";
  const carrier = order.shipments?.sizer?.carrierLabel || order.shipping.carrierLabel;
  const photos = await linePhotos(order.items);
  const name = firstNameOf(order);
  const html = shell({
    preheader: "Tu medidor de tallas ya va hacia ti.",
    kicker: "Medidor en camino",
    title: "Tu medidor ya va en camino.",
    intro: `${name ? `Hola, ${name}. ` : ""}Ya te enviamos el medidor de tallas a ${escapeHtml(order.shipping.ciudad)}. Cuando te llegue, pruébatelo con calma y cuéntanos qué número te quedó mejor. Apenas lo tengamos, te enviamos tu anillo.`,
    body: `${guia ? guideBox("Guía del medidor", guia, carrier) : ""}
      ${sectionTitle("Para elegir bien")}
      ${nextSteps([
        "Pruébatelo en el dedo donde vas a llevar tu anillo, mejor al final del día.",
        "Debe entrar sin forzar y no girar solo.",
        "Si dudas entre dos tallas, elige la más grande.",
      ])}
      ${sectionTitle("Tu pedido")}
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${itemRows(order.items, photos, false)}</table>`,
    cta: button(`${siteUrl()}${tallaPath(order.orderNumber)}`, "Contarles mi talla"),
  });
  return sendResend(
    order.customer.email,
    `Tu medidor va en camino · ${order.orderNumber} · ${EMAIL_BRAND}`,
    html,
  );
}

/** « El resto de tu pedido…» o «Este paquete es parte de…». Si no se puede leer, el correo sale sin él. */
async function splitNote(order: MoraOrder) {
  let siblings: Pick<MoraOrder, "orderNumber" | "status">[] = [];
  try {
    siblings = await Promise.all(
      (order.meta?.splitOut ?? []).map(async (part) => {
        const snap = await adminDb().collection(COLLECTIONS.orders).doc(part.childId).get();
        return { orderNumber: part.childNumber, status: snap.data()?.status as MoraOrder["status"] };
      }),
    );
  } catch (error) {
    console.error("[email paquete aparte]", error);
  }
  const note = splitNotice(order, siblings);
  return note ? ` ${escapeHtml(note)}` : "";
}

export async function sendDeliveredCustomerEmail(order: MoraOrder) {
  const items = packageItems(order);
  const photos = await linePhotos(items);
  const name = firstNameOf(order);
  const html = shell({
    preheader: "Tu pedido ya llegó. Gracias por elegir Mora Ring.",
    kicker: "Entregado",
    title: "Ya está en tus manos.",
    intro: `${name ? `Hola, ${name}. ` : ""}Tu pedido ${escapeHtml(order.orderNumber)} llegó a ${escapeHtml(order.shipping.ciudad)}. Esperamos que te quede tan bien como lo imaginaste.${await splitNote(order)}`,
    body: `${sectionTitle("Tu pedido")}
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${itemRows(items, photos, false)}</table>
      ${sectionTitle("Si necesitas algo")}
      <p style="margin:0;font-family:${FONT};font-size:15px;line-height:1.6;color:${SOFT}">Tienes un mes de garantía por fallas de fabricación. Si algo no se siente bien, escríbenos con tu número de pedido y te ayudamos.</p>`,
    cta: button(orderTrackingUrl(order.orderNumber), "Ver mi pedido"),
  });
  return sendResend(
    order.customer.email,
    `Tu pedido llegó · ${order.orderNumber} · ${EMAIL_BRAND}`,
    html,
  );
}

/** Cómo le vuelve la plata, según cómo pagó. Sin plazos: dependen del banco o de Addi. */
function refundHow(order: MoraOrder) {
  switch (order.payment.method) {
    case "bold":
    case "wompi":
    case "datafono":
      return "Lo devolvemos al mismo medio con el que pagaste. Según tu banco, puede tardar unos días hábiles en verse.";
    case "addi":
      return "Addi anula tu crédito y te avisa. Si ya pagaste alguna cuota, Addi te la devuelve.";
    case "sistecredito":
      return "Sistecrédito anula tu crédito y te avisa. Si ya pagaste alguna cuota, Sistecrédito te la devuelve.";
    default:
      return "Te escribimos para coordinar la devolución.";
  }
}

export async function sendCancelledCustomerEmail(order: MoraOrder) {
  const photos = await linePhotos(order.items);
  const name = firstNameOf(order);
  const paid = !isCourtesyOrder(order) && (Boolean(order.paidAt) || order.payment.status === "approved");
  const hello = name ? `Hola, ${name}. ` : "";
  const refund = order.refund && order.refund.amountCop > 0 ? order.refund : null;
  const creditNote = refund?.creditNote?.status === "success";
  const html = shell({
    preheader: refund
      ? `Cancelamos tu pedido y te devolvemos ${formatMoney(refund.amountCop)}.`
      : paid
        ? "Cancelamos tu pedido. Si pagaste, te ayudamos."
        : "Cancelamos tu pedido. No te cobramos nada.",
    kicker: "Pedido cancelado",
    title: "Cancelamos tu pedido.",
    intro: refund
      ? `${hello}Cancelamos el pedido ${escapeHtml(order.orderNumber)} y te devolvemos ${formatMoney(refund.amountCop)}. ${refundHow(order)}${creditNote ? " Te llega aparte la nota crédito que anula tu factura." : ""}`
      : paid
        ? `${hello}Cancelamos el pedido ${escapeHtml(order.orderNumber)}. Si el pago ya se hizo, escríbenos y te ayudamos con la devolución.`
        : `${hello}Cancelamos el pedido ${escapeHtml(order.orderNumber)}. No se cobró nada. Cuando quieras, puedes volver a pedir tu anillo.`,
    body: `${sectionTitle("Este era tu pedido")}
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${itemRows(order.items, photos, false)}</table>
      <p style="margin:22px 0 0;font-family:${FONT};font-size:15px;line-height:1.6;color:${SOFT}">Si esto fue un error o tienes una duda, respóndenos este correo o escríbenos por WhatsApp. Con gusto te ayudamos.</p>`,
    cta: button(BRAND.contact.whatsapp, "Escribirnos"),
  });
  return sendResend(
    order.customer.email,
    `Pedido cancelado ${order.orderNumber} · ${EMAIL_BRAND}`,
    html,
  );
}

/** Sale al crear la guía: el paquete ya está listo y la transportadora lo recoge. */
export async function sendGuideReadyCustomerEmail(order: MoraOrder, kind: "sizer" | "rings" = "rings") {
  const leg = order.shipments?.[kind];
  const guia = leg?.trackingNumber?.trim() || "";
  const carrier = leg?.carrierLabel || order.shipping.carrierLabel;
  const items = packageItems(order);
  const photos = await linePhotos(items);
  const name = firstNameOf(order);
  const city = escapeHtml(order.shipping.ciudad);
  const sizer = kind === "sizer";
  const what = sizer ? "Tu medidor" : "Tu pedido";
  const split = sizer ? "" : await splitNote(order);
  const replaces = replacesNotifiedGuide(order, kind);
  const moved = replacedAddressChanged(order, kind);
  if (isLocalLeg(leg)) {
    // Rótulo de Mora que reemplaza otra guía: sale con domiciliario y no hay rastreo.
    const local = shell({
      preheader: `${what} sale con un domiciliario de Mora${moved ? " a tu nueva dirección" : ""}.`,
      kicker: moved ? "Destino actualizado" : "Listo para salir",
      title: `${what} sale con domiciliario.`,
      intro: `${name ? `Hola, ${name}. ` : ""}${moved ? "Actualizamos tu dirección de entrega. " : ""}${
        replaces ? "La guía que te habíamos enviado queda reemplazada y ya no aplica. " : ""
      }${what} lo lleva un domiciliario de Mora, sin número de rastreo.${split}`,
      body: `${shippingBlock(order)}
        ${sectionTitle(what)}
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${itemRows(items, photos, false)}</table>`,
      cta: button(orderTrackingUrl(order.orderNumber), "Ver mi pedido"),
    });
    return sendResend(
      order.customer.email,
      `${what} sale con domiciliario${moved ? " a tu nueva dirección" : ""} · ${order.orderNumber} · ${EMAIL_BRAND}`,
      local,
    );
  }
  const html = shell({
    preheader: sizer
      ? "Tu medidor de tallas ya tiene guía y sale muy pronto."
      : "Tu pedido ya está empacado y tiene guía.",
    kicker: "Listo para salir",
    title: sizer ? "Tu medidor ya tiene guía." : "Tu anillo está listo para salir.",
    intro: `${name ? `Hola, ${name}. ` : ""}${
      replaces ? "Esta es una guía nueva que reemplaza la que te enviamos antes. " : ""
    }${
      sizer
        ? "Ya alistamos tu medidor de tallas"
        : "Ya empacamos tu pedido con mucho cariño"
    } y le asignamos su guía${carrier ? ` con ${escapeHtml(carrier)}` : ""}. La transportadora lo recoge y sale hacia ${city}${replaces ? ", a la dirección que se muestra abajo" : ""}.${split}`,
    body: `${guia ? guideBox(sizer ? "Guía del medidor" : "Tu guía", guia, carrier) : ""}
      ${replaces ? shippingBlock(order) : ""}
      ${sectionTitle("Lo que sigue")}
      ${nextSteps([
        `${carrier || "La transportadora"} recoge el paquete. El rastreo puede tardar unas horas en mostrar movimiento.`,
        "Te escribimos de nuevo apenas vaya en camino.",
        sizer
          ? "Cuando te llegue, te lo pruebas con calma y nos cuentas tu talla."
          : replaces
            ? "Lo recibes en la dirección que se muestra arriba, junto a la guía."
            : "Lo recibes en la dirección que nos diste.",
      ])}
      ${sectionTitle(what)}
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${itemRows(items, photos, false)}</table>
      ${replaces ? "" : shippingBlock(order)}`,
    cta: button(orderTrackingUrl(order.orderNumber), "Seguir mi pedido"),
  });
  return sendResend(
    order.customer.email,
    `${replaces ? "Nueva guía: " : ""}${what} está listo para salir · ${order.orderNumber}${guia ? ` · guía ${guia}` : ""} · ${EMAIL_BRAND}`,
    html,
  );
}

/** `extras`: piezas cobradas en otra venta que van en la misma caja. */
export async function sendDispatchedCustomerEmail(order: MoraOrder, extras: OrderItem[] = []) {
  const local = isLocalLeg(order.shipments?.rings);
  const guia = local ? "" : order.shipments?.rings?.trackingNumber?.trim() || "";
  const carrier = order.shipments?.rings?.carrierLabel || order.shipping.carrierLabel;
  const items = [...packageItems(order), ...extras];
  const photos = await linePhotos(items);
  const name = firstNameOf(order);
  const html = shell({
    preheader: "Tu pedido ya salió y va hacia ti.",
    kicker: "En camino",
    title: "Tu anillo ya va en camino.",
    intro: `${name ? `Hola, ${name}. ` : ""}${
      local
        ? `Tu pedido ya salió con un domiciliario de Mora y va hacia tu dirección en ${localCityName(order)}.`
        : `Tu pedido ya salió y va hacia ${escapeHtml(order.shipping.ciudad)}.`
    } Muy pronto lo tienes en tus manos.${await splitNote(order)}`,
    body: `${guia ? guideBox("Tu guía", guia, carrier) : ""}
      ${sectionTitle("Tu pedido")}
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${itemRows(items, photos, false)}</table>
      ${shippingBlock(order)}`,
    cta: button(orderTrackingUrl(order.orderNumber), "Seguir mi pedido"),
  });
  return sendResend(
    order.customer.email,
    `Tu pedido va en camino · ${order.orderNumber}${guia ? ` · guía ${guia}` : ""} · ${EMAIL_BRAND}`,
    html,
  );
}

function whatsappLink(phone: string) {
  const digits = phone.replace(/\D/g, "");
  if (!digits) return "";
  return `https://wa.me/${digits.length === 10 ? `57${digits}` : digits}`;
}

function detailRow(label: string, value: string) {
  return `<tr>
    <td valign="top" style="padding:8px 0;font-family:${FONT};font-size:13px;color:${MUTED};width:110px">${escapeHtml(label)}</td>
    <td valign="top" style="padding:8px 0;font-family:${FONT};font-size:14px;color:${INK}">${value}</td>
  </tr>`;
}

export async function sendPaidStaffEmail(order: MoraOrder) {
  const photos = await linePhotos(order.items);
  const customer = order.customer;
  const fullName = [customer.firstName, customer.lastName].filter(Boolean).join(" ") || "Cliente";
  const wa = whatsappLink(customer.phone ?? "");
  const pieces = order.items.reduce((sum, item) => sum + item.qty, 0);
  const method = PAYMENT_METHOD_LABEL[order.payment.method];
  const sizerNote = orderNeedsSize(order.items)
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:20px;background:${LILAC};border-radius:14px">
        <tr><td style="padding:14px 18px;font-family:${FONT};font-size:14px;line-height:1.5;color:${INK}">Pidió <strong style="font-weight:500">medidor de tallas</strong>: primero sale el medidor y luego el anillo.</td></tr>
      </table>`
    : "";
  const courtesy = courtesyLabel(order);
  const html = shell({
    preheader: courtesy
      ? `${courtesy} · ${fullName} · ${order.orderNumber}`
      : `${fullName} · ${formatMoney(order.totals.total)} · ${method}`,
    kicker: courtesy ? `Nuevo pedido · ${courtesy}` : "Nueva venta",
    title: courtesy ? `Salió un pedido de ${courtesy.toLowerCase()}` : `Entró una venta de ${formatMoney(order.totals.total)}`,
    intro: courtesy
      ? `${escapeHtml(fullName)} recibe ${pieces} ${pieces === 1 ? "pieza" : "piezas"} sin costo (${courtesy.toLowerCase()}). No es una venta.`
      : `${escapeHtml(fullName)} compró ${pieces} ${pieces === 1 ? "pieza" : "piezas"} con ${escapeHtml(method)}.`,
    body: `${sectionTitle("Cliente")}
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
        ${detailRow("Nombre", escapeHtml(fullName))}
        ${detailRow("Correo", `<a href="mailto:${escapeHtml(customer.email)}" style="color:${ACCENT};text-decoration:none">${escapeHtml(customer.email)}</a>`)}
        ${detailRow("Teléfono", wa ? `<a href="${escapeHtml(wa)}" style="color:${ACCENT};text-decoration:none">${escapeHtml(customer.phone)}</a>` : escapeHtml(customer.phone ?? ""))}
        ${customer.documentNumber ? detailRow("Documento", escapeHtml(`${customer.documentType ?? "CC"} ${customer.documentNumber}`)) : ""}
        ${detailRow("Pago", escapeHtml(courtesy ?? method))}
      </table>
      ${sizerNote}
      <div style="height:24px;line-height:24px;font-size:0">&nbsp;</div>
      ${orderSummary(order, photos)}`,
    cta: button(`${siteUrl()}/superadmin/ventas`, "Abrir ventas"),
    help: false,
  });
  return sendResend(
    staffRecipients(),
    courtesy
      ? `${courtesy} ${order.orderNumber} · ${EMAIL_BRAND}`
      : `Nueva venta ${order.orderNumber} · ${formatMoney(order.totals.total)} · ${EMAIL_BRAND}`,
    html,
    { replyTo: looksLikeEmail(customer.email ?? "") ? customer.email : undefined },
  );
}

/** Con `sessionId` el enlace además rearma el carrito si lo abren en otro dispositivo. */
export function abandonedCheckoutUrl(code: string, sessionId?: string) {
  const session = sessionId ? `&carrito=${encodeURIComponent(sessionId)}` : "";
  return `${siteUrl()}/checkout?oferta=${encodeURIComponent(code)}${session}`;
}

/** Página con el botón «Copiar código»: un correo no puede copiar al portapapeles. */
function couponCopyUrl(code: string, sessionId: string) {
  return `${siteUrl()}/cupon?c=${encodeURIComponent(code)}&p=${encodeURIComponent(sessionId)}`;
}

const HERO_DEEP = "#5a4da6";

/**
 * Tarjeta protagonista. Todo el texto va en una imagen (`/api/countdown`) sobre el fondo lila:
 * Gmail en modo oscuro vuelve negro el texto blanco, y una imagen no la toca. La imagen entera
 * es el enlace al checkout; debajo de la tarjeta queda el código en texto normal.
 */
function offerHero(opts: { image: string; alt: string; href: string; code: string; copyUrl: string }) {
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="${ACCENT}" style="background:${ACCENT};background-image:linear-gradient(140deg,${HERO_DEEP} 0%,${ACCENT} 48%,#a394e4 100%);border-radius:22px">
    <tr><td align="center" style="padding:32px 14px 30px;font-family:${FONT}">
      <a href="${escapeHtml(opts.href)}" style="display:block;text-decoration:none;color:${WHITE}">
        <img src="${escapeHtml(opts.image)}" alt="${escapeHtml(opts.alt)}" width="300" style="display:block;margin:0 auto;border:0;outline:none;width:300px;max-width:100%;height:auto;font-family:${FONT};font-size:17px;line-height:1.5;color:${WHITE}" />
      </a>
    </td></tr>
  </table>
  <div style="margin-top:14px;text-align:center;font-family:${FONT};font-size:13px;line-height:1.6;color:${SOFT}">
    Código <span style="font-weight:500;letter-spacing:0.08em;color:${INK}">${escapeHtml(opts.code)}</span>
    &nbsp;·&nbsp; <a href="${escapeHtml(opts.copyUrl)}" style="color:${ACCENT};text-decoration:underline">Copiar código</a>
  </div>`;
}

function perkRows(lines: string[]) {
  return lines
    .filter(Boolean)
    .map(
      (line) =>
        `<tr><td style="padding:4px 0;font-family:${FONT};font-size:14px;line-height:1.55;color:${SOFT}">· ${escapeHtml(line)}</td></tr>`,
    )
    .join("");
}

export async function renderAbandonedOfferEmail(cart: AbandonedCart) {
  const offer = cart.offer;
  if (!offer) return null;

  const name = cart.customer.firstName?.trim();
  const photos = await linePhotos(cart.items);
  const discounted = Math.max(0, cart.subtotal - offer.discountCop);
  const saving = formatMoney(offer.discountCop);
  const percent = offer.kind === "percent";
  const headline = percent ? `${offer.value} % de descuento` : `${saving} de descuento`;
  const href = abandonedCheckoutUrl(offer.code, cart.sessionId);
  const query = new URLSearchParams(
    percent ? { p: String(offer.value), s: String(offer.discountCop) } : { a: String(offer.discountCop) },
  );
  if (offer.expiresAt) query.set("t", String(offer.expiresAt));
  const hero = offerHero({
    image: `${siteUrl()}/api/countdown?${query.toString()}`,
    alt: `${headline} en tu pedido.${offer.expiresAt ? ` Hasta el ${offerDeadline(offer.expiresAt)}.` : ""} Usar mi descuento`,
    href,
    code: offer.code,
    copyUrl: couponCopyUrl(offer.code, cart.sessionId),
  });
  const ring = cartHasRing(cart.items);
  const perks = perkRows([
    ring ? "Envío gratis a toda Colombia." : "",
    "Paga con tarjeta, PSE, Nequi o a cuotas con Addi.",
    ring ? "¿Dudas con la talla? Te enviamos el medidor primero." : "",
  ]);
  const title = `Te regalamos ${percent ? `${offer.value}%` : saving} de descuento en tu ${ring ? "Mora Ring" : "pedido"}`;
  const html = shell({
    preheader: `Guardamos tu pedido con ${headline}.${offer.expiresAt ? ` Hasta el ${offerDeadline(offer.expiresAt)}.` : " Ya viene aplicado en el botón."}`,
    kicker: "Te lo guardamos",
    kickerTone: "plain",
    title,
    pad: 24,
    intro: `${name ? `Hola, ${escapeHtml(name)}. ` : "Hola. "}Dejaste tu pedido a medio camino, así que lo guardamos y le pusimos un descuento para que lo termines cuando quieras.`,
    body: `${hero}
      <div style="margin:32px 0 4px;font-family:${FONT};font-size:15px;font-weight:500;color:${INK}">Tu pedido</div>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${itemRows(cart.items, photos, false)}</table>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:6px;border-top:1px solid ${LINE}">
        ${totalRow("Antes", `<span style="text-decoration:line-through">${formatMoney(cart.subtotal)}</span>`)}
        ${totalRow(percent ? `Tu descuento · ${offer.value} %` : "Tu descuento", `<span style="color:${ACCENT};font-weight:500">−${saving}</span>`)}
        <tr><td colspan="2" style="height:10px;line-height:10px;font-size:0">&nbsp;</td></tr>
        <tr>
          <td style="padding-top:14px;border-top:1px solid ${LINE};font-family:${FONT};font-size:16px;font-weight:500;color:${INK}">Pagas</td>
          <td align="right" style="padding-top:14px;border-top:1px solid ${LINE};font-family:${FONT};font-size:24px;line-height:1.1;font-weight:500;letter-spacing:-0.01em;color:${INK};white-space:nowrap">${formatMoney(discounted)}</td>
        </tr>
      </table>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:22px">${perks}</table>`,
    cta: button(href, "Terminar mi pedido"),
  });
  return { html, subject: title };
}

export async function sendAbandonedOfferEmail(cart: AbandonedCart) {
  const email = cart.customer.email?.trim();
  const mail = email ? await renderAbandonedOfferEmail(cart) : null;
  if (!email || !mail) return { ok: false as const, error: "missing_offer" };
  return sendResend(email, mail.subject, mail.html);
}

/** Rearma el carrito en el checkout aunque lo abran en otro dispositivo. */
export function abandonedResumeUrl(sessionId: string) {
  return `${siteUrl()}/checkout?carrito=${encodeURIComponent(sessionId)}`;
}

/** Recordatorio sin descuento: el mismo carrito, tal como lo dejaron. */
export async function sendAbandonedReminderEmail(cart: AbandonedCart) {
  const email = cart.customer.email?.trim();
  if (!email || cart.items.length === 0) return { ok: false as const, error: "missing_email" };

  const name = cart.customer.firstName?.trim();
  const photos = await linePhotos(cart.items);
  const ring = cartHasRing(cart.items);
  const perks = perkRows([
    ring ? "Envío gratis a toda Colombia." : "",
    "Paga con tarjeta, PSE, Nequi o a cuotas con Addi.",
    ring ? "¿Dudas con la talla? Te enviamos el medidor primero." : "",
  ]);
  const html = shell({
    preheader: "Guardamos tu pedido tal como lo dejaste.",
    kicker: "Te lo guardamos",
    kickerTone: "plain",
    title: "Tu Mora sigue aquí.",
    intro: `${name ? `Hola, ${escapeHtml(name)}. ` : "Hola. "}Vimos que empezaste tu pedido y no alcanzaste a terminarlo. Lo dejamos guardado tal como lo elegiste, por si quieres retomarlo.`,
    body: `<div style="margin:8px 0 4px;font-family:${FONT};font-size:15px;font-weight:500;color:${INK}">Tu pedido</div>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${itemRows(cart.items, photos, false)}</table>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:6px;border-top:1px solid ${LINE}">
        ${totalRow("Subtotal", formatMoney(cart.subtotal), true)}
      </table>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:22px">${perks}</table>`,
    cta: button(abandonedResumeUrl(cart.sessionId), "Retomar mi pedido"),
  });
  return sendResend(email, `Guardamos tu pedido · ${EMAIL_BRAND}`, html);
}

/** Sale al enviar la encuesta de reseña: el cupón de un solo uso que se ganó. */
export async function sendSurveyCouponEmail(input: { email: string; firstName: string; coupon: string }) {
  const name = escapeHtml(input.firstName.trim());
  const code = escapeHtml(input.coupon);
  const couponBox = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${PAPER};border:1px dashed #cfc8ea;border-radius:18px">
    <tr><td align="center" style="padding:26px 20px 24px;font-family:${FONT}">
      <div style="font-size:12px;letter-spacing:0.1em;text-transform:uppercase;color:${MUTED}">Tu cupón · 10 %</div>
      <div style="margin-top:10px;font-size:26px;letter-spacing:0.14em;font-weight:500;color:${INK}">${code}</div>
      <div style="margin-top:12px;font-size:13px;color:${SOFT}">Un solo uso &nbsp;·&nbsp; <a href="${escapeHtml(`${siteUrl()}/cupon?c=${encodeURIComponent(input.coupon)}`)}" style="color:${ACCENT};text-decoration:underline">Copiar código</a></div>
    </td></tr>
  </table>`;
  const html = shell({
    preheader: `Gracias por contarnos. Tu cupón ${input.coupon} te da 10 % en tu próxima compra.`,
    kicker: "Gracias por contarnos",
    kickerTone: "plain",
    title: "Tu 10 % ya es tuyo.",
    pad: 24,
    intro: `${name ? `Hola, ${name}. ` : "Hola. "}Gracias por tomarte un momento para contarnos cómo te va con tu Mora Ring. Aquí tienes tu cupón para la próxima compra, para ti o para regalar.`,
    body: `${couponBox}
      <p style="margin:20px 0 0;font-family:${FONT};font-size:14px;line-height:1.6;color:${SOFT}">Escríbelo en «¿Tienes un código de descuento?» al pagar. Aplica sobre el subtotal y sirve una sola vez.</p>`,
    cta: button(siteUrl(), "Ir a la tienda"),
  });
  return sendResend(input.email, `Tu cupón de 10 % · ${EMAIL_BRAND}`, html);
}

const CREATOR_LILAC = "#6f61b8";
const CREATOR_MIST = "#f4f3f8";
const CREATOR_INK = "#3d3852";
const CREATOR_SOFT = "#6a6580";
const CREATOR_LINE = "#e6e2f4";

function creatorInterestShell(input: { name: string }) {
  const hello = escapeHtml(input.name.trim() || "Hola");
  const banner = `${siteUrl()}/creadores/fondo.jpg`;
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="light" />
<title>Estamos emocionados · ${EMAIL_BRAND}</title>
</head>
<body style="margin:0;padding:0;background:${CREATOR_MIST}">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all">Recibimos tu registro. Revisaremos tus redes y nos comunicaremos pronto.</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${CREATOR_MIST};padding:32px 14px">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fbfbfd;border:1px solid ${CREATOR_LINE};border-radius:4px;overflow:hidden">
          <tr>
            <td style="padding:0;line-height:0;background:#fbfbfd">
              <img src="${banner}" alt="" width="560" height="224" style="display:block;width:100%;max-width:560px;height:auto;border:0;opacity:0.92" />
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:28px 32px 8px;background:#fbfbfd">
              <img src="${LOGO}" alt="${EMAIL_BRAND}" width="148" height="46" style="display:block;margin:0 auto;border:0;outline:none;height:auto;max-width:148px;opacity:0.88" />
            </td>
          </tr>
          <tr>
            <td style="padding:8px 36px 0;color:${CREATOR_INK};font-family:Roboto,ui-sans-serif,system-ui,-apple-system,sans-serif;background:#fbfbfd">
              <div style="font-size:11px;letter-spacing:0.2em;text-transform:uppercase;color:#8b84a6;font-weight:400">Creadores</div>
              <h1 style="margin:12px 0 0;font-size:32px;line-height:1.08;font-weight:300;letter-spacing:-0.04em;color:${CREATOR_INK}">Estamos emocionados.</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 36px 36px;font-family:Roboto,ui-sans-serif,system-ui,-apple-system,sans-serif;font-size:15px;line-height:1.65;background:#fbfbfd;color:${CREATOR_SOFT}">
              <p style="margin:0 0 20px;color:${CREATOR_SOFT};font-weight:300">Hola ${hello}. Recibimos tu registro para usar ${EMAIL_BRAND} antes que nadie.</p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${CREATOR_MIST};border:1px solid ${CREATOR_LINE};border-radius:16px">
                <tr>
                  <td style="padding:20px 22px">
                    <p style="margin:0;font-size:15px;line-height:1.6;color:${CREATOR_INK};font-weight:300">Vamos a revisar tus redes con calma.</p>
                    <p style="margin:14px 0 0;font-size:15px;line-height:1.6;color:${CREATOR_INK};font-weight:400">Nos comunicaremos pronto contigo.</p>
                  </td>
                </tr>
              </table>
              <p style="margin:22px 0 0;font-size:13px;line-height:1.55;color:#8b84a6;font-weight:300">Si tienes dudas, escríbenos a <a href="mailto:${escapeHtml(BRAND.contact.email)}" style="color:${CREATOR_LILAC};text-decoration:none">${escapeHtml(BRAND.contact.email)}</a>.</p>
            </td>
          </tr>
          <tr>
            <td style="padding:22px 36px 28px;background:#fbfbfd;border-top:1px solid ${CREATOR_LINE};font-family:Roboto,ui-sans-serif,system-ui,-apple-system,sans-serif">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td width="28" style="vertical-align:middle">
                    <img src="${MARK}" alt="" width="28" height="28" style="display:block;border:0;width:28px;height:auto;opacity:0.9" />
                  </td>
                  <td style="padding-left:12px;vertical-align:middle">
                    <div style="color:${CREATOR_INK};font-size:12px;letter-spacing:0.14em;text-transform:uppercase;font-weight:400">${EMAIL_BRAND}</div>
                    <div style="margin-top:3px;color:#8b84a6;font-size:12px;font-weight:300">${escapeHtml(BRAND.tagline)}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export async function sendCreatorInterestEmail(input: { name: string; email: string }) {
  const html = creatorInterestShell({ name: input.name });
  return sendResend(input.email, "Estamos emocionados · nos comunicaremos pronto", html, {
    replyTo: BRAND.contact.email,
  });
}

export async function sendCreatorStaffEmail(input: {
  name: string;
  email: string;
  phone: string;
  network: string;
  secondary?: string;
  followersLabel: string;
  audience: string;
  shots: { filename: string; content: Buffer }[];
}) {
  const to = staffRecipients();
  const html = shell({
    preheader: `${input.name} · ${input.followersLabel} seguidores`,
    kicker: "Creadores",
    title: "Nueva postulación.",
    intro: `${escapeHtml(input.name)} quiere el anillo en primicia.`,
    body: `
      <p style="margin:0 0 14px;font-size:15px;line-height:1.6">${escapeHtml(input.network)}<br />${escapeHtml(input.followersLabel)} seguidores</p>
      ${input.secondary ? `<p style="margin:0 0 14px;font-size:14px;color:${SOFT}">También ${escapeHtml(input.secondary)}</p>` : ""}
      ${input.audience ? `<p style="margin:0 0 14px;font-size:15px;line-height:1.6">${escapeHtml(input.audience)}</p>` : ""}
      <p style="margin:0;font-size:13px;color:${SOFT}">${escapeHtml(input.email)} · ${escapeHtml(input.phone)}</p>
    `,
  });
  return sendResend(to, `Creador · ${input.name} · ${input.followersLabel}`, html, {
    replyTo: input.email,
    attachments: input.shots,
  });
}

export async function sendSupportStaffEmail(input: {
  ticket: string;
  name: string;
  email: string;
  topic: string;
  message: string;
}) {
  const html = shell({
    preheader: `${input.ticket} · ${input.topic}`,
    kicker: "Soporte",
    title: `Ticket ${input.ticket}.`,
    intro: `${escapeHtml(input.name)} escribió desde la web.`,
    body: `
      <p style="margin:0 0 10px;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:${SOFT}">${escapeHtml(input.topic)}</p>
      <p style="margin:0 0 18px;font-size:16px;line-height:1.65;font-weight:300;white-space:pre-wrap">${escapeHtml(input.message)}</p>
      <p style="margin:0;font-size:13px;color:${SOFT}">${escapeHtml(input.email)}</p>
    `,
    help: false,
  });
  return sendResend(staffRecipients(), `Soporte ${input.ticket} · ${input.topic}`, html, {
    replyTo: input.email,
  });
}

export async function sendSupportAckEmail(input: {
  ticket: string;
  name: string;
  email: string;
}) {
  const hello = escapeHtml(input.name.trim().split(/\s+/)[0] || "");
  const html = shell({
    preheader: `Recibimos tu nota. ${input.ticket}`,
    kicker: "Soporte",
    title: "Ya te leímos.",
    intro: hello
      ? `Hola ${hello}. Tu ticket es ${escapeHtml(input.ticket)}.`
      : `Tu ticket es ${escapeHtml(input.ticket)}.`,
    body: `<p style="margin:0;font-size:16px;line-height:1.65;font-weight:300;color:${SOFT}">Te escribimos a este correo. Si tarda, WhatsApp está al pie de moraring.com/soporte.</p>`,
    help: false,
  });
  return sendResend(input.email, `Recibimos tu nota · ${input.ticket}`, html, {
    replyTo: BRAND.contact.email,
  });
}

/** Resumen del monitor de anuncios: qué decidió el piloto y qué queda por decidir. */
export async function sendAdsDigestEmail(input: {
  to: string;
  headline: string;
  applied: { title: string; target: string; ok: boolean; error?: string }[];
  pending: { title: string; target: string; why: string }[];
}) {
  const row = (title: string, detail: string) =>
    `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:${INK}">${escapeHtml(title)}<br><span style="font-size:13px;color:${SOFT}">${escapeHtml(detail)}</span></p>`;
  const block = (label: string, rows: string[]) =>
    rows.length === 0
      ? ""
      : `<p style="margin:22px 0 12px;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:${SOFT}">${escapeHtml(label)}</p>${rows.join("")}`;
  const html = shell({
    preheader: input.headline,
    kicker: "Anuncios",
    title: "Tus campañas hoy.",
    intro: escapeHtml(input.headline),
    body:
      block(
        "Lo que hizo el piloto",
        input.applied.map((item) =>
          row(
            `${item.ok ? "Hecho" : "No se pudo"}: ${item.title}`,
            item.ok ? item.target : `${item.target} · ${item.error ?? ""}`,
          ),
        ),
      ) +
      block(
        "Por decidir",
        input.pending.map((item) => row(item.title, [item.target, item.why].filter(Boolean).join(" · "))),
      ),
    cta: button(`${siteUrl()}/superadmin/anuncios`, "Abrir Anuncios"),
    help: false,
  });
  return sendResend(input.to, `Anuncios · ${input.headline.slice(0, 70)}`, html);
}
