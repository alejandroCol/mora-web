"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { documentPreviewOf, documentTypeLabel, formatFileSize } from "@/crm/media";

/** Más de esto en texto plano ya no se lee en pantalla: se descarga. */
const TEXT_PREVIEW_BYTES = 256 * 1024;

const PREVIEW_MIME = { pdf: "application/pdf", text: "text/plain;charset=utf-8" } as const;

/**
 * Archivo que llegó (o salió) por el chat: PDF, imagen y texto se ven aquí; el resto se descarga.
 * «Descargar» y «Abrir» son enlaces que toca el vendedor: Safari en iPhone bloquea los que se
 * disparan solos después de bajar el archivo.
 */
export function CrmFileViewer({
  blob,
  name,
  mimeType,
  onClose,
}: {
  blob: Blob;
  name: string;
  mimeType?: string;
  onClose: () => void;
}) {
  const type = mimeType || blob.type;
  const preview = documentPreviewOf(type, name);
  const label = documentTypeLabel(type, name);
  const [text, setText] = useState<string | null>(null);

  // El tipo del Blob decide cómo lo pinta el navegador: un PDF que llegó como octet-stream se
  // descargaría en vez de verse, y lo que no es PDF/imagen/texto nunca se abre en una pestaña.
  const url = useMemo(() => {
    const typed =
      preview === "pdf" || preview === "text"
        ? new Blob([blob], { type: PREVIEW_MIME[preview] })
        : preview === "image"
          ? blob
          : new Blob([blob], { type: "application/octet-stream" });
    return URL.createObjectURL(typed);
  }, [blob, preview]);

  useEffect(() => () => URL.revokeObjectURL(url), [url]);

  useEffect(() => {
    if (preview !== "text" || blob.size > TEXT_PREVIEW_BYTES) return;
    let cancelled = false;
    void blob.text().then((value) => {
      if (!cancelled) setText(value);
    });
    return () => {
      cancelled = true;
    };
  }, [blob, preview]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  const canOpen = preview !== null;

  return createPortal(
    <div className="crm-file-viewer" role="dialog" aria-modal="true" aria-label={name} onClick={onClose}>
      <div className="crm-file-viewer-card" onClick={(event) => event.stopPropagation()}>
        <header className="crm-file-viewer-head">
          <span className="crm-file-badge" aria-hidden>
            {label}
          </span>
          <div className="min-w-0 flex-1">
            <p className="crm-file-viewer-name">{name}</p>
            <p className="crm-file-viewer-meta">
              {label} · {formatFileSize(blob.size)}
            </p>
          </div>
          <button type="button" onClick={onClose} className="crm-file-viewer-close" aria-label="Cerrar">
            ×
          </button>
        </header>

        <div className="crm-file-viewer-body">
          {preview === "pdf" ? (
            <iframe src={url} title={name} className="crm-file-viewer-frame" />
          ) : preview === "image" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt={name} className="crm-file-viewer-img" />
          ) : preview === "text" && text !== null ? (
            <pre className="crm-file-viewer-text">{text}</pre>
          ) : (
            <div className="crm-file-viewer-empty">
              <span className="crm-file-badge is-big" aria-hidden>
                {label}
              </span>
              <p>
                {preview === "text"
                  ? "Este archivo de texto es muy largo para verlo aquí."
                  : `La vista previa no está disponible para archivos ${label}.`}
              </p>
              <p className="opacity-60">Descárgalo para abrirlo en tu computador o celular.</p>
            </div>
          )}
        </div>

        <footer className="crm-file-viewer-actions">
          {canOpen ? (
            <a href={url} target="_blank" rel="noreferrer" className="crm-file-viewer-btn">
              Abrir en pestaña
            </a>
          ) : null}
          <a href={url} download={name} className="crm-file-viewer-btn is-primary">
            Descargar
          </a>
        </footer>
      </div>
    </div>,
    // Dentro de `.mora-admin`: ahí viven la tipografía y los colores del panel.
    document.querySelector(".mora-admin") ?? document.body,
  );
}
