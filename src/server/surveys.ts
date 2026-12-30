import { createHash, randomBytes, randomUUID } from "node:crypto";
import { FieldValue, type DocumentData, type WriteBatch } from "firebase-admin/firestore";
import { getDiscountCode, createDiscountCode } from "./discountCodes";
import { COLLECTIONS, DOCS } from "@/commerce/paths";
import {
  SURVEY_COMMENT_MAX,
  SURVEY_COMMENT_MIN,
  SURVEY_COUPON_PERCENT,
  SURVEY_COUPON_PREFIX,
  SURVEY_INVITE_RE,
  SURVEY_INVITE_TTL_MS,
  SURVEY_MESSAGE_DEFAULT,
  SURVEY_MESSAGE_MAX,
  SURVEY_NAME_MAX,
  SURVEY_NAME_MIN,
  SURVEY_OPEN_PER_DAY,
  SURVEY_OPEN_PER_IP_DAY,
  SURVEY_PHOTO_MAX_BYTES,
  SURVEY_PHOTO_MIME,
  firstNameOf,
  looksLikeEmail,
  reviewerName,
  surveyMessage,
  surveyPath,
  type AdminSurvey,
  type PublicReview,
  type Survey,
  type SurveyInviteView,
  type SurveyPublish,
  type SurveySettings,
} from "@/commerce/surveys";
import type { MoraOrder } from "@/commerce/types";
import { adminBucket, adminDb } from "@/lib/firebaseAdmin";
import { siteUrl } from "@/lib/site";
import { sendSurveyCouponEmail } from "./email";
import { listOrdersForChat } from "./orders";
import { getConversation } from "./whatsapp";

type SurveyInvite = {
  code: string;
  conversationId?: string;
  phone?: string;
  name: string;
  email: string;
  orderNumber?: string;
  createdAt: number;
  createdBy?: string;
  /** Mientras se guarda una respuesta: evita dos cupones por doble toque. */
  claimedAt?: number;
  surveyId?: string;
  answeredAt?: number;
};

const CLAIM_MS = 2 * 60 * 1000;
const PHOTO_DIR = "surveys/";

function invites() {
  return adminDb().collection(COLLECTIONS.surveyInvites);
}

function surveys() {
  return adminDb().collection(COLLECTIONS.surveys);
}

function fail(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}

function text(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function inviteCode() {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = randomBytes(10);
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
}

function couponCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(5);
  return `${SURVEY_COUPON_PREFIX}-${Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("")}`;
}

function asInvite(code: string, data: DocumentData | undefined): SurveyInvite {
  return {
    code,
    conversationId: data?.conversationId || undefined,
    phone: data?.phone || undefined,
    name: String(data?.name ?? ""),
    email: String(data?.email ?? ""),
    orderNumber: data?.orderNumber || undefined,
    createdAt: Number(data?.createdAt ?? 0),
    createdBy: data?.createdBy || undefined,
    claimedAt: typeof data?.claimedAt === "number" ? data.claimedAt : undefined,
    surveyId: data?.surveyId || undefined,
    answeredAt: typeof data?.answeredAt === "number" ? data.answeredAt : undefined,
  };
}

function asSurvey(id: string, data: DocumentData | undefined): Survey {
  const publish = data?.publish === "text" || data?.publish === "image" ? data.publish : "off";
  return {
    id,
    source: data?.source === "open" ? "open" : "crm",
    inviteCode: String(data?.inviteCode ?? ""),
    conversationId: data?.conversationId || undefined,
    phone: data?.phone || undefined,
    name: String(data?.name ?? ""),
    email: String(data?.email ?? ""),
    orderNumber: data?.orderNumber || undefined,
    stars: Math.min(5, Math.max(1, Math.round(Number(data?.stars ?? 5)))),
    comment: String(data?.comment ?? ""),
    photo: data?.photo?.path ? { path: String(data.photo.path), mime: String(data.photo.mime ?? "image/jpeg") } : undefined,
    coupon: String(data?.coupon ?? ""),
    emailSent: data?.emailSent === true,
    createdAt: Number(data?.createdAt ?? 0),
    publish,
    publishedAt: typeof data?.publishedAt === "number" ? data.publishedAt : undefined,
    publishedBy: data?.publishedBy || undefined,
  };
}

