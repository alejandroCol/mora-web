"use client";

import { useCallback, useEffect, useState } from "react";
import { RESUME_PURCHASE_TEMPLATES, type ResumePurchaseRow } from "@/commerce/resumePurchase";
import { formatWhen } from "@/crm/labels";
import { useAdminAuth } from "../AdminAuth";

const STATE_LABEL: Record<ResumePurchaseRow["state"], string> = {
  pending: "Pendiente",
  sent: "Enviado",
  sold: "Ya compró",
  recent: "Escribió hoy",
  missing: "Sin chat",
};

const STATE_TONE: Record<ResumePurchaseRow["state"], string> = {
  pending: "bg-[var(--admin-field)] text-[var(--admin-muted)]",
  sent: "bg-[rgba(31,122,56,0.1)] text-[var(--admin-ok)]",
  sold: "bg-[rgba(31,122,56,0.1)] text-[var(--admin-ok)]",
  recent: "bg-[var(--admin-field)] text-[var(--admin-muted)]",
  missing: "bg-red-50 text-[var(--admin-danger)]",
};

/** Plantilla «Retomar compra» de WhatsApp a la lista curada del CRM. Una vez por chat. */
export function ResumePurchaseCard() {
  const { authorizedFetch } = useAdminAuth();
  const [rows, setRows] = useState<ResumePurchaseRow[] | null>(null);
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const res = await authorizedFetch("/api/admin/automations/resume-purchase");
    const data = (await res.json()) as { ok: boolean; rows?: ResumePurchaseRow[]; error?: string };
    if (data.ok && data.rows) setRows(data.rows);
    else setError(data.error ?? "No se pudo cargar la lista.");
  }, [authorizedFetch]);

  useEffect(() => {
    const start = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(start);
  }, [load]);

  const pending = rows?.filter((row) => row.state === "pending") ?? [];
  const sentCount = rows?.filter((row) => row.state === "sent").length ?? 0;
  const failedCount = pending.filter((row) => row.error).length;

  async function send() {
    if (!pending.length) return;
    const ok = window.confirm(
      `Se enviará «Retomar compra» por WhatsApp a ${pending.length} ${pending.length === 1 ? "chat" : "chats"}. Cada envío es una plantilla de marketing con costo. ¿Continuar?`,
    );
    if (!ok) return;
    setSending(true);
    setError("");
    setNote("");
    try {
      const res = await authorizedFetch("/api/admin/automations/resume-purchase", { method: "POST" });
      const data = (await res.json()) as {
        ok: boolean;
        sent?: number;
        failed?: number;
        rows?: ResumePurchaseRow[];
        error?: string;
      };
      if (!data.ok) {
        setError(data.error ?? "No se pudo enviar.");
        return;
      }
      if (data.rows) setRows(data.rows);
      setNote(
        `${data.sent ?? 0} ${data.sent === 1 ? "enviado" : "enviados"}${
          data.failed ? ` · ${data.failed} con fallo (revisa que la plantilla esté aprobada en Meta)` : ""
        }`,
      );
    } finally {
      setSending(false);
    }
  }

  const preview = RESUME_PURCHASE_TEMPLATES.named.body.replace("{{1}}", "Sara");

  return (
    <section className="ventas-row">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[15px] font-medium">Retomar compra · WhatsApp</p>
            <span className="rounded-full bg-[var(--admin-field)] px-2 py-0.5 text-[11px] text-[var(--admin-muted)]">
              Una vez por chat
            </span>
          </div>
          <p className="mt-1 max-w-2xl text-[13px] text-[var(--admin-muted)]">
            Chats de Ventas que dieron talla, color o forma de pago y no compraron. Si el nombre del chat es un emoji o
            no es un nombre, sale «Hola, soy Lina…» sin nombre.
          </p>
          <p className="mt-2 max-w-2xl whitespace-pre-line text-[13px] leading-5">{preview}</p>
          <p className="mt-2 text-[11px] uppercase tracking-[0.08em] text-[var(--admin-muted)]">
            {rows
              ? `${pending.length} pendientes · ${sentCount} enviados${failedCount ? ` · ${failedCount} con fallo` : ""}`
              : "Cargando lista…"}
          </p>
        </div>
      </div>

      {error ? <p className="mt-2 text-[13px] text-[var(--admin-danger)]">{error}</p> : null}
      {note ? <p className="mt-2 text-[13px] text-[var(--admin-ok)]">{note}</p> : null}

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={sending || !pending.length}
          onClick={() => void send()}
          className="admin-cta auto-cta disabled:opacity-40"
        >
          {sending ? "Enviando…" : pending.length ? `Enviar a ${pending.length}` : "Nada pendiente"}
        </button>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          className="h-9 rounded-full bg-[var(--admin-field)] px-4 text-[12px]"
        >
          {open ? "Ocultar lista" : "Ver lista"}
        </button>
      </div>

      {open && rows ? (
        <ul className="admin-sheet mt-3 divide-y divide-[var(--admin-line)]">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 sm:px-5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px]">
                  <span className="font-medium">{row.name}</span>{" "}
                  <span className="text-[var(--admin-muted)]">· {row.greet ? `«Hola ${row.greet}»` : "«Hola» sin nombre"}</span>
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--admin-muted)]">
                  {row.reason}
                  {row.sentAt ? ` · ${formatWhen(row.sentAt)}` : ""}
                  {row.error ? ` · ${row.error}` : ""}
                </p>
              </div>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${STATE_TONE[row.state]}`}>
                {row.error && row.state === "pending" ? "Falló" : STATE_LABEL[row.state]}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
