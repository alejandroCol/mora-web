"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { MoritaChatReply, MoritaMessage } from "@/commerce/morita";
import { useAdminAuth } from "../AdminAuth";
import { MoritaOrderCard } from "./MoritaOrderCard";

type Chat = { id: string; title: string; at: number; messages: MoritaMessage[] };

const STORE = "morita-chats-v1";
const SUGGESTIONS = ["¿Cuánto vendimos esta semana?", "Ventas por modelo este mes", "¿Cuántos carritos abandonados hay hoy?"];

/** Lo que se guarda en el navegador: las tarjetas van sin cédula, teléfono ni dirección. */
function storable(chats: Chat[]): Chat[] {
  return chats.slice(0, 40).map((chat) => ({
    ...chat,
    messages: chat.messages.map((message) =>
      message.orders
        ? { ...message, orders: message.orders.map((order) => ({ ...order, document: undefined, phone: undefined, address: undefined })) }
        : message,
    ),
  }));
}

function newChat(): Chat {
  return { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, title: "Chat nuevo", at: Date.now(), messages: [] };
}

/** Chat con Morita, estilo asistente: conversaciones a un lado, composer abajo. Solo lectura. */
export function MoritaChat() {
  const { authorizedFetch } = useAdminAuth();
  const [chats, setChats] = useState<Chat[]>([]);
  const [activeId, setActiveId] = useState("");
  const [ready, setReady] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  // Las conversaciones viven solo en este navegador (no se guardan en el servidor).
  useEffect(() => {
    const start = window.setTimeout(() => {
      let saved: Chat[] = [];
      try {
        saved = JSON.parse(window.localStorage.getItem(STORE) ?? "[]") as Chat[];
      } catch {
        saved = [];
      }
      if (!saved.length) saved = [newChat()];
      setChats(saved);
      setActiveId(saved[0].id);
      setReady(true);
    }, 0);
    return () => window.clearTimeout(start);
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      window.localStorage.setItem(STORE, JSON.stringify(storable(chats)));
    } catch {
      /* sin espacio: la conversación sigue en pantalla */
    }
  }, [chats, ready]);

  const active = useMemo(() => chats.find((c) => c.id === activeId) ?? chats[0], [chats, activeId]);

  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [active?.messages.length, busy]);

  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  const create = useCallback(() => {
    const empty = chats.find((c) => !c.messages.length);
    if (empty) {
      setActiveId(empty.id);
    } else {
      const chat = newChat();
      setChats((all) => [chat, ...all]);
      setActiveId(chat.id);
    }
    setDrawer(false);
    setError("");
    field.current?.focus();
  }, [chats]);

  function remove(id: string) {
    const rest = chats.filter((c) => c.id !== id);
    const next = rest.length ? rest : [newChat()];
    setChats(next);
    if (id === activeId) setActiveId(next[0].id);
  }

  async function ask(question: string) {
    const content = question.trim();
    if (!content || busy || !active) return;
    const id = active.id;
    const history: MoritaMessage[] = [...active.messages, { role: "user", content }];
    const patch = (messages: MoritaMessage[]) =>
      setChats((all) =>
        all.map((c) =>
          c.id === id
            ? { ...c, messages, at: Date.now(), title: c.messages.length ? c.title : content.slice(0, 40) }
            : c,
        ),
      );
    patch(history);
    setText("");
    setError("");
    setBusy(true);
    try {
      const res = await authorizedFetch("/api/admin/morita/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history.map(({ role, content }) => ({ role, content })) }),
      });
      const data = (await res.json()) as MoritaChatReply;
      if (!data.ok) throw new Error(data.error || "Morita no pudo responder.");
      patch([...history, { role: "assistant", content: data.reply, orders: data.orders }]);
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

  function onKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void ask(text);
    }
  }

  const list = (
    <nav className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto" aria-label="Conversaciones">
      {chats.map((c) => (
        <div
          key={c.id}
          className={`group flex items-center rounded-xl ${c.id === active?.id ? "bg-black/[0.07]" : "hover:bg-black/[0.04]"}`}
        >
          <button
            type="button"
            onClick={() => {
              setActiveId(c.id);
              setDrawer(false);
              setError("");
            }}
            className="min-w-0 flex-1 truncate px-3 py-2.5 text-left text-[14px]"
          >
            {c.title}
          </button>
          <button
            type="button"
            onClick={() => remove(c.id)}
            aria-label="Borrar conversación"
            className="mr-1 grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--admin-muted)] opacity-60 hover:bg-black/[0.06] lg:opacity-0 lg:group-hover:opacity-100"
          >
            ×
          </button>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="relative -mx-1 flex h-[calc(100dvh-10rem)] min-h-[420px] overflow-hidden rounded-2xl bg-white lg:mx-0 lg:h-[calc(100dvh-6rem)]">
      {/* Lista de conversaciones: columna fija en escritorio, cajón en móvil. */}
      <aside className="hidden w-64 shrink-0 flex-col gap-3 border-r border-black/10 p-3 lg:flex">
        <button
          type="button"
          onClick={create}
          className="h-10 rounded-xl border border-black/15 text-[14px] font-medium hover:bg-black/[0.04]"
        >
          + Chat nuevo
        </button>
        {list}
      </aside>

      {drawer ? (
        <div className="absolute inset-0 z-20 flex lg:hidden">
          <div className="flex w-[78%] max-w-xs flex-col gap-3 bg-white p-3 shadow-xl">
            <button type="button" onClick={create} className="h-11 rounded-xl border border-black/15 text-[14px] font-medium">
              + Chat nuevo
            </button>
            {list}
          </div>
          <button type="button" className="flex-1 bg-black/30" aria-label="Cerrar" onClick={() => setDrawer(false)} />
        </div>
      ) : null}

      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b border-black/10 px-3 py-2 lg:hidden">
          <button
            type="button"
            onClick={() => setDrawer(true)}
            aria-label="Conversaciones"
            className="grid h-10 w-10 place-items-center rounded-full hover:bg-black/[0.05]"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
              <path d="M4 7h16M4 12h16M4 17h10" strokeLinecap="round" />
            </svg>
          </button>
          <p className="min-w-0 flex-1 truncate text-[15px] font-medium">{active?.title ?? "Morita"}</p>
          <button
            type="button"
            onClick={create}
            aria-label="Chat nuevo"
            className="grid h-10 w-10 place-items-center rounded-full text-xl hover:bg-black/[0.05]"
          >
            +
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-4 py-5">
          {active && !active.messages.length ? (
            <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center gap-5 text-center">
              <h1 className="font-display text-4xl tracking-[-0.05em]">Morita</h1>
              <div className="flex flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void ask(s)}
                    className="rounded-full border border-black/15 px-4 py-2 text-[13px] hover:bg-black/[0.04]"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto flex max-w-2xl flex-col gap-4">
              {active?.messages.map((m, i) => (
                <Fragment key={i}>
                  <div
                    className={`whitespace-pre-wrap text-[15px] leading-6 ${
                      m.role === "user"
                        ? "max-w-[85%] self-end rounded-3xl bg-black/[0.06] px-4 py-2.5"
                        : "self-start"
                    }`}
                  >
                    {m.content.replace(/\*\*/g, "")}
                  </div>
                  {m.orders?.map((order) => <MoritaOrderCard key={order.id} order={order} />)}
                </Fragment>
              ))}
              {busy ? <p className="text-[14px] text-[var(--admin-muted)]">Consultando…</p> : null}
              {error ? <p className="text-[13px] text-[var(--admin-danger)]">{error}</p> : null}
              <div ref={end} />
            </div>
          )}
        </div>

        <form onSubmit={submit} className="px-3 pb-3 pt-1">
          <div className="mx-auto flex max-w-2xl items-end gap-2 rounded-3xl border border-black/20 bg-white py-2 pl-4 pr-2 shadow-sm focus-within:border-black/50">
            <textarea
              ref={field}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKey}
              rows={1}
              maxLength={800}
              placeholder="Pregúntale a Morita"
              className="max-h-40 min-h-[28px] flex-1 resize-none bg-transparent py-1.5 text-[16px] leading-6 text-black outline-none placeholder:text-black/40"
            />
            <button
              type="submit"
              disabled={busy || !text.trim()}
              aria-label="Enviar"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-black text-white disabled:opacity-25"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
                <path d="M12 19V5m0 0-6 6m6-6 6 6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