export async function getSurveySettings(): Promise<SurveySettings> {
  const snap = await adminDb().doc(DOCS.surveys).get();
  const data = snap.data();
  const message = typeof data?.message === "string" && data.message.trim() ? data.message : SURVEY_MESSAGE_DEFAULT;
  return {
    message,
    openEnabled: data?.openEnabled !== false,
    updatedAt: typeof data?.updatedAt === "number" ? data.updatedAt : undefined,
    updatedBy: typeof data?.updatedBy === "string" ? data.updatedBy : undefined,
  };
}

/** Cada campo es opcional: el mensaje y el interruptor del enlace común se guardan por separado. */
export async function saveSurveySettings(input: {
  message?: unknown;
  openEnabled?: unknown;
  by: string;
}): Promise<SurveySettings> {
  const patch: Record<string, unknown> = { updatedAt: Date.now(), updatedBy: input.by };
  if (input.message !== undefined) {
    const message = text(input.message, SURVEY_MESSAGE_MAX + 1);
    if (!message) fail("Escribe el mensaje.");
    if (message.length > SURVEY_MESSAGE_MAX) fail(`El mensaje va hasta ${SURVEY_MESSAGE_MAX} caracteres.`);
    patch.message = message;
  }
  if (input.openEnabled !== undefined) {
    if (typeof input.openEnabled !== "boolean") fail("Valor no válido.");
    patch.openEnabled = input.openEnabled;
  }
  await adminDb().doc(DOCS.surveys).set(patch, { merge: true });
  return getSurveySettings();
}

function expired(invite: SurveyInvite, now = Date.now()) {
  return !invite.surveyId && now - invite.createdAt > SURVEY_INVITE_TTL_MS;
}

/** El pedido que más probablemente reseña: el último que no se canceló ni quedó sin pagar. */
function pickOrder(all: MoraOrder[]) {
  // Un paquete aparte no es una compra: se reseña el pedido original.
  const orders = all.filter((order) => !order.meta?.splitFrom);
  return (
    orders.find((order) => order.status !== "cancelled" && order.status !== "awaiting_payment") ??
    orders.find((order) => order.status !== "cancelled") ??
    null
  );
}

/**
 * Enlace para un chat del CRM. Si ya hay uno sin responder para ese chat, se reutiliza:
 * tocar el botón dos veces no reparte dos cupones.
 */
export async function createSurveyInvite(input: { conversationId: string; createdBy: string }) {
  const conversationId = input.conversationId.trim();
  if (!conversationId) fail("Abre un chat primero.");
  const conversation = await getConversation(conversationId);
  if (!conversation) fail("Conversación no encontrada.", 404);

  const phone = conversation.phone ?? "";
  const [orders, settings] = await Promise.all([
    listOrdersForChat(conversationId, phone).catch(() => [] as MoraOrder[]),
    getSurveySettings().catch(() => ({ message: SURVEY_MESSAGE_DEFAULT })),
  ]);
  const order = pickOrder(orders);
  const name =
    [order?.customer.firstName, order?.customer.lastName].filter(Boolean).join(" ").trim() ||
    (conversation.name ?? "").trim();
  const email = order?.customer.email?.trim() ?? "";

  const now = Date.now();
  const open = await invites().where("conversationId", "==", conversationId).limit(20).get();
  const reusable = open.docs
    .map((doc) => asInvite(doc.id, doc.data()))
    .filter((item) => !item.surveyId && !expired(item, now))
    .sort((a, b) => b.createdAt - a.createdAt)[0];

  let code = reusable?.code ?? "";
  if (reusable) {
    // El pedido o el correo pudieron llegar después del primer envío.
    await invites()
      .doc(reusable.code)
      .set(
        {
          name: name || reusable.name,
          email: email || reusable.email,
          orderNumber: order?.orderNumber ?? reusable.orderNumber ?? null,
        },
        { merge: true },
      );
  } else {
    for (let attempt = 0; attempt < 4 && !code; attempt += 1) {
      const candidate = inviteCode();
      const ref = invites().doc(candidate);
      const created = await adminDb().runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (snap.exists) return false;
        tx.set(ref, {
          conversationId,
          phone: phone || null,
          name,
          email,
          orderNumber: order?.orderNumber ?? null,
          createdAt: now,
          createdBy: input.createdBy,
        });
        return true;
      });
      if (created) code = candidate;
    }
    if (!code) fail("No se pudo crear el enlace. Inténtalo de nuevo.", 500);
  }

  const url = siteUrl(surveyPath(code));
  const firstName = firstNameOf(name);
  return {
    code,
    url,
    orderNumber: order?.orderNumber,
    text: surveyMessage({ template: settings.message, firstName, url }),
  };
}

