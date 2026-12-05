"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { CrmChannel, CrmDesk, CrmQuickReply, CrmSettings } from "@/growth/types";
import { formatClock, formatDay } from "@/crm/labels";
import { looksLikeVideo, photoForWhatsApp } from "@/crm/jpeg";
import {
  DOCUMENT_ACCEPT,
  OUTBOUND_DOCUMENT,
  OUTBOUND_MEDIA,
  documentMimeOf,
  documentTypeLabel,
  formatFileSize,
  type OutboundFileKind,
} from "@/crm/media";
import { quickSells } from "@/crm/sells";
import {
  DOCUMENT_TOO_BIG,
  VIDEO_SOURCE_MAX_BYTES,
  VIDEO_TOO_BIG,
  type VideoUploadProgress,
} from "@/crm/videoUpload";
import { useColorPitch } from "./CrmColorPitch";
import { CrmStorePhotos } from "./CrmStorePhotos";

const EMOJI_GROUPS: { label: string; items: string[] }[] = [
  {
    label: "Caras",
    items: ["😊", "😁", "😄", "🙂", "😉", "😍", "🥰", "😘", "🤩", "😎", "🤗", "🤭", "😅", "😂", "🤣", "🥹", "😌", "🙏", "🤔", "😴", "😢", "😮", "🙈", "🫶"],
  },
  {
    label: "Gestos",
    items: ["👋", "👍", "👌", "🤝", "👏", "🙌", "💪", "✌️", "🤞", "👉", "👈", "☝️", "💅", "🫰"],
  },
  {
    label: "Mora",
    items: ["💍", "💜", "🟣", "✨", "⭐", "🌙", "😴", "🫀", "❤️", "🩵", "🧘", "🏃", "💧", "🔋", "📱", "📦", "🚚", "🎁", "💳", "🏦", "🧾", "✅", "⏰", "📍", "🎉", "🔥", "💯", "🙌"],
  },
];

type Attachment = { file: File; url: string; kind: OutboundFileKind; mimeType: string };

/**
 * Fotos en JPG/PNG para que Safari convierta las HEIC; cualquier video: el .mov del iPhone se pasa a MP4 al enviar.
 * Documentos por extensión además de tipo: en iPhone el selector solo ofrece «Archivos» si los hay.
 */
const CHAT_ACCEPT = [...OUTBOUND_MEDIA.image.mime, "video/*", DOCUMENT_ACCEPT].join(",");

function isPastable(file: File) {
  return file.type.startsWith("image/") || file.type.startsWith("video/") || Boolean(documentMimeOf(file.name, file.type));
}

