import { guessInflowSource, parseCopAmount, parseLooseDate, type StatementDraft } from "@/commerce/income";

function norm(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function findCol(header: string[], needles: string[], reject: string[] = []) {
  return header.findIndex((cell) => {
    const text = norm(cell);
    if (!text || reject.some((item) => text.includes(item))) return false;
    return needles.some((needle) => text.includes(needle));
  });
}

/**
 * Extracto de banco en Excel o CSV. Se queda con los abonos (créditos).
 * Si el archivo es el reporte de Addi, avisa para subirlo en el otro botón.
 */
export function parseStatement(sheets: string[][][]): StatementDraft[] {
  const rows = sheets[0] ?? [];
  if (rows.some((row) => row.some((cell) => norm(cell).includes("id reporte")))) {
    throw Object.assign(new Error("Eso es un reporte de Addi. Súbelo con Reporte Addi."), { status: 400 });
  }
  let headerAt = -1;
  let header: string[] = [];
  for (let i = 0; i < Math.min(rows.length, 40); i += 1) {
    const candidate = rows[i].map((cell) => norm(cell));
    const hasDate = candidate.some((cell) => cell.includes("fecha"));
    const hasAmount = candidate.some((cell) =>
      ["credito", "abono", "valor", "monto", "importe", "consignacion"].some((needle) => cell.includes(needle)),
    );
    if (hasDate && hasAmount) {
      headerAt = i;
      header = rows[i];
      break;
    }
  }
  if (headerAt < 0) {
    throw Object.assign(
      new Error("No vi columnas de fecha y valor. Exporta el extracto con encabezados, o anota el movimiento a mano."),
      { status: 400 },
    );
  }

  const dateCol = findCol(header, ["fecha"]);
  const creditCol = findCol(header, ["credito", "abono", "consignacion"]);
  const debitCol = findCol(header, ["debito", "cargo", "egreso"]);
  const amountCol = findCol(header, ["valor", "monto", "importe"], ["debito", "credito"]);
  const conceptCol = findCol(header, ["descripcion", "detalle", "concepto", "observacion"]);
  const refCol = findCol(header, ["referencia", "documento", "comprobante"]);
  const valueCol = creditCol >= 0 ? creditCol : amountCol;
  if (dateCol < 0 || valueCol < 0) {
    throw Object.assign(new Error("No vi la columna de fecha o la de abonos."), { status: 400 });
  }

  const out: StatementDraft[] = [];
  for (const row of rows.slice(headerAt + 1)) {
    if (out.length >= 2000) break;
    const date = parseLooseDate(row[dateCol] ?? "");
    if (!date) continue;
    const credit = parseCopAmount(row[valueCol] ?? "");
    const debit = debitCol >= 0 ? parseCopAmount(row[debitCol] ?? "") : 0;
    if (credit <= 0 || (creditCol < 0 && debit > 0)) continue;
    const concept = (conceptCol >= 0 ? row[conceptCol] : "")?.trim().slice(0, 180) || "Abono";
    const reference = (refCol >= 0 ? row[refCol] : "")?.trim().slice(0, 80) || "";
    out.push({
      date,
      concept,
      amountCop: credit,
      reference,
      source: guessInflowSource(concept),
    });
  }
  if (!out.length) {
    throw Object.assign(new Error("No encontré abonos en el extracto."), { status: 400 });
  }
  return out;
}