export async function getSurveyInvite(raw: string): Promise<SurveyInviteView | null> {
  const code = raw.trim().toLowerCase();
  if (!SURVEY_INVITE_RE.test(code)) return null;
  const snap = await invites().doc(code).get();
  if (!snap.exists) return null;
  const invite = asInvite(snap.id, snap.data());
  if (expired(invite)) return null;
  const view: SurveyInviteView = {
    code,
    firstName: firstNameOf(invite.name),
    orderNumber: invite.orderNumber,
    hasEmail: looksLikeEmail(invite.email),
  };
  if (invite.surveyId) {
    const survey = await surveys().doc(invite.surveyId).get();
    if (survey.exists) {
      const data = asSurvey(survey.id, survey.data());
      const discount = await getDiscountCode(data.coupon).catch(() => null);
      view.answered = {
        coupon: data.coupon,
        stars: data.stars,
        couponUsed: Boolean(discount && discount.uses > 0),
        firstName: firstNameOf(data.name),
      };
    }
  }
  return view;
}

function photoExtension(mime: string) {
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  return "jpg";
}

function sniffImage(bytes: Buffer) {
  if (bytes.length < 12) return "";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  return "";
}

export type SurveyAnswer = {
  stars: unknown;
  comment: unknown;
  photo?: Buffer | null;
};

type CheckedAnswer = { stars: number; comment: string; photo: Buffer | null; photoMime: string };

function checkAnswer(answer: SurveyAnswer): CheckedAnswer {
  const stars = Math.round(Number(answer.stars));
  if (!Number.isFinite(stars) || stars < 1 || stars > 5) fail("Elige de 1 a 5 estrellas.");
  const comment = text(answer.comment, SURVEY_COMMENT_MAX);
  if (comment.length < SURVEY_COMMENT_MIN) fail("Cuéntanos un poco más en el comentario.");
  let photoMime = "";
  const photo = answer.photo && answer.photo.byteLength > 0 ? answer.photo : null;
  if (photo) {
    if (photo.byteLength > SURVEY_PHOTO_MAX_BYTES) fail("La foto pesa demasiado. Prueba con otra.");
    photoMime = sniffImage(photo);
    if (!(SURVEY_PHOTO_MIME as readonly string[]).includes(photoMime)) fail("Esa foto no se pudo leer. Prueba un JPG o PNG.");
  }
  return { stars, comment, photo, photoMime };
}

/**
 * Foto, cupón y respuesta, igual para el enlace del CRM y el común. `link` suma escrituras al
 * mismo batch (marcar el enlace del CRM como respondido). Si algo falla, borra la foto.
 */
