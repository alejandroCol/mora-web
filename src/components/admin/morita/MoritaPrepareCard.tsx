"use client";

import { useCallback, useEffect, useState } from "react";
import type { MoritaChatRow, MoritaPrepared } from "@/commerce/morita";
import { RESUME_PURCHASE_TEMPLATES } from "@/commerce/resumePurchase";
import { formatWhen } from "@/crm/labels";
import { useAdminAuth } from "../AdminAuth";

const STATE_LABEL: Record<MoritaChatRow["state"], string> = {
  pending: "Listo",
  sent: "Enviado",
  sold: "Ya compró",
  recent: "Escribió hoy",
  missing: "Sin chat",
};
const HEAT = ["", "Tibio", "Caliente", "Muy caliente"];

type Reply = { ok: boolean; error?: string; prepared?: MoritaPrepared | null; sent?: number; failed?: number };

/** «Morita, preparar chats»: Morita lista los chats calientes y el botón envía «Retomar compra» a todos. */
export function MoritaPrepareCard() {
  const { authorizedFetch } = useAdminAuth();
  const [prepared, setPrepared] = useState<MoritaPrepared | null>(null);
  const [busy, setBusy] = useState<"prepare" | "send" | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  const call = useCallback(
    async (init?: RequestInit): Promise<Reply> => {
      const res = await authorizedFetch("/api/admin/morita/chats", init);
      return (await res.json()) as Reply;
    },
    [authorizedFetch],
  );

  useEffect(() => {
    const start = window.setTimeout(() => {
      void call().then((data) => {
        if (data.ok) setPrepared(data.prepared ?? null);
      });
    }, 0);
    return () => window.clearTimeout(start);
  }, [call]);

  async function run(action: "prepare" | "send") {
    setBusy(action);
    setError("");
    setNote("");
    try {
      const data = await call({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!data.ok) {
        setError(data.error ?? "Morita no pudo hacerlo.");
        return;
      }
      setPrepared(data.prepared ?? null);
      if (action === "send") {
        setNote(`${data.sent ?? 0} enviados${data.failed ? ` · ${data.failed} con fallo` : ""}`);
      } else if (!data.prepared?.rows.length) {
        setNote("No hay chats calientes por ahora.");
      }
    } finally {
      setBusy(null);
    }
  }

  const rows = prepared?.rows ?? [];
  const pending = rows.filter((row) => row.state === "pending");

  function send() {
    const ok = window.confirm(
      `Se enviará «Retomar compra» por WhatsApp a ${pending.length} ${pending.length === 1 ? "chat" : "chats"}. Cada envío es una plantilla de marketing con costo. ¿Continuar?`,
    );
    if (ok) void run("send");
  }

  return (
    <section className="ventas-row">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-[15px] font-medium">Morita · preparar chats</p>
          <span className="rounded-full bg-[var(--admin-field)] px-2 py-0.5 text-[11px] text-[var(--admin-muted)]">
            No envía hasta que lo confirmes
          </span>
        </div>
        <p className="mt-1 max-w-2xl text-[13px] text-[var(--admin-muted)]">
          Morita revisa el CRM y lista los chats calientes de Ventas (de los últimos 3 días que ya recibieron el formulario de datos, hablaron del medidor o dijeron que van a pagar; fuera de la ventana de 24 h, sin
          comprar y que no hayan recibido la plantilla). Revisa la lista y envía a todos con un clic.
        </p>
        <p className="mt-2 max-w-2xl whitespace-pre-line text-[13px] leading-5">
          {RESUME_PURCHASE_TEMPLATES.named.body.replace("{{1}}", "Sara")}
        </p>
        {prepared ? (
          <p className="mt-2 text-[11px] uppercase tracking-[0.08em] text-[var(--admin-muted)]">
            {pending.length} listos · preparada {formatWhen(prepared.preparedAt)}
            {prepared.source === "rules" ? " · solo reglas (sin IA)" : ""}
          </p>
        ) : null}
      </div>

      {error ? <p className="mt-2 text-[13px] text-[var(--admin-danger)]">{error}</p> : null}
      {note ? <p className="mt-2 text-[13px] text-[var(--admin-ok)]">{note}</p> : null}

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void run("prepare")}
          className="h-9 rounded-full bg-[var(--admin-field)] px-4 text-[12px] disabled:opacity-40"
        >
          {busy === "prepare" ? "Morita está revisando…" : "Morita, preparar chats"}
        </button>
        <button
          type="button"
          disabled={busy !== null || !pending.length}
          onClick={send}
          className="admin-cta auto-cta disabled:opacity-40"
        >
          {busy === "send" ? "Enviando…" : pending.length ? `Enviar a ${pending.length}` : "Nada listo para enviar"}
        </button>
      </div>

      {rows.length ? (
        <ul className="admin-sheet mt-3 divide-y divide-[var(--admin-line)]">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 sm:px-5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px]">
                  <span className="font-medium">{row.name}</span>{" "}
                  <span className="text-[var(--admin-muted)]">
                    · {HEAT[row.heat]} · {row.greet ? `«Hola ${row.greet}»` : "«Hola» sin nombre"}
                  </span>
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--admin-muted)]">
                  {row.reason}
                  {row.sentAt ? ` · ${formatWhen(row.sentAt)}` : ""}
                  {row.error ? ` · ${row.error}` : ""}
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-[var(--admin-field)] px-2 py-0.5 text-[11px] text-[var(--admin-muted)]">
                {row.error && row.state === "pending" ? "Falló" : STATE_LABEL[row.state]}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