export function CrmComposer({
  desk,
  channel = "whatsapp",
  whatsappNumber = "",
  longWindow = false,
  settings,
  windowOpen,
  windowClosesAt,
  error,
  onSend,
  onSendFile,
  onSendReply,
  onTemplate,
  onSurvey,
}: {
  desk: CrmDesk;
  /** Instagram no tiene plantillas: con la ventana cerrada solo queda esperar a que escriba. */
  channel?: CrmChannel;
  /** Número de WhatsApp de Mora, para invitar a seguir por ahí desde un chat de Instagram. */
  whatsappNumber?: string;
  /** Instagram con «Human Agent»: la ventana es de 7 días y se muestra con fecha, no solo hora. */
  longWindow?: boolean;
  settings: CrmSettings | null;
  windowOpen: boolean;
  windowClosesAt: number | null;
  error: string;
  /** Devuelve `false` si no salió: el borrador se conserva para reintentar. */
  onSend: (text: string) => boolean | void | Promise<boolean | void>;
  onSendFile: (
    file: File,
    caption: string,
    onProgress?: (progress: VideoUploadProgress) => void,
  ) => boolean | void | Promise<boolean | void>;
  /** Respuesta rápida con foto o video: el servidor reutiliza el archivo ya subido a Meta. */
  onSendReply: (replyId: string, text: string) => boolean | void | Promise<boolean | void>;
  onTemplate: (id: string) => void | Promise<void>;
  /** Crea el enlace de la encuesta de este chat y devuelve el mensaje listo; lanza con el motivo si falla. */
  onSurvey?: () => Promise<string>;
}) {
  const [draft, setDraft] = useState("");
  const [survey, setSurvey] = useState<"idle" | "busy" | "ready">("idle");
  const [busy, setBusy] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [replyMedia, setReplyMedia] = useState<CrmQuickReply | null>(null);
  const [attachError, setAttachError] = useState("");
  const [progress, setProgress] = useState<VideoUploadProgress | null>(null);
  const [dragging, setDragging] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const emojiBox = useRef<HTMLDivElement>(null);
  const chipRow = useRef<HTMLDivElement>(null);
  const chipDrag = useRef<{ x: number; left: number; moved: boolean } | null>(null);

  // En computador la rueda es vertical y la barra está oculta: la rueda mueve la fila.
  useEffect(() => {
    const row = chipRow.current;
    if (!row) return;
    function onWheel(event: WheelEvent) {
      if (!row || row.scrollWidth <= row.clientWidth) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      event.preventDefault();
      row.scrollLeft += event.deltaY;
    }
    row.addEventListener("wheel", onWheel, { passive: false });
    return () => row.removeEventListener("wheel", onWheel);
  }, []);

  function grow(el: HTMLTextAreaElement) {
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }

  useEffect(() => {
    if (area.current) grow(area.current);
  }, [draft]);

  // Libera la URL del preview cuando cambia o se desmonta.
  useEffect(() => {
    const url = attachment?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [attachment]);

  // Cierra el selector de emojis al tocar fuera o con Esc.
  useEffect(() => {
    if (!emojiOpen) return;
    function onDown(event: PointerEvent) {
      if (!emojiBox.current?.contains(event.target as Node)) setEmojiOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setEmojiOpen(false);
    }
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [emojiOpen]);

  const replies = useMemo(
    () =>
      (settings?.replies ?? []).filter((item) => item.desk === desk || item.desk === "both"),
    [desk, settings?.replies],
  );
  const templates = useMemo(
    () =>
      (settings?.templates ?? []).filter((item) => item.desk === desk || item.desk === "both"),
    [desk, settings?.templates],
  );

  async function pickFile(file: File | null | undefined) {
    if (!file) return;
    let ready = file;
    let kind: OutboundFileKind = "image";
    const documentMime = looksLikeVideo(file) ? "" : documentMimeOf(file.name, file.type);
    if (looksLikeVideo(file)) {
      if (channel === "instagram") {
        setAttachError("Instagram no recibe videos desde el CRM.");
        return;
      }
      if (file.size > VIDEO_SOURCE_MAX_BYTES) {
        setAttachError(VIDEO_TOO_BIG);
        return;
      }
      kind = "video";
    } else if (documentMime) {
      if (channel === "instagram") {
        setAttachError("Instagram no recibe documentos desde el CRM.");
        return;
      }
      if (file.size > OUTBOUND_DOCUMENT.maxBytes) {
        setAttachError(DOCUMENT_TOO_BIG);
        return;
      }
      kind = "document";
    } else if (!file.type.startsWith("image/") && !/\.(heic|heif|webp)$/i.test(file.name)) {
      setAttachError(
        channel === "instagram"
          ? "Instagram solo recibe fotos desde el CRM."
          : `WhatsApp no recibe ese tipo de archivo. Envía fotos, videos o ${OUTBOUND_DOCUMENT.label}.`,
      );
      return;
    } else {
      try {
        ready = await photoForWhatsApp(file);
      } catch (problem) {
        setAttachError(problem instanceof Error ? problem.message : "No se pudo leer esta foto.");
        return;
      }
    }
    setAttachError("");
    setReplyMedia(null);
    setAttachment({
      file: ready,
      url: kind === "document" ? "" : URL.createObjectURL(ready),
      kind,
      mimeType: documentMime || ready.type,
    });
    area.current?.focus();
  }

  function pickReply(reply: CrmQuickReply) {
    setDraft(reply.body);
    setAttachError("");
    const slot = /\[(nombre|creador)\]/.exec(reply.body);
    if (slot) {
      requestAnimationFrame(() => {
        area.current?.focus();
        area.current?.setSelectionRange(slot.index, slot.index + slot[0].length);
      });
    }
    if (reply.media) {
      setAttachment(null);
      setReplyMedia(reply);
    } else {
      setReplyMedia(null);
    }
  }

  function insertEmoji(emoji: string) {
    const el = area.current;
    const start = el?.selectionStart ?? draft.length;
    const end = el?.selectionEnd ?? draft.length;
    const next = `${draft.slice(0, start)}${emoji}${draft.slice(end)}`;
    setDraft(next);
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      const caret = start + emoji.length;
      el.setSelectionRange(caret, caret);
    });
  }

  const instagram = channel === "instagram";
  const closedNote = instagram
    ? `Instagram solo deja responder ${longWindow ? "7 días" : "24 h"} después de su último mensaje. Vuelve a abrirse cuando escriba.`
    : `Ventana cerrada. Solo plantilla Meta.${templates.length === 0 ? " Añádelas en Ajustes." : ""}`;
  const openNote = windowClosesAt
    ? instagram && longWindow
      ? `Libre hasta el ${formatDay(windowClosesAt)}, ${formatClock(windowClosesAt)}`
      : `Libre hasta las ${formatClock(windowClosesAt)}`
    : "";
  // Se arma al pintar: el precio vivo puede cambiar desde Inventario.
  const chips = quickSells();
  if (instagram && whatsappNumber) {
    chips.push({
      id: "whatsapp",
      label: "A WhatsApp",
      text: `Si prefieres, seguimos por WhatsApp: https://wa.me/${whatsappNumber.replace(/\D/g, "")}`,
    });
  }

  const pitch = useColorPitch({
    windowOpen,
    paused: busy,
    onSend,
    onSendFile,
  });
  const hold = busy || pitch.busy;

  async function addSurvey() {
    if (!onSurvey || survey === "busy") return;
    setSurvey("busy");
    setAttachError("");
    try {
      const text = await onSurvey();
      setDraft((current) => (current.trim() ? `${current.trimEnd()}\n${text}` : text));
      setSurvey("ready");
      window.setTimeout(() => setSurvey("idle"), 1600);
      requestAnimationFrame(() => {
        const el = area.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      });
    } catch (problem) {
      setSurvey("idle");
      setAttachError(problem instanceof Error ? problem.message : "No se pudo crear el enlace.");
    }
  }
  const canSend = windowOpen && !hold && (Boolean(attachment) || Boolean(replyMedia) || Boolean(draft.trim()));

  async function submit() {
    if (!canSend) return;
    setBusy(true);
    try {
      const ok = replyMedia
        ? await onSendReply(replyMedia.id, draft.trim())
        : attachment
          ? await onSendFile(attachment.file, draft.trim(), setProgress)
          : await onSend(draft.trim());
      if (ok === false) return;
      setAttachment(null);
      setReplyMedia(null);
      setDraft("");
      setEmojiOpen(false);
      if (area.current) area.current.style.height = "";
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <div
      className={`crm-composer ${dragging ? "is-dragging" : ""}`}
      onDragOver={(event) => {
        if (!windowOpen) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        if (!windowOpen) return;
        void pickFile(event.dataTransfer.files?.[0]);
      }}
    >
      {!windowOpen ? (
        <p className="crm-composer-note">{closedNote}</p>
      ) : openNote ? (
        <p className="crm-composer-note">{openNote}</p>
      ) : null}

      {pitch.panel}
      <div
        ref={chipRow}
        className="crm-composer-chips"
        onPointerDown={(event) => {
          if (event.pointerType !== "mouse" || event.button !== 0) return;
          chipDrag.current = { x: event.clientX, left: event.currentTarget.scrollLeft, moved: false };
        }}
        onPointerMove={(event) => {
          const drag = chipDrag.current;
          if (!drag) return;
          const dx = event.clientX - drag.x;
          if (!drag.moved && Math.abs(dx) < 5) return;
          drag.moved = true;
          event.currentTarget.scrollLeft = drag.left - dx;
        }}
        onPointerUp={() => {
          // El click llega después del pointerup: se suelta en el siguiente turno.
          window.setTimeout(() => {
            chipDrag.current = null;
          }, 0);
        }}
        onPointerLeave={() => {
          chipDrag.current = null;
        }}
        onClickCapture={(event) => {
          if (chipDrag.current?.moved) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        {onSurvey && desk !== "creators" ? (
          <button
            type="button"
            onClick={() => void addSurvey()}
            disabled={!windowOpen || hold || survey === "busy"}
            title={
              windowOpen
                ? "Enlace a la encuesta de este cliente (con su pedido si lo tiene). Gana 10 % al responder."
                : "Ventana cerrada: la encuesta sale cuando vuelva a escribir."
            }
            className={`crm-sell crm-survey ${survey === "busy" ? "is-busy" : ""} ${survey === "ready" ? "is-ready" : ""}`}
          >
            <svg viewBox="0 0 12 12" aria-hidden>
              <path d="M6 .9 7.5 4.2l3.6.4-2.7 2.4.8 3.5L6 8.7l-3.2 1.8.8-3.5L.9 4.6l3.6-.4Z" />
            </svg>
            {survey === "busy" ? "Creando enlace…" : survey === "ready" ? "Lista, revisa y envía" : "Encuesta"}
          </button>
        ) : null}
        {pitch.chip}
        {chips.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setDraft((current) => (current ? `${current}\n${item.text}` : item.text))}
            className="crm-sell"
          >
            {item.label}
          </button>
        ))}
        {replies.map((reply) => (
          <button
            key={reply.id}
            type="button"
            onClick={() => pickReply(reply)}
            className="crm-quick"
          >
            {reply.title}
            {reply.media ? (
              <span className="crm-quick-media">{reply.media.kind === "video" ? " · video" : " · foto"}</span>
            ) : null}
          </button>
        ))}
      </div>

      {!windowOpen && !instagram && templates.length > 0 ? (
        <div className="mb-3 flex flex-wrap gap-1.5">
          {templates.map((template) => (
            <button
              key={template.id}
              type="button"
              disabled={busy}
              title={template.body || template.name}
              onClick={() => void onTemplate(template.id)}
              className="rounded-full bg-[#1d1d1f] px-3 py-1.5 text-[11px] text-white disabled:opacity-40"
            >
              {template.label}
            </button>
          ))}
        </div>
      ) : null}

      {attachment ? (
        <div className="crm-attachment">
          {attachment.kind === "document" ? (
            <span className="crm-attachment-thumb crm-attachment-doc" aria-hidden>
              {documentTypeLabel(attachment.mimeType, attachment.file.name)}
            </span>
          ) : attachment.kind === "video" ? (
            <video src={attachment.url} muted playsInline preload="metadata" className="crm-attachment-thumb" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={attachment.url} alt="" className="crm-attachment-thumb" />
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12px] text-[#1d1d1f]">{attachment.file.name}</p>
            <p className="text-[11px] text-[#86868b]">
              {progress?.phase === "upload"
                ? `Subiendo ${progress.percent} %`
                : progress?.phase === "convert"
                  ? "Preparando para WhatsApp…"
                  : progress?.phase === "send"
                    ? "Enviando a WhatsApp…"
                    : `${formatFileSize(attachment.file.size)} · ${
                        instagram ? "el texto sale como mensaje aparte" : "el texto va como pie"
                      }`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAttachment(null)}
            disabled={busy}
            aria-label="Quitar adjunto"
            className="crm-attachment-remove"
          >
            ×
          </button>
        </div>
      ) : null}

      {replyMedia?.media ? (
        <div className="crm-attachment">
          <span className="crm-attachment-thumb crm-attachment-glyph" aria-hidden>
            {replyMedia.media.kind === "video" ? "▶" : "▣"}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12px] text-[#1d1d1f]">
              {replyMedia.media.kind === "video" ? "Video" : "Foto"} de «{replyMedia.title}»
            </p>
            <p className="text-[11px] text-[#86868b]">
              {instagram ? "el texto sale como mensaje aparte" : "el texto va como pie"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setReplyMedia(null)}
            aria-label="Enviar sin el adjunto"
            className="crm-attachment-remove"
          >
            ×
          </button>
        </div>
      ) : null}

      <form
        className="crm-composer-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <input
          ref={picker}
          type="file"
          accept={instagram ? "image/jpeg,image/png" : CHAT_ACCEPT}
          className="hidden"
          onChange={(event) => {
            void pickFile(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
        <button
          type="button"
          onClick={() => picker.current?.click()}
          disabled={!windowOpen || hold}
          aria-label={instagram ? "Adjuntar foto" : "Adjuntar foto, video o documento"}
          title={instagram ? "Adjuntar foto (JPG o PNG)" : `Adjuntar foto, video o documento (${OUTBOUND_DOCUMENT.label})`}
          className="crm-composer-tool"
        >
          <ClipGlyph />
        </button>
        <CrmStorePhotos
          disabled={!windowOpen || hold}
          onPick={(file, caption) => {
            void pickFile(file);
            setDraft((current) => current || caption);
          }}
        />

        <div className="crm-composer-field">
          <textarea
            ref={area}
            value={draft}
            rows={1}
            enterKeyHint="enter"
            onChange={(event) => {
              setDraft(event.target.value);
              grow(event.target);
            }}
            onPaste={(event) => {
              const file = Array.from(event.clipboardData.files ?? []).find(isPastable);
              if (file && windowOpen) {
                event.preventDefault();
                void pickFile(file);
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && window.matchMedia("(min-width: 1024px)").matches) {
                event.preventDefault();
                void submit();
              }
            }}
            placeholder={
              !windowOpen
                ? instagram
                  ? "Espera a que te escriba."
                  : "Ventana cerrada. Usa una plantilla."
                : attachment || replyMedia
                  ? instagram
                    ? "Texto (opcional)"
                    : "Pie (opcional)"
                  : "Mensaje"
            }
            disabled={!windowOpen}
            className="crm-composer-input"
          />
          <div className="crm-composer-inline" ref={emojiBox}>
            <button
              type="button"
              onClick={() => setEmojiOpen((open) => !open)}
              disabled={!windowOpen}
              aria-label="Emojis"
              aria-expanded={emojiOpen}
              className={`crm-composer-emoji ${emojiOpen ? "is-on" : ""}`}
            >
              <SmileGlyph />
            </button>
            {emojiOpen ? (
              <div className="crm-emoji-pop" role="dialog" aria-label="Elegir emoji">
                {EMOJI_GROUPS.map((group) => (
                  <div key={group.label}>
                    <p className="crm-emoji-label">{group.label}</p>
                    <div className="crm-emoji-grid">
                      {group.items.map((emoji) => (
                        <button
                          key={`${group.label}-${emoji}`}
                          type="button"
                          onClick={() => insertEmoji(emoji)}
                          className="crm-emoji"
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
          {draft && !emojiOpen ? (
            <button
              type="button"
              onClick={() => setDraft("")}
              aria-label="Borrar texto"
              className="crm-composer-clear"
            >
              ×
            </button>
          ) : null}
        </div>
        <button type="submit" disabled={!canSend} className="crm-send" aria-label="Enviar">
          <SendGlyph />
        </button>
      </form>
      {attachError || error ? (
        <p className="mt-2 text-[12px] text-red-300">{attachError || error}</p>
      ) : null}
    </div>
  );
}

function SendGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden>
      <path d="M3.2 11.15 19.7 3.7c.85-.38 1.68.46 1.3 1.31l-7.45 16.5c-.4.88-1.66.76-1.88-.18L10.2 14.8 3.38 13.03c-.94-.22-1.06-1.5-.18-1.88Z" />
    </svg>
  );
}

function ClipGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
      <path
        d="M20.3 11.6 12.6 19.3a5 5 0 0 1-7.1-7.1l8.2-8.2a3.3 3.3 0 0 1 4.7 4.7l-8.2 8.2a1.7 1.7 0 0 1-2.4-2.4l7.4-7.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SmileGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 14.2a4.3 4.3 0 0 0 7 0" strokeLinecap="round" />
      <circle cx="9.3" cy="10" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="14.7" cy="10" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}