async function storeSurvey(input: {
  answer: CheckedAnswer;
  name: string;
  email: string;
  origin: Pick<Survey, "source" | "inviteCode" | "conversationId" | "phone" | "orderNumber">;
  link?: (batch: WriteBatch, id: string, now: number) => void;
}) {
  const { answer, name, email, origin } = input;
  const now = Date.now();
  const id = randomUUID().replace(/-/g, "");
  let photoPath = "";
  try {
    if (answer.photo && answer.photoMime) {
      photoPath = `${PHOTO_DIR}${id}.${photoExtension(answer.photoMime)}`;
      await adminBucket()
        .file(photoPath)
        .save(answer.photo, {
          resumable: false,
          contentType: answer.photoMime,
          metadata: { cacheControl: "private, max-age=0" },
        });
    }

    let coupon = "";
    for (let attempt = 0; attempt < 5 && !coupon; attempt += 1) {
      const candidate = couponCode();
      try {
        await createDiscountCode({
          code: candidate,
          kind: "percent",
          value: SURVEY_COUPON_PERCENT,
          maxUses: 1,
          note: `${origin.source === "open" ? "Encuesta (enlace común)" : "Encuesta"} · ${reviewerName(name)}${
            origin.orderNumber ? ` · ${origin.orderNumber}` : ""
          }`,
          createdBy: "encuesta",
        });
        coupon = candidate;
      } catch (error) {
        if ((error as { status?: number }).status !== 409) throw error;
      }
    }
    if (!coupon) fail("No se pudo crear tu cupón. Inténtalo de nuevo.", 500);

    const survey: Omit<Survey, "id"> = {
      ...origin,
      name,
      email,
      stars: answer.stars,
      comment: answer.comment,
      photo: photoPath ? { path: photoPath, mime: answer.photoMime } : undefined,
      coupon,
      emailSent: false,
      createdAt: now,
      publish: "off",
    };
    const batch = adminDb().batch();
    batch.set(surveys().doc(id), survey);
    input.link?.(batch, id, now);
    await batch.commit();

    const sent = email
      ? await sendSurveyCouponEmail({ email, firstName: firstNameOf(name), coupon }).catch(() => ({ ok: false as const }))
      : { ok: false as const };
    if (sent.ok) await surveys().doc(id).update({ emailSent: true }).catch(() => undefined);

    return { coupon, firstName: firstNameOf(name), emailSent: sent.ok, repeated: false };
  } catch (error) {
    if (photoPath) await adminBucket().file(photoPath).delete().catch(() => undefined);
    throw error;
  }
}

/**
 * Enlace del CRM. Nombre y correo salen del chat y del pedido: el cliente solo califica, comenta
 * y, si quiere, sube una foto. Un enlace, una respuesta: si ya se respondió, devuelve el mismo
 * cupón en vez de crear otro.
 */
export async function submitSurvey(raw: string, input: SurveyAnswer) {
  const code = raw.trim().toLowerCase();
  if (!SURVEY_INVITE_RE.test(code)) fail("Este enlace no es válido.", 404);
  const answer = checkAnswer(input);

  const ref = invites().doc(code);
  const now = Date.now();
  const claim = await adminDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) fail("Este enlace no es válido.", 404);
    const invite = asInvite(snap.id, snap.data());
    if (invite.surveyId) return { invite, done: true as const };
    if (expired(invite, now)) fail("Este enlace ya venció. Escríbenos y te mandamos uno nuevo.", 410);
    if (invite.claimedAt && now - invite.claimedAt < CLAIM_MS) {
      fail("Ya estamos guardando tu respuesta. Espera un momento.", 409);
    }
    tx.update(ref, { claimedAt: now });
    return { invite, done: false as const };
  });

  if (claim.done) {
    const view = await getSurveyInvite(code);
    if (!view?.answered) fail("No encontramos tu respuesta. Escríbenos y te ayudamos.", 404);
    return { coupon: view.answered.coupon, firstName: view.answered.firstName, emailSent: false, repeated: true };
  }

  const invite = claim.invite;
  try {
    return await storeSurvey({
      answer,
      name: invite.name.trim(),
      email: looksLikeEmail(invite.email) ? invite.email.trim().toLowerCase() : "",
      origin: {
        source: "crm",
        inviteCode: code,
        conversationId: invite.conversationId,
        phone: invite.phone,
        orderNumber: invite.orderNumber,
      },
      link: (batch, id, at) => batch.update(ref, { surveyId: id, answeredAt: at, claimedAt: null }),
    });
  } catch (error) {
    await ref.update({ claimedAt: null }).catch(() => undefined);
    throw error;
  }
}

