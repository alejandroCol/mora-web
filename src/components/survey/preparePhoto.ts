import { SURVEY_PHOTO_MAX_BYTES } from "@/commerce/surveys";

/**
 * Deja la foto del cliente lista para subir desde cualquier celular: JPEG de 1600 px como máximo,
 * derecha según el EXIF y liviana para datos móviles.
 *
 * - iPhone entrega HEIC o fotos de 12–48 MP: Safari las decodifica, pero un canvas de más de
 *   ~16 MP se queda en blanco en iOS, así que siempre se dibuja ya reducida.
 * - Safari viejo no codifica WebP (devuelve PNG pesado): se usa JPEG, que todos codifican.
 * - Chrome en Android no siempre abre HEIC: si no se puede decodificar pero el archivo ya es
 *   JPEG/PNG/WebP, se sube tal cual.
 */
const MAX_EDGE = 1600;
const QUALITY = 0.84;
const DIRECT = ["image/jpeg", "image/png", "image/webp"];

export function looksLikePhoto(file: File) {
  if (file.type.startsWith("image/")) return true;
  return /\.(jpe?g|png|webp|gif|heic|heif|avif)$/i.test(file.name);
}

function isHeic(file: File) {
  return /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
}

type Source = { draw: CanvasImageSource; width: number; height: number; release: () => void };

function fromImage(file: File): Promise<Source> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    const timer = window.setTimeout(() => {
      URL.revokeObjectURL(url);
      reject(new Error("timeout"));
    }, 25_000);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve({
        draw: img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        release: () => URL.revokeObjectURL(url),
      });
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      URL.revokeObjectURL(url);
      reject(new Error("decode"));
    };
    img.decoding = "async";
    img.src = url;
  });
}

async function decode(file: File): Promise<Source> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { draw: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
    } catch {
      // Safari < 17 no acepta opciones; el <img> también respeta el EXIF.
    }
  }
  return fromImage(file);
}

function toJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob && blob.size > 0 ? resolve(blob) : reject(new Error("encode"))),
      "image/jpeg",
      QUALITY,
    );
  });
}

async function shrink(file: File): Promise<Blob> {
  const source = await decode(file);
  try {
    if (!source.width || !source.height) throw new Error("empty");
    const scale = Math.min(1, MAX_EDGE / Math.max(source.width, source.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source.draw, 0, 0, canvas.width, canvas.height);
    const blob = await toJpeg(canvas);
    // iOS libera la memoria del canvas solo si se encoge.
    canvas.width = 0;
    canvas.height = 0;
    return blob;
  } finally {
    source.release();
  }
}

export async function preparePhoto(file: File): Promise<Blob> {
  try {
    return await shrink(file);
  } catch {
    if (DIRECT.includes(file.type) && file.size <= SURVEY_PHOTO_MAX_BYTES) return file;
    throw new Error(
      isHeic(file)
        ? "Tu celular guardó esta foto en un formato que no pudimos abrir. Prueba con otra o con una captura de pantalla."
        : "No pudimos abrir esa foto. Prueba con otra.",
    );
  }
}
