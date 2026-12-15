import { parseCopAmount, parseLooseDate } from "@/commerce/income";

export type ParsedPayout = {
  id: string;
  payDate: string;
  grossCop: number;
  feeCop: number;
  taxCop: number;
  netCop: number;
  lineCount: number;
  saleFrom: string;
  saleTo: string;
};

export type ParsedLine = {
  id: string;
  payoutId: string;
  status: string;
  creditId: string;
  document: string;
  orderRef: string;
  saleDate: string;
  payDate: string;
  grossCop: number;
  feeCop: number;
  taxCop: number;
  netCop: number;
  installments: number;
};

export type ParsedAddi = { payouts: ParsedPayout[]; lines: ParsedLine[] };

function norm(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function findHeader(rows: string[][], needle: string) {
  const wanted = norm(needle);
  return rows.findIndex((row) => row.some((cell) => norm(cell).includes(wanted)));
}

function col(header: string[], includes: string, extra?: (text: string) => boolean) {
  const needle = norm(includes);
  return header.findIndex((cell) => {
    const text = norm(cell);
    if (!text.includes(needle)) return false;
    return extra ? extra(text) : true;
  });
}

function cell(row: string[], index: number) {
  return index >= 0 ? (row[index] ?? "").trim() : "";
}

function money(row: string[], index: number) {
  return Math.abs(parseCopAmount(cell(row, index)));
}

function isId(value: string) {
  const id = value.trim();
  return id.length >= 8 && !/\s/.test(id);
}

/**
 * Reporte de pagos de Addi (el Excel del portal de aliados).
 * Hoja de resumen: un desembolso por reporte, con el neto que cae al banco.
 * Hoja de detalle: cada venta, con su fecha de pago (~7 días después).
 */
export function parseAddiWorkbook(sheets: string[][][]): ParsedAddi {
  let payoutRows: string[][] | null = null;
  let payoutHeader = -1;
  let lineRows: string[][] | null = null;
  let lineHeader = -1;
  for (const rows of sheets) {
    if (!payoutRows) {
      const at = findHeader(rows, "id reporte");
      if (at >= 0) {
        payoutRows = rows;
        payoutHeader = at;
      }
    }
    if (!lineRows) {
      const at = findHeader(rows, "id operacion");
      if (at >= 0) {
        lineRows = rows;
        lineHeader = at;
      }
    }
  }
  if (!payoutRows || payoutHeader < 0) {
    throw Object.assign(new Error("No reconocí un reporte de Addi. Usa el Excel de pagos del portal."), { status: 400 });
  }

  const header = payoutRows[payoutHeader] ?? [];
  const idCol = col(header, "id reporte");
  const dateCol = col(header, "fecha de pago");
  const statusCol = col(header, "estado", (text) => text === "estado");
  const grossCol = col(header, "total ventas");
  const feeCol = col(header, "monto tarifa de intermediacion");
  const taxCol = col(header, "iva por tarifas");
  const netCol = col(header, "total a pagar");

  const payouts: ParsedPayout[] = [];
  for (const row of payoutRows.slice(payoutHeader + 1)) {
    const id = cell(row, idCol);
    if (!isId(id)) continue;
    const status = norm(cell(row, statusCol));
    if (status && !status.startsWith("pago")) continue;
    const payDate = parseLooseDate(cell(row, dateCol));
    const netCop = money(row, netCol);
    if (!payDate || netCop <= 0) continue;
    payouts.push({
      id,
      payDate,
      grossCop: money(row, grossCol),
      feeCop: money(row, feeCol),
      taxCop: money(row, taxCol),
      netCop,
      lineCount: 0,
      saleFrom: "",
      saleTo: "",
    });
  }
  if (!payouts.length) {
    throw Object.assign(new Error("El reporte no trae desembolsos."), { status: 400 });
  }

  const lines: ParsedLine[] = [];
  if (lineRows && lineHeader >= 0) {
    const lineHead = lineRows[lineHeader] ?? [];
    const operationCol = col(lineHead, "id operacion");
    const statusLine = col(lineHead, "estado de la");
    const creditCol = col(lineHead, "id credito");
    const documentCol = col(lineHead, "numero de documento");
    const orderCol = col(lineHead, "id pedido");
    const saleCol = col(lineHead, "fecha de venta");
    const payCol = col(lineHead, "fecha de pago");
    const cuotasCol = col(lineHead, "cuotas", (text) => text === "cuotas");
    const grossLine = col(lineHead, "total ventas");
    const feeLine = col(lineHead, "tarifa de intermediacion", (text) => text.includes("$"));
    const taxLine = col(lineHead, "total impuestos");
    const netLine = col(lineHead, "total a pagar");
    for (const row of lineRows.slice(lineHeader + 1)) {
      const id = cell(row, operationCol);
      if (!isId(id)) continue;
      const payDate = parseLooseDate(cell(row, payCol));
      const netCop = money(row, netLine);
      if (!payDate) continue;
      lines.push({
        id,
        payoutId: "",
        status: cell(row, statusLine),
        creditId: cell(row, creditCol),
        document: cell(row, documentCol),
        orderRef: cell(row, orderCol),
        saleDate: parseLooseDate(cell(row, saleCol)),
        payDate,
        grossCop: money(row, grossLine),
        feeCop: money(row, feeLine),
        taxCop: money(row, taxLine),
        netCop,
        installments: Math.max(0, Math.round(Number(cell(row, cuotasCol)) || 0)),
      });
    }
  }

  attachLines(payouts, lines);
  return { payouts, lines };
}

/** Cada venta queda en el desembolso de su fecha de pago. El neto del desembolso manda para el banco. */
function attachLines(payouts: ParsedPayout[], lines: ParsedLine[]) {
  const byDate = new Map<string, ParsedPayout[]>();
  for (const payout of payouts) {
    const list = byDate.get(payout.payDate) ?? [];
    list.push(payout);
    byDate.set(payout.payDate, list);
  }
  const linesByDate = new Map<string, ParsedLine[]>();
  for (const line of lines) {
    const list = linesByDate.get(line.payDate) ?? [];
    list.push(line);
    linesByDate.set(line.payDate, list);
  }
  for (const [date, group] of linesByDate) {
    const targets = byDate.get(date) ?? [];
    if (!targets.length) continue;
    if (targets.length === 1 || targets.length === group.length) {
      group.forEach((line, index) => {
        line.payoutId = targets[Math.min(index, targets.length - 1)].id;
      });
      continue;
    }
    const remain = new Map(targets.map((row) => [row.id, row.netCop]));
    for (const line of group) {
      let best = targets[0];
      let gap = Infinity;
      for (const target of targets) {
        const next = Math.abs((remain.get(target.id) ?? 0) - line.netCop);
        if (next < gap) {
          gap = next;
          best = target;
        }
      }
      line.payoutId = best.id;
      remain.set(best.id, (remain.get(best.id) ?? 0) - line.netCop);
    }
  }
  for (const payout of payouts) {
    const own = lines.filter((line) => line.payoutId === payout.id);
    const sales = own.map((line) => line.saleDate).filter(Boolean).sort();
    payout.lineCount = own.length;
    payout.saleFrom = sales[0] ?? "";
    payout.saleTo = sales.at(-1) ?? "";
  }
}
