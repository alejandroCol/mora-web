import { randomUUID } from "crypto";
import { FieldPath, FieldValue, type DocumentData } from "firebase-admin/firestore";
import { COLLECTIONS } from "@/commerce/paths";
import {
  asCop,
  isBankOutflowMethod,
  isIsoDate,
  monthRange,
  todayISO,
  type BankOutflowView,
  type ExpenseCategory,
  type FinanceBankOutflow,
  type FinanceExpense,
  type FinanceLedger,
} from "@/commerce/finance";
import { adminDb } from "@/lib/firebaseAdmin";
import {
  asExpense,
  createExpense,
  deleteExpense,
  listExpenseCategories,
  outflowsCol,
} from "@/server/finance";

/** Firestore acepta hasta 30 valores en un `in`. */
const IN_CHUNK = 30;
/** Rango máximo que se pide de una vez (≈ 2 años): mantiene las lecturas acotadas. */
const MAX_RANGE_DAYS = 731;

function expensesCol() {
  return adminDb().collection(COLLECTIONS.financeExpenses);
}

function bad(message: string, status = 400) {
  return Object.assign(new Error(message), { status });
}

function str(value: unknown, max = 200) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function chunks<T>(items: T[], size = IN_CHUNK) {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function asOutflow(id: string, data: DocumentData | undefined): FinanceBankOutflow | null {
  if (!data) return null;
  return {
    id,
    date: isIsoDate(data.date) ? data.date : todayISO(),
    amountCop: asCop(data.amountCop),
    method: isBankOutflowMethod(data.method) ? data.method : "other",
    concept: str(data.concept),
    beneficiary: str(data.beneficiary),
    account: str(data.account, 80),
    reference: str(data.reference, 80),
    notes: typeof data.notes === "string" ? data.notes : "",
    createdAt: Number(data.createdAt ?? Date.now()),
    updatedAt: Number(data.updatedAt ?? Date.now()),
    createdBy: typeof data.createdBy === "string" ? data.createdBy : undefined,
  };
}

function sortByDateDesc<T extends { date: string; updatedAt: number }>(rows: T[]) {
  return rows.sort((a, b) => (a.date === b.date ? b.updatedAt - a.updatedAt : a.date < b.date ? 1 : -1));
}

/** Gastos que apuntan a cualquiera de estas salidas. */
async function expensesForOutflows(outflowIds: string[]): Promise<FinanceExpense[]> {
  if (!outflowIds.length) return [];
  const snaps = await Promise.all(
    chunks(outflowIds).map((ids) => expensesCol().where("bankOutflowId", "in", ids).get()),
  );
  return snaps
    .flatMap((snap) => snap.docs)
    .map((doc) => asExpense(doc.id, doc.data()))
    .filter((row): row is FinanceExpense => Boolean(row));
}

function withLinks(outflows: FinanceBankOutflow[], linked: FinanceExpense[]): BankOutflowView[] {
  const byOutflow = new Map<string, FinanceExpense[]>();
  for (const expense of linked) {
    if (!expense.bankOutflowId) continue;
    const list = byOutflow.get(expense.bankOutflowId) ?? [];
    list.push(expense);
    byOutflow.set(expense.bankOutflowId, list);
  }
  return outflows.map((row) => {
    const rows = byOutflow.get(row.id) ?? [];
    return {
      ...row,
      expenseIds: rows.map((item) => item.id),
      linkedCop: rows.reduce((sum, item) => sum + item.amountCop, 0),
      investmentCop: rows
        .filter((item) => item.paidWithInvestment)
        .reduce((sum, item) => sum + item.amountCop, 0),
    };
  });
}

async function outflowsByIds(ids: string[]): Promise<FinanceBankOutflow[]> {
  if (!ids.length) return [];
  const snaps = await Promise.all(
    chunks(ids).map((part) => outflowsCol().where(FieldPath.documentId(), "in", part).get()),
  );
  return snaps
    .flatMap((snap) => snap.docs)
    .map((doc) => asOutflow(doc.id, doc.data()))
    .filter((row): row is FinanceBankOutflow => Boolean(row));
}

export function normalizeRange(fromRaw: unknown, toRaw: unknown) {
  const fallback = monthRange();
  let from = isIsoDate(fromRaw) ? fromRaw : fallback.from;
  let to = isIsoDate(toRaw) ? toRaw : fallback.to;
  if (from > to) [from, to] = [to, from];
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (days > MAX_RANGE_DAYS) throw bad("El rango es muy largo: máximo dos años.");
  return { from, to };
}

/**
 * Gastos y salidas de banco de un rango. Solo lee lo del rango (consultas por `date`), más
 * los gastos que apuntan a esas salidas y las salidas que pagan esos gastos aunque caigan afuera.
 */
export async function financeLedger(fromRaw?: unknown, toRaw?: unknown): Promise<FinanceLedger> {
  const range = normalizeRange(fromRaw, toRaw);
  const [expenseSnap, outflowSnap, categories] = await Promise.all([
    expensesCol().where("date", ">=", range.from).where("date", "<=", range.to).get(),
    outflowsCol().where("date", ">=", range.from).where("date", "<=", range.to).get(),
    listExpenseCategories(),
  ]);
  const expenses = sortByDateDesc(
    expenseSnap.docs
      .map((doc) => asExpense(doc.id, doc.data()))
      .filter((row): row is FinanceExpense => Boolean(row)),
  );
  const outflows = outflowSnap.docs
    .map((doc) => asOutflow(doc.id, doc.data()))
    .filter((row): row is FinanceBankOutflow => Boolean(row));

  const inRange = new Set(outflows.map((row) => row.id));
  const outsideIds = [
    ...new Set(
      expenses
        .map((row) => row.bankOutflowId)
        .filter((id): id is string => Boolean(id) && !inRange.has(id!)),
    ),
  ];
  const outside = await outflowsByIds(outsideIds);
  const linked = await expensesForOutflows([...inRange, ...outside.map((row) => row.id)]);

  return {
    range,
    expenses,
    outflows: sortByDateDesc(withLinks(outflows, linked)),
    referencedOutflows: withLinks(outside, linked),
    categories,
  };
}

/** Salidas recientes con saldo libre: las que se ofrecen al vincular un gasto. */
export async function openOutflows(days = 180, limit = 150): Promise<BankOutflowView[]> {
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const snap = await outflowsCol()
    .where("date", ">=", cutoff)
    .orderBy("date", "desc")
    .limit(limit)
    .get();
  const outflows = snap.docs
    .map((doc) => asOutflow(doc.id, doc.data()))
    .filter((row): row is FinanceBankOutflow => Boolean(row));
  const linked = await expensesForOutflows(outflows.map((row) => row.id));
  return withLinks(outflows, linked).filter((row) => row.linkedCop < row.amountCop);
}

export type BankOutflowInput = Partial<Omit<FinanceBankOutflow, "id" | "createdAt" | "updatedAt" | "createdBy">> & {
  /** Si viene, además de la salida se registra un gasto por el mismo valor. */
  asExpense?: { category?: ExpenseCategory; title?: string; paidWithInvestment?: boolean } | null;
};

function cleanInput(input: BankOutflowInput, current?: FinanceBankOutflow) {
  const amountCop = input.amountCop !== undefined ? asCop(input.amountCop) : current?.amountCop ?? 0;
  const concept = input.concept !== undefined ? str(input.concept) : current?.concept ?? "";
  if (amountCop <= 0) throw bad("Pon el valor que salió del banco.");
  if (!concept) throw bad("Escribe el concepto de la salida.");
  return {
    date: input.date !== undefined && isIsoDate(input.date) ? input.date : current?.date ?? todayISO(),
    amountCop,
    method:
      input.method !== undefined && isBankOutflowMethod(input.method)
        ? input.method
        : current?.method ?? "transfer",
    concept,
    beneficiary: input.beneficiary !== undefined ? str(input.beneficiary) : current?.beneficiary ?? "",
    account: input.account !== undefined ? str(input.account, 80) : current?.account ?? "",
    reference: input.reference !== undefined ? str(input.reference, 80) : current?.reference ?? "",
    notes: input.notes !== undefined ? String(input.notes ?? "").slice(0, 2000) : current?.notes ?? "",
  };
}

export async function createBankOutflow(input: BankOutflowInput, actorUid: string) {
  const now = Date.now();
  const record: FinanceBankOutflow = {
    id: randomUUID(),
    ...cleanInput(input),
    createdAt: now,
    updatedAt: now,
    createdBy: actorUid,
  };
  const ref = outflowsCol().doc(record.id);
  if (!input.asExpense) {
    await ref.set(record);
    return { outflow: record, expense: null };
  }
  // Salida + gasto espejo en una sola escritura: o quedan los dos o ninguno.
  let expense: FinanceExpense | null = null;
  await adminDb().runTransaction(async (tx) => {
    tx.set(ref, record);
    expense = await createExpense(
      {
        date: record.date,
        category: input.asExpense?.category,
        title: str(input.asExpense?.title) || record.concept,
        vendor: record.beneficiary,
        amountCop: record.amountCop,
        notes: record.notes,
        bankOutflowId: record.id,
        source: "bank-outflow",
        paidWithInvestment: input.asExpense?.paidWithInvestment === true,
      },
      actorUid,
      tx,
    );
  });
  return { outflow: record, expense };
}

export async function updateBankOutflow(id: string, input: BankOutflowInput) {
  const ref = outflowsCol().doc(id);
  return adminDb().runTransaction(async (tx) => {
    const current = asOutflow(id, (await tx.get(ref)).data());
    if (!current) throw bad("Salida no encontrada.", 404);
    const linkedSnap = await tx.get(expensesCol().where("bankOutflowId", "==", id));
    const linked = linkedSnap.docs
      .map((doc) => asExpense(doc.id, doc.data()))
      .filter((row): row is FinanceExpense => Boolean(row));
    const next: FinanceBankOutflow = { ...current, ...cleanInput(input, current), updatedAt: Date.now() };

    // Gasto espejo (nació con la salida y es el único): sigue a la salida en fecha y valor.
    const mirror =
      linked.length === 1 && linked[0].source === "bank-outflow" && linked[0].amountCop === current.amountCop
        ? linked[0]
        : null;
    const linkedCop = linked.reduce((sum, row) => sum + row.amountCop, 0);
    const linkedAfter = mirror ? next.amountCop : linkedCop;
    if (linkedAfter > next.amountCop) {
      throw bad("Los gastos vinculados suman más que la salida. Ajusta o desvincula un gasto primero.", 409);
    }
    tx.set(ref, next);
    if (mirror) {
      tx.set(
        expensesCol().doc(mirror.id),
        { date: next.date, amountCop: next.amountCop, updatedAt: next.updatedAt },
        { merge: true },
      );
    }
    return next;
  });
}

/** Borra la salida. Los gastos vinculados se desvinculan, o se borran si `withExpenses`. */
export async function deleteBankOutflow(id: string, withExpenses = false) {
  const linked = await expensesCol().where("bankOutflowId", "==", id).get();
  if (withExpenses) {
    // deleteExpense limpia también los soportes del gasto.
    await Promise.all(linked.docs.map((doc) => deleteExpense(doc.id)));
  } else if (!linked.empty) {
    const batch = adminDb().batch();
    for (const doc of linked.docs) {
      batch.update(doc.ref, { bankOutflowId: FieldValue.delete(), updatedAt: Date.now() });
    }
    await batch.commit();
  }
  await outflowsCol().doc(id).delete();
}
