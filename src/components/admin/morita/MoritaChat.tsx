"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { MoritaMessage } from "@/commerce/morita";
import { useAdminAuth } from "../AdminAuth";

const SUGGESTIONS = [
  "¿Cuánto vendimos esta semana?",
  "Ventas por modelo este mes",
  "¿Cuántos chats interesados hay sin comprar?",
  "¿Cuántos carritos abandonados hay hoy?",
];

/** Chat con Morita: pregunta sobre ventas y datos del sistema. Solo lectura. */
export function MoritaChat() {
  const { authorizedFetch } = useAdminAuth();
  const [messages, setMessages] = useState<MoritaMessage[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, busy]);

  async function ask(question: string) {
    const content = question.trim();
    if (!content || busy) return;
    const next: MoritaMessage[] = [...messages, { role: "user", content }];
    setMessages(next);
    setText("");
    setError("");
    setBusy(true);
    try {
      const res = await authorizedFetch("/api/admin/morita/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next }),
      });
      const data = (await res.json()) as { ok: boolean; reply?: string; error?: string };
      if (!data.ok || !data.reply) throw new Error(data.error || "Morita no pudo responder.");
      setMessages([...next, { role: "assistant", content: data.reply }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Morita no pudo responder.");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void ask(text);
  }

  return (
    <div className="mx-auto flex min-h-[70vh] max-w-3xl flex-col gap-4">
      <header>
        <p className="text-[11px] uppercase tracking-[0.16em] text-[var(--admin-muted)]">Alcance</p>
        <h1 className="mt-1 font-display text-4xl tracking-[-0.05em]">Morita.</h1>
        <p className="mt-2 max-w-xl text-sm leading-6 text-[var(--admin-muted)]">
          Pregúntale por tus ventas o por los datos del sistema. Solo lee; no cambia ni envía nada. Para mandar
          mensajes a chats calientes usa «Morita · preparar chats» en Automatizaciones.
        </p>
      </header>

      <div className="flex flex-1 flex-col gap-3">
        {!messages.length ? (
          <div className="flex flex-wrap gap-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void ask(s)}
                className="rounded-full bg-[var(--admin-field)] px-4 py-2 text-[13px]"
              >
                {s}
              </button>
            ))}
          </div>
        ) : null}

        {messages.map((m, i) => (
          <div
            key={i}
            className={`max-w-[88%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-[14px] leading-6 ${
              m.role === "user" ? "self-end bg-[var(--admin-field)]" : "self-start admin-sheet"
            }`}
          >
            {m.content}
          </div>
        ))}
        {busy ? <p className="text-[13px] text-[var(--admin-muted)]">Morita está consultando…</p> : null}
        {error ? <p className="text-[13px] text-[var(--admin-danger)]">{error}</p> : null}
        <div ref={end} />
      </div>

      <form onSubmit={submit} className="sticky bottom-3 flex gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Pregúntale a Morita…"
          maxLength={800}
          className="h-11 min-w-0 flex-1 rounded-full bg-[var(--admin-field)] px-5 text-[14px] outline-none"
        />
        <button type="submit" disabled={busy || !text.trim()} className="admin-cta disabled:opacity-40">
          Enviar
        </button>
      </form>
    </div>
  );
}
