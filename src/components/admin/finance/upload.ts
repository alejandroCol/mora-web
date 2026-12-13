import { compressImage } from "@/lib/compressImage";

/** Deja listo un soporte (PDF o imagen comprimida) para subir a /api/admin/finance/files. */
export async function fileForUpload(file: File) {
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  const isImage = file.type.startsWith("image/");
  if (!isPdf && !isImage) throw new Error("Solo PDF o imagen.");
  if (file.size > 8_000_000) throw new Error("El archivo pesa demasiado (máx. 8 MB).");
  if (isImage) {
    const dataUrl = await compressImage(file, 1600, 0.82);
    const blob = await fetch(dataUrl).then((res) => res.blob());
    return new File([blob], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" });
  }
  return file;
}
