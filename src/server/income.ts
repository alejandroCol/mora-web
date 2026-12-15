import { FieldPath, type CollectionReference, type DocumentData } from "firebase-admin/firestore";
import { COLLECTIONS } from "@/commerce/paths";
import {
  isBankInflowSource,
  parseCopAmount,
  type AddiLine,
  type AddiPayout,
  type BankInflow,
  type BankInflowSource,
  type IncomeBoard,
  type StatementDraft,
} from "@/commerce/income";
import { asCop, isIsoDate, todayISO } from "@/commerce/finance";
import { adminDb } from "@/lib/firebaseAdmin";
import { parseAddiWorkbook } from "./addiReport";
import { normalizeRange } from "./bankOutflows";
import { outflowsCol } from "./finance";
import { parseStatement } from "./statementImport";
import { readSpreadsheet } from "./xlsxLite";

const MAX_FILE = 8_000_000;

function bad(message: string, status = 400) {
  return Object.assign(new Error(message), { status });
}

function str(value: unknown, max = 180) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function chunks<T>(items: T[], size: number) {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function inflowsCol() {
  return adminDb().collection(COLLECTIONS.financeBankInflows);
}
function payoutsCol() {
  return adminDb().collection(COLLECTIONS.financeAddiPayouts);
}
function linesCol() {
  return adminDb().collection(COLLECTIONS.financeAddiLines);
}

function asInflow(id: string, data: DocumentData | undefined, range: { from: string; to: string }): BankInflow | null {
  if (!data) return null;
  const date = isIsoDate(data.date) ? data.date : "";
  if (!date) return null;
  const addiPayoutIds = Array.isArray(data.addiPayoutIds)
    ? data.addiPayoutIds.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];
  return {
    id,
    date,
    amountCop: asCop(data.amountCop),
    source: isBankInflowSource(data.source) ? data.source : "other",
    concept: str(data.concept),
    counterparty: str(data.counterparty, 80),
    reference: str(data.reference, 80),
    notes: str(data.notes, 500),
    addiPayoutIds,
    matched: data.matched === true || addiPayoutIds.length > 0,
    inRange: date >= range.from && date <= range.to,
    createdAt: Number(data.createdAt ?? Date.now()),
    updatedAt: Number(data.updatedAt ?? Date.now()),
  };
}

function asPayout(id: string, data: DocumentData | undefined, range: { from: string; to: string }): AddiPayout | null {
  if (!data) return null;
  const payDate = isIsoDate(data.payDate) ? data.payDate : "";
  if (!payDate) return null;
  const inflowId = str(data.inflowId, 80);
  return {
    id,
    payDate,
    grossCop: asCop(data.grossCop),
    feeCop: asCop(data.feeCop),
    taxCop: asCop(data.taxCop),
    netCop: asCop(data.netCop),
    lineCount: Math.max(0, Math.round(Number(data.lineCount) || 0)),
    saleFrom: isIsoDate(data.saleFrom) ? data.saleFrom : "",
    saleTo: isIsoDate(data.saleTo) ? data.saleTo : "",
    fileName: str(data.fileName, 120),
    inflowId,
    matched: data.matched === true || Boolean(inflowId),
    inRange: payDate >= range.from && payDate <= range.to,
    createdAt: Number(data.createdAt ?? Date.now()),
    updatedAt: Number(data.updatedAt ?? Date.now()),
  };
}

function asLine(id: string, data: DocumentData | undefined): AddiLine | null {
  if (!data) return null;
  return {
    id,
    payoutId: str(data.payoutId, 80),
    status: str(data.status, 40),
    creditId: str(data.creditId, 40),
    document: str(data.document, 40),
    orderRef: str(data.orderRef, 80),
    saleDate: isIsoDate(data.saleDate) ? data.saleDate : "",
    payDate: isIsoDate(data.payDate) ? data.payDate : "",
    grossCop: asCop(data.grossCop),
    feeCop: asCop(data.feeCop),
    taxCop: asCop(data.taxCop),
    netCop: asCop(data.netCop),
    installments: Math.max(0, Math.round(Number(data.installments) || 0)),
  };
}

