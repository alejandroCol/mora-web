/** Archivos que el CRM puede enviar por WhatsApp (topes de la Cloud API). */
export type OutboundMediaKind = "image" | "video";

export const OUTBOUND_MEDIA: Record<OutboundMediaKind, { mime: readonly string[]; maxBytes: number; label: string }> = {
  // webp va como sticker en Meta, no como foto.
  image: { mime: ["image/jpeg", "image/png"], maxBytes: 5 * 1024 * 1024, label: "JPG o PNG hasta 5 MB" },
  // Meta solo reproduce H.264 + AAC; un MP4 de iPhone o Android lo cumple.
  video: { mime: ["video/mp4", "video/3gpp"], maxBytes: 16 * 1024 * 1024, label: "MP4 hasta 16 MB" },
};

export const OUTBOUND_ACCEPT = [...OUTBOUND_MEDIA.image.mime, ...OUTBOUND_MEDIA.video.mime].join(",");

export function outboundKindOf(mime: string): OutboundMediaKind | null {
  if (OUTBOUND_MEDIA.image.mime.includes(mime)) return "image";
  if (OUTBOUND_MEDIA.video.mime.includes(mime)) return "video";
  return null;
}

/** Mensaje de error para el vendedor, o `""` si el archivo se puede enviar. */
export function outboundFileError(mime: string, size: number) {
  const kind = outboundKindOf(mime);
  if (!kind) return "Solo fotos JPG/PNG o videos MP4.";
  if (size > OUTBOUND_MEDIA[kind].maxBytes) {
    return kind === "video" ? "El video pesa más de 16 MB." : "La imagen pesa más de 5 MB.";
  }
  return "";
}

/** Pie de foto/video: WhatsApp corta en 1024 caracteres. */
export const WHATSAPP_CAPTION_MAX = 1024;

/** Documentos que WhatsApp entrega como archivo (no como foto ni video). Solo desde el chat, no en respuestas rápidas. */
const DOCUMENT_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain",
};

export const OUTBOUND_DOCUMENT = {
  mime: Object.values(DOCUMENT_TYPES) as readonly string[],
  maxBytes: 100 * 1024 * 1024,
  label: "PDF, Word, Excel, PowerPoint o TXT hasta 100 MB",
};

export const DOCUMENT_ACCEPT = [
  ...Object.keys(DOCUMENT_TYPES).map((ext) => `.${ext}`),
  ...OUTBOUND_DOCUMENT.mime,
].join(",");

export type OutboundFileKind = OutboundMediaKind | "document";

export function outboundFileKindOf(mime: string): OutboundFileKind | null {
  return outboundKindOf(mime) ?? (OUTBOUND_DOCUMENT.mime.includes(mime) ? "document" : null);
}

function extensionOf(name: string) {
  return /\.([a-z0-9]{1,5})$/i.exec(name)?.[1]?.toLowerCase() ?? "";
}

/**
 * Tipo del documento según su extensión: Windows y algunos Android entregan `.docx` o `.xlsx`
 * sin tipo o como `application/octet-stream`, y Meta rechaza un tipo que no sea el suyo.
 * `""` si no es un documento que WhatsApp acepte.
 */
export function documentMimeOf(name: string, type: string) {
  if (OUTBOUND_DOCUMENT.mime.includes(type)) return type;
  return DOCUMENT_TYPES[extensionOf(name)] ?? "";
}

/** Como `outboundFileError`, pero también acepta documentos. */
export function outboundSendError(mime: string, size: number) {
  if (outboundFileKindOf(mime) !== "document") return outboundFileError(mime, size);
  return size > OUTBOUND_DOCUMENT.maxBytes ? "El archivo pesa más de 100 MB." : "";
}

/** Nombre que WhatsApp muestra en el chat del cliente: sin rutas ni caracteres de control. */
export function documentFileName(name: string | undefined, mime: string) {
  const clean = String(name ?? "")
    .split(/[\\/]/)
    .pop()!
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(-120);
  if (clean) return clean;
  const ext = Object.entries(DOCUMENT_TYPES).find(([, type]) => type === mime)?.[0] ?? "pdf";
  return `archivo.${ext}`;
}

/** «PDF», «Word», «Excel»… para la tarjeta del archivo en el hilo. */
export function documentTypeLabel(mime: string | undefined, name: string | undefined) {
  const ext = extensionOf(name ?? "");
  const type = mime ?? "";
  if (type === "application/pdf" || ext === "pdf") return "PDF";
  if (/word|msword/.test(type) || ext === "doc" || ext === "docx") return "Word";
  if (/sheet|excel|csv/.test(type) || ["xls", "xlsx", "csv"].includes(ext)) return "Excel";
  if (/presentation|powerpoint/.test(type) || ext === "ppt" || ext === "pptx") return "PowerPoint";
  if (/zip|compressed|rar|7z/.test(type) || ["zip", "rar", "7z"].includes(ext)) return "Comprimido";
  if (type.startsWith("text/") || ext === "txt") return "Texto";
  if (type.startsWith("image/")) return "Imagen";
  if (type.startsWith("video/")) return ext ? ext.toUpperCase() : "Video";
  if (type.startsWith("audio/")) return "Audio";
  return ext ? ext.toUpperCase() : "Archivo";
}

export function formatFileSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Lo que el navegador puede mostrar sin descargar: PDF, imagen o texto. */
export type DocumentPreview = "pdf" | "image" | "text" | null;

export function documentPreviewOf(mime: string | undefined, name: string | undefined): DocumentPreview {
  const type = mime ?? "";
  const ext = extensionOf(name ?? "");
  if (type === "application/pdf" || ext === "pdf") return "pdf";
  if (/^image\/(jpeg|png|gif|webp)$/.test(type)) return "image";
  if (type === "text/plain" || type === "text/csv" || ext === "txt" || ext === "csv") return "text";
  return null;
}
