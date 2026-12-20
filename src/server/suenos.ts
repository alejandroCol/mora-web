import { FieldValue } from "firebase-admin/firestore";
import { COLLECTIONS } from "@/commerce/paths";
import { adminDb } from "@/lib/firebaseAdmin";
import { REJECT_KEYS, REVIEW_NOTES, UNPUBLISH_KEYS, type ReviewNoteKey } from "@/commerce/suenosNotes";
import { BODY_MAX, BODY_MIN, TITLE_MAX, TITLE_MIN, cleanBody, cleanLine, len, wordCount } from "@/commerce/suenosText";

export type DreamStatus = "pending" | "published" | "rejected";

export { REVIEW_NOTES };
export type { ReviewNoteKey };

export type AdminDream = {
  id: string;
  title: string;
  /** Solo viene en el detalle por id; las listas no leen el cuerpo. */
  body: string;
  /** Primera línea del relato, que el backend guarda al enviar (opcional: puede faltar). */
  excerpt: string;
  alias: string;
  status: DreamStatus;
  source: "text" | "voice";
  polished: boolean;
  flagged: boolean;
  editedByStaff: boolean;
  likeCount: number;
  viewCount: number;
  reportCount: number;
  wordCount: number;
  createdAt: number;
  publishedAt: number | null;
  reviewNote: string | null;
  /** Cantidad de reportes por motivo. Nunca incluye quién reportó. */
  reportReasons: Record<string, number>;
};

export type DreamDay = {
  day: string;
  views: number;
  likes: number;
  submissions: number;
  published: number;
  voiceSubmissions: number;
  polishedSubmissions: number;
  /** Aperturas de la lista. Undefined si el backend aún no cuenta. */
  listOpens?: number;
};

export type DreamStats = {
  days: number;
  submissions: number;
  published: number;
  views: number;
  likes: number;
  polishedPct: number;
  voicePct: number;
  viewsPerDream: number;
  pending: number;
  /** Embudo del periodo: enviados -> publicados / rechazados (por acción de moderación). */
  rejected: number;
  approvalPct: number | null;
  /** Minutos promedio entre envío y decisión. */
  avgReviewMinutes: number | null;
  reportsTotal: number;
  reportsByReason: Record<string, number>;
  /** null si el backend aún no cuenta aperturas. */
  listOpens: number | null;
  series: DreamDay[];
  topViewed: AdminDream[];
  topLiked: AdminDream[];
};

/** Tope razonable por estado. Si hay más, la UI avisa con el total real. */
const LIST_LIMIT = 1000;

/**
 * Las listas y la analítica nunca leen `body` (hasta 6000 caracteres por doc): solo estos campos.
 * Costo aprox.: una lectura por doc (hasta 1000 por estado) más 1 lectura por cada 1000 del count();
 * los reportes añaden una lectura por reporte solo en sueños con reportCount > 0. La analítica suma
 * las listas de publicados y pendientes más los moderados del rango (máx. 1000, solo 3 campos):
 * del orden de 1-3 mil lecturas por apertura en el peor caso, con la cola actual de decenas de docs.
 */
const LIST_FIELDS = [
  "title",
  "excerpt",
  "authorAlias",
  "status",
  "source",
  "polished",
  "flagged",
  "editedByStaff",
  "likeCount",
  "viewCount",
  "reportCount",
  "wordCount",
  "createdAt",
  "publishedAt",
  "reviewNote",
];

