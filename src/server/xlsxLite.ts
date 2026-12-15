import { inflateRawSync } from "zlib";

export type SheetGrid = string[][];

function decodeXml(value: string) {
  return value
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function colIndex(ref: string) {
  const letters = ref.replace(/[0-9]/g, "");
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return Math.max(0, n - 1);
}

/** Lee un .xlsx (ZIP) sin librería: hojas como matrices de texto. */
export function readXlsx(buffer: Buffer): SheetGrid[] {
  const files = unzip(buffer);
  const shared = sharedStrings(files.get("xl/sharedStrings.xml"));
  const names = [...files.keys()]
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
    .sort((a, b) => sheetNumber(a) - sheetNumber(b));
  return names.map((name) => sheetRows(files.get(name) ?? Buffer.alloc(0), shared)).filter((rows) => rows.length > 0);
}

export function readSpreadsheet(buffer: Buffer, filename: string): SheetGrid[] {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".csv") || lower.endsWith(".txt") || !isZip(buffer)) {
    return [parseCsv(buffer.toString("utf8"))];
  }
  return readXlsx(buffer);
}

function isZip(buffer: Buffer) {
  return buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
}

function sheetNumber(name: string) {
  const match = name.match(/sheet(\d+)\.xml$/);
  return match ? Number(match[1]) : 0;
}

function unzip(buffer: Buffer) {
  const files = new Map<string, Buffer>();
  const marker = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  const eocd = buffer.lastIndexOf(marker);
  if (eocd < 0) throw new Error("No pude leer el Excel.");
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(offset + 10);
    const compSize = buffer.readUInt32LE(offset + 20);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const localOff = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLen).toString("utf8");
    offset += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/") || localOff + 30 > buffer.length) continue;
    const localNameLen = buffer.readUInt16LE(localOff + 26);
    const localExtraLen = buffer.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + localNameLen + localExtraLen;
    const comp = buffer.subarray(dataStart, dataStart + compSize);
    if (method === 0) files.set(name, Buffer.from(comp));
    else if (method === 8) files.set(name, inflateRawSync(comp));
  }
  return files;
}

function sharedStrings(xml: Buffer | undefined) {
  if (!xml) return [];
  const text = xml.toString("utf8");
  const out: string[] = [];
  const items = text.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g);
  for (const item of items) {
    const parts = [...item[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((match) => decodeXml(match[1]));
    out.push(parts.join(""));
  }
  return out;
}

function sheetRows(xml: Buffer, shared: string[]): SheetGrid {
  const text = xml.toString("utf8");
  const rows: SheetGrid = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  for (const rowMatch of text.matchAll(rowRe)) {
    const cells: string[] = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    for (const cellMatch of rowMatch[1].matchAll(cellRe)) {
      const attrs = cellMatch[1] ?? "";
      const inner = cellMatch[2] ?? "";
      const ref = attrs.match(/\br="([A-Z]+)\d+"/);
      const index = ref ? colIndex(ref[1]) : cells.length;
      cells[index] = cellText(attrs, inner, shared);
    }
    if (cells.some((value) => value && value.trim())) rows.push(cells.map((value) => value ?? ""));
  }
  return rows;
}

function cellText(attrs: string, inner: string, shared: string[]) {
  const kind = attrs.match(/\bt="([^"]+)"/)?.[1] ?? "";
  if (kind === "inlineStr" || inner.includes("<is")) {
    return [...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((match) => decodeXml(match[1])).join("");
  }
  const raw = inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1];
  if (raw == null) return "";
  const value = decodeXml(raw);
  if (kind === "s") return shared[Number(value)] ?? "";
  return value;
}

export function parseCsv(text: string): SheetGrid {
  const source = text.replace(/^\uFEFF/, "");
  const first = source.split(/\r?\n/).find((line) => line.trim()) ?? "";
  const commas = first.split(",").length;
  const semis = first.split(";").length;
  const tabs = first.split("\t").length;
  const delim = tabs >= semis && tabs >= commas ? "\t" : semis > commas ? ";" : ",";
  const rows: SheetGrid = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') {
      quoted = true;
      continue;
    }
    if (ch === delim) {
      row.push(cell);
      cell = "";
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && source[i + 1] === "\n") i += 1;
      row.push(cell);
      cell = "";
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      continue;
    }
    cell += ch;
  }
  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}