async function sumCop(col: CollectionReference, field: string) {
  const snap = await col.select(field).get();
  return snap.docs.reduce((total, doc) => total + asCop(doc.get(field)), 0);
}

function byDateDesc<T extends { date?: string; payDate?: string; updatedAt: number }>(rows: T[], key: "date" | "payDate") {
  return rows.sort((a, b) => {
    const left = a[key] ?? "";
    const right = b[key] ?? "";
    if (left === right) return b.updatedAt - a.updatedAt;
    return left < right ? 1 : -1;
  });
}

function dedupe<T extends { id: string }>(rows: T[]) {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
}

export async function incomeBoard(fromRaw?: unknown, toRaw?: unknown): Promise<IncomeBoard> {
  const range = normalizeRange(fromRaw, toRaw);
  const [inRangeIn, openIn, inRangePay, openPay, inCop, outCop, periodOutSnap] = await Promise.all([
    inflowsCol().where("date", ">=", range.from).where("date", "<=", range.to).get(),
    inflowsCol().where("matched", "==", false).get(),
    payoutsCol().where("payDate", ">=", range.from).where("payDate", "<=", range.to).get(),
    payoutsCol().where("matched", "==", false).get(),
    sumCop(inflowsCol(), "amountCop"),
    sumCop(outflowsCol(), "amountCop"),
    outflowsCol().where("date", ">=", range.from).where("date", "<=", range.to).select("amountCop").get(),
  ]);
  const inflows = byDateDesc(
    dedupe(
      [...inRangeIn.docs, ...openIn.docs]
        .map((doc) => asInflow(doc.id, doc.data(), range))
        .filter((row): row is BankInflow => Boolean(row)),
    ),
    "date",
  );
  const payouts = byDateDesc(
    dedupe(
      [...inRangePay.docs, ...openPay.docs]
        .map((doc) => asPayout(doc.id, doc.data(), range))
        .filter((row): row is AddiPayout => Boolean(row)),
    ),
    "payDate",
  );
  const periodOutCop = periodOutSnap.docs.reduce((total, doc) => total + asCop(doc.get("amountCop")), 0);
  return {
    range,
    today: todayISO(),
    inflows,
    payouts,
    balance: { inCop, outCop, netCop: inCop - outCop },
    periodOutCop,
  };
}

export type InflowInput = {
  date?: unknown;
  amountCop?: unknown;
  source?: unknown;
  concept?: unknown;
  counterparty?: unknown;
  reference?: unknown;
  notes?: unknown;
};

function inflowFields(input: InflowInput) {
  const date = isIsoDate(input.date) ? input.date : "";
  const amountCop = asCop(typeof input.amountCop === "number" ? input.amountCop : parseCopAmount(String(input.amountCop ?? "")));
  if (!date) throw bad("Falta la fecha.");
  if (amountCop <= 0) throw bad("El valor tiene que ser mayor que cero.");
  if (amountCop > 5_000_000_000) throw bad("Ese valor no parece un abono.");
  return {
    date,
    amountCop,
    source: (isBankInflowSource(input.source) ? input.source : "other") as BankInflowSource,
    concept: str(input.concept) || "Abono",
    counterparty: str(input.counterparty, 80),
    reference: str(input.reference, 80),
    notes: str(input.notes, 500),
  };
}

export async function createInflow(input: InflowInput, uid: string) {
  const fields = inflowFields(input);
  const now = Date.now();
  const ref = inflowsCol().doc();
  const doc = {
    ...fields,
    addiPayoutIds: [] as string[],
    matched: false,
    createdAt: now,
    updatedAt: now,
    createdBy: uid,
  };
  await ref.set(doc);
  return asInflow(ref.id, doc, { from: fields.date, to: fields.date });
}