function num(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function toDream(id: string, data: FirebaseFirestore.DocumentData, withBody: boolean): AdminDream {
  const status: DreamStatus =
    data.status === "published" || data.status === "rejected" ? data.status : "pending";
  return {
    id,
    title: String(data.title ?? ""),
    body: withBody ? String(data.body ?? "") : "",
    excerpt: typeof data.excerpt === "string" ? data.excerpt : "",
    alias: String(data.authorAlias ?? "Anónimo"),
    status,
    source: data.source === "voice" ? "voice" : "text",
    polished: data.polished === true,
    flagged: data.flagged === true,
    editedByStaff: data.editedByStaff === true,
    likeCount: num(data.likeCount),
    viewCount: num(data.viewCount),
    reportCount: num(data.reportCount),
    wordCount: num(data.wordCount),
    createdAt: num(data.createdAt),
    publishedAt: data.publishedAt ? num(data.publishedAt) : null,
    reviewNote: typeof data.reviewNote === "string" ? data.reviewNote : null,
    reportReasons: {},
  };
}

async function withReasons(dreams: AdminDream[]) {
  await Promise.all(
    dreams
      .filter((dream) => dream.reportCount > 0)
      .map(async (dream) => {
        const snap = await adminDb()
          .collection(COLLECTIONS.dreams)
          .doc(dream.id)
          .collection("reports")
          .select("reason")
          .limit(200)
          .get();
        for (const doc of snap.docs) {
          const reason = String(doc.data().reason ?? "other");
          dream.reportReasons[reason] = (dream.reportReasons[reason] ?? 0) + 1;
        }
      }),
  );
  return dreams;
}

export async function getDream(id: string): Promise<AdminDream> {
  const snap = await adminDb().collection(COLLECTIONS.dreams).doc(id).get();
  if (!snap.exists) throw Object.assign(new Error("Ese sueño ya no existe."), { status: 404 });
  const [dream] = await withReasons([toDream(snap.id, snap.data() ?? {}, true)]);
  return dream;
}

/**
 * Sin orderBy en Firestore: status + createdAt pediría un índice compuesto nuevo.
 * Se traen hasta LIST_LIMIT y se ordenan aquí; `total` es el conteo real del estado.
 */
export async function listDreams(
  status: DreamStatus,
): Promise<{ dreams: AdminDream[]; total: number }> {
  const query = adminDb().collection(COLLECTIONS.dreams).where("status", "==", status);
  const [snap, count] = await Promise.all([
    query.select(...LIST_FIELDS).limit(LIST_LIMIT).get(),
    query.count().get(),
  ]);
  const rows = snap.docs.map((doc) => toDream(doc.id, doc.data(), false));
  const total = Math.max(count.data().count, rows.length);
  if (status === "pending") {
    // Reportados y marcados primero; luego los más antiguos (llevan más esperando).
    rows.sort(
      (a, b) =>
        b.reportCount - a.reportCount ||
        Number(b.flagged) - Number(a.flagged) ||
        a.createdAt - b.createdAt,
    );
  } else {
    rows.sort(
      (a, b) =>
        b.reportCount - a.reportCount ||
        (b.publishedAt ?? b.createdAt) - (a.publishedAt ?? a.createdAt),
    );
  }
  await withReasons(rows);
  return { dreams: rows, total };
}

export function utcDay(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}

export type DreamAction = {
  id: string;
  action: "publish" | "reject" | "unpublish";
  note?: unknown;
  title?: unknown;
  body?: unknown;
  staffUid: string;
};

function noteKey(value: unknown, allowed: ReviewNoteKey[]): ReviewNoteKey {
  const key = allowed.find((candidate) => candidate === value);
  if (!key) fail("Elige un motivo de la lista.");
  return key;
}

function fail(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}

/** Solo toca status, publishedAt, reviewNote, editedByStaff (+ title/body si se edita). Nunca likeCount/viewCount. */
export async function moderateDream(input: DreamAction): Promise<AdminDream> {
  const ref = adminDb().collection(COLLECTIONS.dreams).doc(input.id);
  const now = Date.now();
  const statsRef = adminDb().collection(COLLECTIONS.dreamStatsDaily).doc(utcDay(now));

  const result = await adminDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) fail("Ese sueño ya no existe.", 404);
    const data = snap.data() ?? {};
    const current = data.status as DreamStatus;
    const update: Record<string, unknown> = {};

    if (input.action === "publish") {
      if (current !== "pending") fail("Este sueño ya no está en revisión.", 409);
      const edits: Record<string, unknown> = {};
      if (typeof input.title === "string") {
        const title = cleanLine(input.title);
        if (len(title) < TITLE_MIN || len(title) > TITLE_MAX) fail(`El título debe tener entre ${TITLE_MIN} y ${TITLE_MAX} letras.`);
        if (title !== data.title) edits.title = title;
      }
      if (typeof input.body === "string") {
        const body = cleanBody(input.body);
        if (len(body) < BODY_MIN || len(body) > BODY_MAX) fail(`El relato debe tener entre ${BODY_MIN} y ${BODY_MAX} letras.`);
        if (body !== data.body) {
          edits.body = body;
          edits.wordCount = wordCount(body);
        }
      }
      Object.assign(update, edits, {
        status: "published",
        publishedAt: now,
        reviewNote: null,
        ...(Object.keys(edits).length > 0 ? { editedByStaff: true } : {}),
      });
      tx.set(statsRef, { day: utcDay(now), published: FieldValue.increment(1) }, { merge: true });
    } else if (input.action === "reject") {
      if (current !== "pending") fail("Este sueño ya no está en revisión.", 409);
      update.status = "rejected";
      update.reviewNote = REVIEW_NOTES[noteKey(input.note, REJECT_KEYS)];
      update.publishedAt = null;
    } else {
      if (current !== "published") fail("Este sueño no está publicado.", 409);
      update.status = "rejected";
      update.reviewNote = REVIEW_NOTES[noteKey(input.note, UNPUBLISH_KEYS)];
      update.publishedAt = null;
    }
    update.lastAction = input.action;
    update.moderatedBy = input.staffUid;
    update.moderatedAt = now;
    tx.update(ref, update);
    return toDream(snap.id, { ...data, ...update }, true);
  });
  return result;
}