function bogotaDay(now = Date.now()) {
  return new Date(now - 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * Cupo del enlace común. La IP se guarda solo como hash del día: sirve para el tope y no para
 * rastrear a nadie. Se descuenta antes de crear el cupón; un fallo después no lo devuelve.
 */
async function takeOpenSlot(ip: string) {
  const day = bogotaDay();
  const limits = adminDb().collection(COLLECTIONS.surveyOpenLimits);
  const total = limits.doc(`day-${day}`);
  const mine = ip ? limits.doc(`ip-${createHash("sha256").update(`${day}|${ip}`).digest("hex").slice(0, 32)}`) : null;
  await adminDb().runTransaction(async (tx) => {
    const [totalSnap, mineSnap] = await Promise.all([tx.get(total), mine ? tx.get(mine) : Promise.resolve(null)]);
    if (Number(totalSnap.data()?.count ?? 0) >= SURVEY_OPEN_PER_DAY) {
      fail("Hoy ya recibimos muchas respuestas. Vuelve mañana y con gusto te leemos.", 429);
    }
    if (mine && Number(mineSnap?.data()?.count ?? 0) >= SURVEY_OPEN_PER_IP_DAY) {
      fail("Ya recibimos varias respuestas desde esta conexión hoy. Inténtalo mañana.", 429);
    }
    tx.set(total, { day, count: FieldValue.increment(1) }, { merge: true });
    if (mine) tx.set(mine, { day, count: FieldValue.increment(1) }, { merge: true });
  });
}

/** Enlace común (`/opina`): el mismo para todos, por eso pide el nombre. */
export async function submitOpenSurvey(input: SurveyAnswer & { name: unknown; ip: string }) {
  const settings = await getSurveySettings();
  if (!settings.openEnabled) fail("Esta encuesta está en pausa por ahora.", 403);
  const name = text(input.name, SURVEY_NAME_MAX).replace(/\s+/g, " ");
  if (name.length < SURVEY_NAME_MIN || !/\p{L}/u.test(name)) fail("¿Cómo te llamas? Así firmamos tu reseña.");
  const answer = checkAnswer(input);
  await takeOpenSlot(input.ip);
  return storeSurvey({ answer, name, email: "", origin: { source: "open", inviteCode: "" } });
}

export async function listSurveys(): Promise<AdminSurvey[]> {
  const snap = await surveys().orderBy("createdAt", "desc").limit(500).get();
  const list = snap.docs.map((doc) => asSurvey(doc.id, doc.data()));
  const codes = list.map((item) => item.coupon).filter(Boolean);
  const discounts = codes.length
    ? await adminDb().getAll(...codes.map((code) => adminDb().collection(COLLECTIONS.discountCodes).doc(code)))
    : [];
  const usage = new Map(discounts.map((doc) => [doc.id, doc.data()]));
  return list.map(({ photo, ...survey }) => {
    const discount = usage.get(survey.coupon);
    return {
      ...survey,
      hasPhoto: Boolean(photo),
      couponUsed: Number(discount?.uses ?? 0) > 0,
      couponPending: Number(discount?.pending ?? 0) > 0,
    };
  });
}

export async function setSurveyPublish(id: string, publish: SurveyPublish, by: string) {
  const ref = surveys().doc(id);
  const snap = await ref.get();
  if (!snap.exists) fail("Esa respuesta no existe.", 404);
  const current = asSurvey(snap.id, snap.data());
  if (publish === "image" && !current.photo) fail("Esta respuesta no trae imagen.");
  const patch =
    publish === "off"
      ? { publish, publishedAt: null, publishedBy: null }
      : {
          publish,
          // Cambiar entre con y sin imagen no la mueve de lugar en la tienda.
          publishedAt: current.publish === "off" ? Date.now() : (current.publishedAt ?? Date.now()),
          publishedBy: by,
        };
  await ref.update(patch);
  return publish;
}

export async function listPublishedReviews(): Promise<PublicReview[]> {
  const snap = await surveys().where("publish", "in", ["text", "image"]).limit(200).get();
  return snap.docs
    .map((doc) => asSurvey(doc.id, doc.data()))
    .sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0))
    .map((survey) => ({
      id: survey.id,
      name: reviewerName(survey.name),
      stars: survey.stars,
      text: survey.comment,
      photo:
        survey.publish === "image" && survey.photo
          ? `/api/resenas/foto/${survey.id}?v=${survey.publishedAt ?? 0}`
          : undefined,
    }));
}

/** `published` = solo si salió en la tienda con imagen (la ruta pública). */
export async function readSurveyPhoto(id: string, options: { published: boolean }) {
  if (!/^[a-f0-9]{32}$/.test(id)) fail("Imagen no encontrada.", 404);
  const snap = await surveys().doc(id).get();
  if (!snap.exists) fail("Imagen no encontrada.", 404);
  const survey = asSurvey(snap.id, snap.data());
  if (!survey.photo) fail("Imagen no encontrada.", 404);
  if (options.published && survey.publish !== "image") fail("Imagen no encontrada.", 404);
  const [buffer] = await adminBucket().file(survey.photo.path).download();
  return { buffer, mime: survey.photo.mime };
}
