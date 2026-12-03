import { adminBucket } from "@/lib/firebaseAdmin";

/**
 * Archivos grandes del CRM (videos y documentos). Cloud Run corta peticiones de más de 32 MB:
 * el navegador sube el original por partes a Storage y el servidor las arma al enviarlo.
 */
const UPLOADS = "crm/uploads/";
export const UPLOAD_PART_BYTES = 8 * 1024 * 1024;
/** /tmp de Cloud Run vive en la memoria de la instancia (1 GB, compartida con ffmpeg). */
export const UPLOAD_MAX_BYTES = 150 * 1024 * 1024;
const MAX_PARTS = Math.ceil(UPLOAD_MAX_BYTES / UPLOAD_PART_BYTES);

function fail(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}

export function isUploadId(id: string) {
  return /^[a-f0-9]{32}$/.test(id);
}

function partPath(id: string, part: number) {
  return `${UPLOADS}${id}/${String(part).padStart(3, "0")}`;
}

export function checkUploadParts(id: string, parts: number) {
  if (!isUploadId(id)) fail("Subida inválida.");
  if (!Number.isInteger(parts) || parts < 1 || parts > MAX_PARTS) fail("Subida incompleta.");
}

export async function storeUploadPart(id: string, part: number, bytes: Buffer) {
  if (!isUploadId(id)) fail("Subida inválida.");
  if (!Number.isInteger(part) || part < 0 || part >= MAX_PARTS) fail("El archivo pesa más de 150 MB.");
  if (bytes.byteLength === 0 || bytes.byteLength > UPLOAD_PART_BYTES) fail("Parte inválida.");
  await adminBucket().file(partPath(id, part)).save(bytes, { resumable: false });
}

export async function dropUploadParts(id: string) {
  await adminBucket()
    .deleteFiles({ prefix: `${UPLOADS}${id}/`, force: true })
    .catch(() => undefined);
}

/** Lee las partes en orden y se las pasa a `write`; con `maxBytes`, corta antes de leer de más. */
export async function readUploadParts(
  id: string,
  parts: number,
  write: (bytes: Buffer) => Promise<void> | void,
  options: { maxBytes?: number; tooBig?: string } = {},
) {
  checkUploadParts(id, parts);
  let total = 0;
  for (let part = 0; part < parts; part += 1) {
    const [bytes] = await adminBucket()
      .file(partPath(id, part))
      .download()
      .catch(() => fail("Se perdió una parte del archivo. Vuelve a subirlo."));
    total += bytes.byteLength;
    if (options.maxBytes && total > options.maxBytes) fail(options.tooBig ?? "El archivo es demasiado grande.");
    await write(bytes);
  }
}

/** Arma un archivo subido por partes en memoria y borra las partes. */
export async function assembleUpload(id: string, parts: number, options: { maxBytes?: number; tooBig?: string } = {}) {
  const chunks: Buffer[] = [];
  try {
    await readUploadParts(id, parts, (bytes) => void chunks.push(bytes), options);
    return Buffer.concat(chunks);
  } finally {
    await dropUploadParts(id);
  }
}
