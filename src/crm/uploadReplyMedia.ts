import type { CrmQuickReplyMedia } from "@/growth/types";
import { looksLikeVideo, photoForWhatsApp } from "./jpeg";
import { outboundFileError } from "./media";
import { readResult, uploadVideo, type Fetcher, type VideoUploadProgress } from "./videoUpload";

export type ReplyUploadProgress = VideoUploadProgress;

/** Foto o video de una respuesta rápida. Los videos del iPhone (.mov) se convierten a MP4 en el servidor. */
export async function uploadReplyMedia(
  fetcher: Fetcher,
  file: File,
  onProgress: (p: ReplyUploadProgress) => void,
): Promise<CrmQuickReplyMedia> {
  if (looksLikeVideo(file)) {
    const data = await uploadVideo<{ media: CrmQuickReplyMedia }>(
      fetcher,
      file,
      "/api/admin/crm/replies/media/video",
      {},
      onProgress,
    );
    return data.media;
  }
  const photo = await photoForWhatsApp(file);
  const problem = outboundFileError(photo.type, photo.size);
  if (problem) throw new Error(problem);
  onProgress({ phase: "upload", percent: 0 });
  const form = new FormData();
  form.set("file", photo, photo.name);
  const { media } = await readResult<{ media: CrmQuickReplyMedia }>(
    await fetcher("/api/admin/crm/replies/media", { method: "POST", body: form }),
  );
  onProgress({ phase: "upload", percent: 100 });
  return media;
}