export async function updateInflow(id: string, input: InflowInput) {
  const ref = inflowsCol().doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw bad("No está el movimiento.", 404);
  const fields = inflowFields({ ...snap.data(), ...input });
  await ref.set({ ...fields, updatedAt: Date.now() }, { merge: true });
  const fresh = await ref.get();
  return asInflow(id, fresh.data(), { from: fields.date, to: fields.date });
}

export async function deleteInflow(id: string) {
  await adminDb().runTransaction(async (tx) => {
    const ref = inflowsCol().doc(id);
    const snap = await tx.get(ref);
    if (!snap.exists) throw bad("No está el movimiento.", 404);
    const ids = Array.isArray(snap.get("addiPayoutIds"))
      ? (snap.get("addiPayoutIds") as unknown[]).filter((item): item is string => typeof item === "string")
      : [];
    const prefs = ids.map((payoutId) => payoutsCol().doc(payoutId));
    const psnaps = await Promise.all(prefs.map((pref) => tx.get(pref)));
    const now = Date.now();
    psnaps.forEach((psnap, index) => {
      if (psnap.exists && psnap.get("inflowId") === id) {
        tx.update(prefs[index], { inflowId: "", matched: false, updatedAt: now });
      }
    });
    tx.delete(ref);
  });
}

export async function importInflows(rows: StatementDraft[], uid: string) {
  const clean = rows
    .map((row) => ({
      date: isIsoDate(row.date) ? row.date : "",
      concept: str(row.concept) || "Abono",
      amountCop: asCop(row.amountCop),
      reference: str(row.reference, 80),
      source: (isBankInflowSource(row.source) ? row.source : "other") as BankInflowSource,
    }))
    .filter((row) => row.date && row.amountCop > 0)
    .slice(0, 2000);
  if (!clean.length) throw bad("No hay abonos para registrar.");
  const dates = clean.map((row) => row.date).sort();
  const existing = await inflowsCol().where("date", ">=", dates[0]).where("date", "<=", dates.at(-1)).get();
  const seen = new Set(
    existing.docs.map((doc) => fingerprint(String(doc.get("date")), asCop(doc.get("amountCop")), String(doc.get("concept") ?? ""))),
  );
  const now = Date.now();
  let imported = 0;
  let skipped = 0;
  for (const part of chunks(clean, 400)) {
    const batch = adminDb().batch();
    let writes = 0;
    for (const row of part) {
      const key = fingerprint(row.date, row.amountCop, row.concept);
      if (seen.has(key)) {
        skipped += 1;
        continue;
      }
      seen.add(key);
      batch.set(inflowsCol().doc(), {
        ...row,
        counterparty: "",
        notes: "",
        addiPayoutIds: [],
        matched: false,
        createdAt: now,
        updatedAt: now,
        createdBy: uid,
      });
      writes += 1;
      imported += 1;
    }
    if (writes) await batch.commit();
  }
  return { imported, skipped };
}

function fingerprint(date: string, amount: number, concept: string) {
  return `${date}|${amount}|${concept.toLowerCase().slice(0, 80)}`;
}

