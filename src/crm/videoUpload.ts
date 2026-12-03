import { OUTBOUND_DOCUMENT, OUTBOUND_MEDIA } from "./media";

export type VideoUploadProgress = { phase: "upload"; percent: number } | { phase: "convert" } | { phase: "send" };
export type Fetcher = (input: RequestInfo, init?: RequestInit) => Promise<Response>;

/** Igual que `VIDEO_PART_BYTES` y `VIDEO_SOURCE_MAX_BYTES` del servidor. */
const PART_BYTES = 8 * 1024 * 1024;
export const VIDEO_SOURCE_MAX_BYTES = 150 * 1024 * 1024;
export const VIDEO_TOO_BIG = "El video pesa más de 150 MB. Recórtalo y vuelve a subirlo.";

/**
 * Safari en iPhone entrega los videos de Fotos como .mov (`video/quicktime`), y a veces más pesados que el original:
 * esos se suben por partes y el servidor los pasa a MP4. Un MP4 de hasta 16 MB va directo a Meta.
 */
export function videoNeedsServer(file: File) {
  return !OUTBOUND_MEDIA.video.mime.includes(file.type) || file.size > OUTBOUND_MEDIA.video.maxBytes;
}

export async function readResult<T extends object>(res: Response) {
  const data = (await res.json().catch(() => ({ ok: false, error: "El servidor no respondió. Vuelve a intentarlo." }))) as {
    ok?: boolean;
    error?: string;
  } & Partial<T>;
  if (!data.ok) throw new Error(data.error ?? "No se pudo subir.");
  return data as T;
}

function uploadId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Que el iPhone no bloquee la pantalla mientras sube y convierte. */
async function keepAwake<T>(work: () => Promise<T>) {
  const lock = await navigator.wakeLock?.request("screen").catch(() => null);
  try {
    return await work();
  } finally {
    await lock?.release().catch(() => undefined);
  }
}

async function uploadParts(fetcher: Fetcher, file: File, onProgress: (p: VideoUploadProgress) => void) {
  if (file.size > VIDEO_SOURCE_MAX_BYTES) throw new Error(VIDEO_TOO_BIG);
  const id = uploadId();
  const parts = Math.max(1, Math.ceil(file.size / PART_BYTES));
  onProgress({ phase: "upload", percent: 0 });
  for (let part = 0; part < parts; part += 1) {
    const chunk = file.slice(part * PART_BYTES, (part + 1) * PART_BYTES);
    let attempt = 0;
    for (;;) {
      try {
        await readResult(
          await fetcher(`/api/admin/crm/replies/media/part?id=${id}&part=${part}`, {
            method: "PUT",
            headers: { "Content-Type": "application/octet-stream" },
            body: chunk,
          }),
        );
        break;
      } catch (error) {
        attempt += 1;
        if (attempt >= 3) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
      }
    }
    onProgress({ phase: "upload", percent: Math.round(((part + 1) / parts) * 100) });
  }
  return { id, parts };
}

const POLL_MS = 3000;
const POLL_LIMIT_MS = 6 * 60 * 1000;

/** Pide la conversión en `url` y espera el resultado aunque iOS corte la conexión a mitad. */
async function finishOnServer<T extends object>(
  fetcher: Fetcher,
  url: string,
  body: { id: string } & Record<string, unknown>,
) {
  const start = () =>
    fetcher(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  try {
    const res = await start();
    if (res.status !== 202) return readResult<T>(res);
  } catch {
    // iOS corta la conexión si Safari pasa a segundo plano; el servidor sigue y deja el resultado.
  }
  const until = Date.now() + POLL_LIMIT_MS;
  let restarted = false;
  while (Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    let res: Response;
    try {
      res = await fetcher(`${url}?id=${body.id}`);
    } catch {
      continue;
    }
    if (res.status === 202) continue;
    if (res.status === 404 && !restarted) {
      // El POST nunca llegó: las partes siguen en el servidor, se pide de nuevo.
      restarted = true;
      start().catch(() => undefined);
      continue;
    }
    return readResult<T>(res);
  }
  throw new Error("El servidor tardó demasiado. Revisa el chat antes de volver a enviarlo.");
}

export const DOCUMENT_TOO_BIG = "El archivo pesa más de 100 MB.";

/** Sube un documento por partes y lo envía en `url` (no se convierte: va tal cual a WhatsApp). */
export function uploadDocument<T extends object>(
  fetcher: Fetcher,
  file: File,
  mimeType: string,
  url: string,
  extra: Record<string, unknown>,
  onProgress: (p: VideoUploadProgress) => void,
) {
  if (file.size > OUTBOUND_DOCUMENT.maxBytes) return Promise.reject(new Error(DOCUMENT_TOO_BIG));
  return keepAwake(async () => {
    const { id, parts } = await uploadParts(fetcher, file, onProgress);
    onProgress({ phase: "send" });
    return finishOnServer<T>(fetcher, url, { ...extra, id, parts, name: file.name, mimeType });
  });
}

/** Sube un video por partes y lo cierra en `url` (convierte, y guarda o envía según la ruta). */
export function uploadVideo<T extends object>(
  fetcher: Fetcher,
  file: File,
  url: string,
  extra: Record<string, unknown>,
  onProgress: (p: VideoUploadProgress) => void,
) {
  return keepAwake(async () => {
    const { id, parts } = await uploadParts(fetcher, file, onProgress);
    onProgress({ phase: "convert" });
    return finishOnServer<T>(fetcher, url, { ...extra, id, parts, name: file.name });
  });
}
