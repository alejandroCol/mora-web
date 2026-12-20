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
  recent: "Muy reciente",
  missing: "Sin chat",
};
const HEAT = ["", "Tibio", "Caliente", "Muy caliente"];

type Reply = { ok: boolean; error?: string; prepared?: MoritaPrepared | null; sent?: number; failed?: number };

/** «Morita, preparar chats»: Morita lista los chats calientes y el botón envía «Retomar compra» a todos. */
export function MoritaPrepareCard() {
  const { authorizedFetch } = useAdminAuth();
  const [prepared, setPrepared] = useState<MoritaPrepared | null>(null);
  const [busy, setBusy] = useState<"prepare" | "template" | "text" | null>(null);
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

  async function run(action: "prepare" | "template" | "text") {
    setBusy(action);
    setError("");
    setNote("");
    try {
      const data = await call({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "prepare" ? { action } : { action: "send", mode: action }),
      });
      if (!data.ok) {
        setError(data.error ?? "Morita no pudo hacerlo.");
        return;
      }
      setPrepared(data.prepared ?? null);
      if (action !== "prepare") {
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
  const templates = pending.filter((row) => row.mode === "template");
  const texts = pending.filter((row) => row.mode === "text");

  function send(mode: "template" | "text", count: number) {
    const ok = window.confirm(
      mode === "template"
        ? `Se enviará la plantilla «Retomar compra» a ${count} ${count === 1 ? "chat" : "chats"} fuera de las 24 h. Cada envío es una plantilla de marketing con costo. ¿Continuar?`
        : `Se enviará el mensaje a ${count} ${count === 1 ? "chat" : "chats"} dentro de las 24 h (mensaje normal, sin plantilla). ¿Continuar?`,
    );
    if (ok) void run(mode);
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
          Chats de Ventas de los últimos 3 días con formulario de datos, charla de medidor o intención de pagar, sin
          comprar. Pasadas 24 h va la plantilla; dentro de 24 h, el mismo texto como mensaje normal (solo si Mora
          escribió de último).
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
          disabled={busy !== null || !templates.length}
          onClick={() => send("template", templates.length)}
          className="admin-cta auto-cta disabled:opacity-40"
        >
          {busy === "template" ? "Enviando…" : `Plantilla a ${templates.length}`}
        </button>
        <button
          type="button"
          disabled={busy !== null || !texts.length}
          onClick={() => send("text", texts.length)}
          className="admin-cta auto-cta disabled:opacity-40"
        >
          {busy === "text" ? "Enviando…" : `Mensaje a ${texts.length}`}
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
                    · {HEAT[row.heat]} · {row.mode === "text" ? "Mensaje" : "Plantilla"} · {row.greet ? `«Hola ${row.greet}»` : "«Hola» sin nombre"}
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