export async function linkMatch(inflowId: string, payoutIds: string[]) {
  const ids = [...new Set(payoutIds.map((id) => id.trim()).filter(Boolean))].slice(0, 30);
  if (!ids.length) throw bad("Elige un desembolso de Addi.");
  await adminDb().runTransaction(async (tx) => {
    const inflowRef = inflowsCol().doc(inflowId);
    const inflowSnap = await tx.get(inflowRef);
    if (!inflowSnap.exists) throw bad("No está el movimiento.", 404);
    const payoutRefs = ids.map((id) => payoutsCol().doc(id));
    const payoutSnaps = await Promise.all(payoutRefs.map((ref) => tx.get(ref)));
    payoutSnaps.forEach((snap) => {
      if (!snap.exists) throw bad("No está un desembolso de Addi.", 404);
      const current = str(snap.get("inflowId"), 80);
      if (current && current !== inflowId) throw bad("Ese desembolso ya está unido a otro movimiento.");
    });
    const previous = Array.isArray(inflowSnap.get("addiPayoutIds"))
      ? (inflowSnap.get("addiPayoutIds") as unknown[]).filter(
          (item): item is string => typeof item === "string" && !ids.includes(item),
        )
      : [];
    const prevRefs = previous.map((id) => payoutsCol().doc(id));
    const prevSnaps = await Promise.all(prevRefs.map((ref) => tx.get(ref)));
    const now = Date.now();
    prevSnaps.forEach((snap, index) => {
      if (snap.exists) tx.update(prevRefs[index], { inflowId: "", matched: false, updatedAt: now });
    });
    tx.update(inflowRef, { addiPayoutIds: ids, matched: true, source: "addi", updatedAt: now });
    payoutRefs.forEach((ref) => tx.update(ref, { inflowId, matched: true, updatedAt: now }));
  });
}

export async function linkMany(pairs: { inflowId: string; payoutIds: string[] }[]) {
  const list = pairs.slice(0, 40);
  for (const pair of list) await linkMatch(pair.inflowId, pair.payoutIds);
  return { linked: list.length };
}

export async function unlinkInflow(inflowId: string) {
  await adminDb().runTransaction(async (tx) => {
    const ref = inflowsCol().doc(inflowId);
    const snap = await tx.get(ref);
    if (!snap.exists) throw bad("No está el movimiento.", 404);
    const ids = Array.isArray(snap.get("addiPayoutIds"))
      ? (snap.get("addiPayoutIds") as unknown[]).filter((item): item is string => typeof item === "string")
      : [];
    const prefs = ids.map((id) => payoutsCol().doc(id));
    const psnaps = await Promise.all(prefs.map((pref) => tx.get(pref)));
    const now = Date.now();
    psnaps.forEach((psnap, index) => {
      if (psnap.exists && psnap.get("inflowId") === inflowId) {
        tx.update(prefs[index], { inflowId: "", matched: false, updatedAt: now });
      }
    });
    tx.update(ref, { addiPayoutIds: [], matched: false, updatedAt: now });
  });
}

async function haveIds(col: CollectionReference, ids: string[]) {
  const found = new Set<string>();
  const unique = [...new Set(ids.filter(Boolean))];
  for (const part of chunks(unique, 30)) {
    if (!part.length) continue;
    const snap = await col.where(FieldPath.documentId(), "in", part).select("payDate").get();
    snap.docs.forEach((doc) => found.add(doc.id));
  }
  return found;
}

export async function readUpload(file: unknown) {
  if (!(file instanceof File)) throw bad("Falta el archivo.");
  if (file.size <= 0 || file.size > MAX_FILE) throw bad("El archivo pesa demasiado (máx. 8 MB).");
  const name = file.name || "archivo";
  const lower = name.toLowerCase();
  if (lower.endsWith(".xls") && !lower.endsWith(".xlsx")) throw bad("Usa el Excel .xlsx o un CSV.");
  const buffer = Buffer.from(await file.arrayBuffer());
  return { name, buffer };
}

export function sheetsFrom(buffer: Buffer, name: string) {
  try {
    return readSpreadsheet(buffer, name);
  } catch (error) {
    if (error && typeof error === "object" && "status" in error) throw error;
    throw bad("No pude abrir el archivo. Usa .xlsx o CSV.");
  }
}

