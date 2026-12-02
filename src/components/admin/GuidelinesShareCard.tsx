"use client";

import Link from "next/link";
import { useState } from "react";
import { isPrivilegedRole } from "@/commerce/roles";
import { useAdminAuth } from "./AdminAuth";

type ShareResponse = { ok?: boolean; url?: string; error?: string };

export function GuidelinesShareCard() {
  const { authorizedFetch, me } = useAdminAuth();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  if (!me || !isPrivilegedRole(me.role)) return null;

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setNote("Link copiado.");
    } catch {
      setNote("Cópialo desde aquí.");
    }
  }

  async function share() {
    setBusy(true);
    setNote("");
    try {
      const res = await authorizedFetch("/api/admin/guidelines/share", { method: "POST" });
      const data = (await res.json()) as ShareResponse;
      if (!data.url) throw new Error(data.error || "No se pudo crear el link.");
      setUrl(data.url);
      if (typeof navigator.share === "function" && window.matchMedia("(pointer: coarse)").matches) {
        try {
          await navigator.share({ title: "Guía para creadores · Mora Ring", url: data.url });
          setNote("Link listo.");
          return;
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") {
            setNote("Link listo.");
            return;
          }
        }
      }
      await copy(data.url);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "No se pudo crear el link.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-6 rounded-[18px] bg-white p-4 shadow-[0_0_0_1px_rgba(0,0,0,0.06)] sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[1.15rem] tracking-[-0.03em]">Guía para creadores</h2>
          <p className="mt-0.5 text-[14px] text-[#6e6e73]">
            El link abre la guía sin cuenta. Dura 180 días.
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            href="/guidelines"
            target="_blank"
            className="inline-flex h-10 items-center rounded-full bg-white px-4 text-[14px] shadow-[0_0_0_1px_rgba(0,0,0,0.08)]"
          >
            Abrir guía
          </Link>
          <button
            type="button"
            onClick={() => void share()}
            disabled={busy}
            className="h-10 rounded-full bg-[#1d1d1f] px-4 text-[14px] text-white disabled:opacity-60"
          >
            {busy ? "Creando…" : "Compartir con link"}
          </button>
        </div>
      </div>
      {url ? (
        <div className="mt-4 flex items-center gap-2">
          <input
            readOnly
            value={url}
            onFocus={(event) => event.currentTarget.select()}
            className="h-10 min-w-0 flex-1 rounded-full bg-[#f5f5f7] px-4 text-[14px] outline-none"
          />
          <button
            type="button"
            onClick={() => void copy(url)}
            className="h-10 shrink-0 rounded-full bg-white px-4 text-[14px] shadow-[0_0_0_1px_rgba(0,0,0,0.08)]"
          >
            Copiar
          </button>
        </div>
      ) : null}
      {note ? <p className="mt-2 text-[13px] text-[#6e6e73]">{note}</p> : null}
    </section>
  );
}