export async function loadDreamStats(daysRaw: number): Promise<DreamStats> {
  const days = Math.min(90, Math.max(1, Math.round(daysRaw) || 7));
  const from = utcDay(Date.now() - (days - 1) * 86_400_000);
  const to = utcDay(Date.now());
  const db = adminDb();
  const fromMs = Date.now() - (days - 1) * 86_400_000;
  const [daily, { dreams: published }, pendingList, moderated] = await Promise.all([
    db
      .collection(COLLECTIONS.dreamStatsDaily)
      .where("day", ">=", from)
      .where("day", "<=", to)
      .get(),
    listDreams("published"),
    listDreams("pending"),
    db
      .collection(COLLECTIONS.dreams)
      .where("moderatedAt", ">=", fromMs)
      .where("moderatedAt", "<=", Date.now())
      .select("lastAction", "createdAt", "moderatedAt")
      .limit(1000)
      .get(),
  ]);
  const pending = { data: () => ({ count: pendingList.total }) };

  let rejected = 0;
  let approved = 0;
  let reviewMs = 0;
  let reviewed = 0;
  for (const doc of moderated.docs) {
    const d = doc.data();
    if (d.lastAction === "unpublish") continue;
    if (d.lastAction === "publish") approved += 1;
    else if (d.lastAction === "reject") rejected += 1;
    else continue;
    if (num(d.createdAt) > 0 && num(d.moderatedAt) >= num(d.createdAt)) {
      reviewMs += num(d.moderatedAt) - num(d.createdAt);
      reviewed += 1;
    }
  }
  const reportsByReason: Record<string, number> = {};
  let reportsTotal = 0;
  for (const dream of [...published, ...pendingList.dreams]) {
    reportsTotal += dream.reportCount;
    for (const [reason, n] of Object.entries(dream.reportReasons)) {
      reportsByReason[reason] = (reportsByReason[reason] ?? 0) + n;
    }
  }
  let hasOpens = false;

  const byDay = new Map<string, DreamDay>();
  for (const doc of daily.docs) {
    const d = doc.data();
    byDay.set(doc.id, {
      day: doc.id,
      views: num(d.views),
      likes: num(d.likes),
      submissions: num(d.submissions),
      published: num(d.published),
      voiceSubmissions: num(d.voiceSubmissions),
      polishedSubmissions: num(d.polishedSubmissions),
      ...(d.listOpens !== undefined ? { listOpens: num(d.listOpens) } : {}),
    });
    if (d.listOpens !== undefined) hasOpens = true;
  }
  const series: DreamDay[] = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const day = utcDay(Date.now() - i * 86_400_000);
    series.push(
      byDay.get(day) ?? {
        day,
        views: 0,
        likes: 0,
        submissions: 0,
        published: 0,
        voiceSubmissions: 0,
        polishedSubmissions: 0,
      },
    );
  }
  const sum = (pick: (d: DreamDay) => number) => series.reduce((total, d) => total + pick(d), 0);
  const submissions = sum((d) => d.submissions);
  const views = sum((d) => d.views);
  const publishedInRange = sum((d) => d.published);
  const pct = (part: number) => (submissions > 0 ? Math.round((part / submissions) * 100) : 0);

  return {
    days,
    submissions,
    published: publishedInRange,
    views,
    likes: sum((d) => d.likes),
    polishedPct: pct(sum((d) => d.polishedSubmissions)),
    voicePct: pct(sum((d) => d.voiceSubmissions)),
    viewsPerDream: published.length > 0 ? Math.round((views / published.length) * 10) / 10 : 0,
    pending: pending.data().count,
    rejected,
    approvalPct: approved + rejected > 0 ? Math.round((approved / (approved + rejected)) * 100) : null,
    avgReviewMinutes: reviewed > 0 ? Math.round(reviewMs / reviewed / 60000) : null,
    reportsTotal,
    reportsByReason,
    listOpens: hasOpens ? sum((d) => d.listOpens ?? 0) : null,
    series,
    topViewed: [...published].sort((a, b) => b.viewCount - a.viewCount).slice(0, 10),
    topLiked: [...published].sort((a, b) => b.likeCount - a.likeCount).slice(0, 10),
  };
}