export async function previewAddi(buffer: Buffer, name: string) {
  const parsed = parseAddiWorkbook(sheetsFrom(buffer, name));
  const have = await haveIds(
    payoutsCol(),
    parsed.payouts.map((row) => row.id),
  );
  const fresh = parsed.payouts.filter((row) => !have.has(row.id));
  return {
    fileName: name,
    payouts: parsed.payouts.map((row) => ({
      id: row.id,
      payDate: row.payDate,
      grossCop: row.grossCop,
      netCop: row.netCop,
      lineCount: row.lineCount,
      already: have.has(row.id),
    })),
    lines: parsed.lines.length,
    imported: fresh.length,
    already: parsed.payouts.length - fresh.length,
    netCop: fresh.reduce((total, row) => total + row.netCop, 0),
  };
}

export async function commitAddi(buffer: Buffer, name: string, uid: string) {
  const parsed = parseAddiWorkbook(sheetsFrom(buffer, name));
  const [havePay, haveLines] = await Promise.all([
    haveIds(
      payoutsCol(),
      parsed.payouts.map((row) => row.id),
    ),
    haveIds(
      linesCol(),
      parsed.lines.map((row) => row.id),
    ),
  ]);
  const now = Date.now();
  const payouts = parsed.payouts.filter((row) => !havePay.has(row.id));
  const lines = parsed.lines.filter((row) => row.payoutId && !haveLines.has(row.id));
  let batch = adminDb().batch();
  let count = 0;
  const flush = async () => {
    if (!count) return;
    await batch.commit();
    batch = adminDb().batch();
    count = 0;
  };
  for (const row of payouts) {
    batch.set(payoutsCol().doc(row.id), {
      payDate: row.payDate,
      grossCop: row.grossCop,
      feeCop: row.feeCop,
      taxCop: row.taxCop,
      netCop: row.netCop,
      lineCount: row.lineCount,
      saleFrom: row.saleFrom,
      saleTo: row.saleTo,
      fileName: name.slice(0, 120),
      inflowId: "",
      matched: false,
      createdAt: now,
      updatedAt: now,
      createdBy: uid,
    });
    count += 1;
    if (count >= 400) await flush();
  }
  for (const row of lines) {
    batch.set(linesCol().doc(row.id), {
      payoutId: row.payoutId,
      status: row.status,
      creditId: row.creditId,
      document: row.document,
      orderRef: row.orderRef,
      saleDate: row.saleDate,
      payDate: row.payDate,
      grossCop: row.grossCop,
      feeCop: row.feeCop,
      taxCop: row.taxCop,
      netCop: row.netCop,
      installments: row.installments,
      createdAt: now,
    });
    count += 1;
    if (count >= 400) await flush();
  }
  await flush();
  return { imported: payouts.length, skipped: parsed.payouts.length - payouts.length, lines: lines.length };
}

export async function addiLines(payoutId: string) {
  const snap = await linesCol().where("payoutId", "==", payoutId).get();
  return snap.docs
    .map((doc) => asLine(doc.id, doc.data()))
    .filter((row): row is AddiLine => Boolean(row))
    .sort((a, b) => a.saleDate.localeCompare(b.saleDate));
}

export async function deletePayout(id: string) {
  const ref = payoutsCol().doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw bad("No está el desembolso.", 404);
  const inflowId = str(snap.get("inflowId"), 80);
  if (inflowId) {
    const inflowRef = inflowsCol().doc(inflowId);
    const inflow = await inflowRef.get();
    if (inflow.exists) {
      const ids = Array.isArray(inflow.get("addiPayoutIds"))
        ? (inflow.get("addiPayoutIds") as unknown[]).filter((item): item is string => typeof item === "string" && item !== id)
        : [];
      await inflowRef.set({ addiPayoutIds: ids, matched: ids.length > 0, updatedAt: Date.now() }, { merge: true });
    }
  }
  const lines = await linesCol().where("payoutId", "==", id).get();
  for (const part of chunks(lines.docs, 400)) {
    const batch = adminDb().batch();
    part.forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
  }
  await ref.delete();
}

export function previewStatement(buffer: Buffer, name: string) {
  return parseStatement(sheetsFrom(buffer, name));
}
