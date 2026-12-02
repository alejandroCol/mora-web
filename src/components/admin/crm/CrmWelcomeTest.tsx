"use client";

import { useEffect, useState } from "react";
import { useAdminAuth } from "../AdminAuth";
import {
  WELCOME_MAX_LENGTH,
  WELCOME_VARIANTS,
  type WelcomeTestConfig,
  type WelcomeTestReport,
  type WelcomeVariant,
} from "@/crm/welcomeTest";

type Payload = { ok?: boolean; error?: string; config?: WelcomeTestConfig; report?: WelcomeTestReport | null };

const LETTER: Record<WelcomeVariant, string> = { a: "A", b: "B" };

function percent(rate: number) {
  return `${Math.round(rate * 100)} %`;
}

function verdictText(report: WelcomeTestReport) {
  const { verdict } = report;
  switch (verdict.kind) {
    case "empty":
      return "Aún no entra ningún chat nuevo en esta ronda.";
    case "collecting":
      return `Faltan ${verdict.needed} chats nuevos para comparar.`;
    case "tie":
      return "Sin diferencia clara todavía. Deja que sigan entrando chats.";
    case "winner":
      return `Gana ${LETTER[verdict.variant]}: responden ${Math.round(verdict.lift * 100)} puntos más (95 % de confianza).`;
  }
}

/** Prueba A/B de la primera respuesta de WhatsApp. Solo founder y super admin. */
export function CrmWelcomeTest() {
  const { authorizedFetch, can } = useAdminAuth();
  const allowed = can("growth");
  const [enabled, setEnabled] = useState(false);
  const [texts, setTexts] = useState<Record<WelcomeVariant, string>>({ a: "", b: "" });
  const [saved, setSaved] = useState<WelcomeTestConfig | null>(null);
  const [report, setReport] = useState<WelcomeTestReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  function apply(data: Payload) {
    if (!data.config) return;
    setSaved(data.config);
    setEnabled(data.config.enabled);
    setTexts({ a: data.config.a, b: data.config.b });
    setReport(data.report ?? null);
  }

  useEffect(() => {
    if (!allowed) return;
    void authorizedFetch("/api/admin/crm/welcome-test")
      .then((res) => res.json() as Promise<Payload>)
      .then(apply)
      .catch(() => setMessage("No se pudo leer la prueba A/B."));
  }, [allowed, authorizedFetch]);

  if (!allowed) return null;

  const restarts = Boolean(saved?.run) && (texts.a.trim() !== saved?.a || texts.b.trim() !== saved?.b);

  async function save() {
    setBusy(true);
    setMessage("");
    try {
      const res = await authorizedFetch("/api/admin/crm/welcome-test", {
        method: "PUT",
        body: JSON.stringify({ enabled, a: texts.a, b: texts.b }),
      });
      const data = (await res.json()) as Payload;
      if (!data.ok) throw new Error(data.error ?? "No se pudo guardar.");
      apply(data);
      setMessage(data.config?.enabled ? "Prueba encendida." : "Prueba apagada.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudo guardar.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-5 rounded-2xl bg-white/6 p-3">
      <label className="flex items-center gap-3 text-[13px]">
        <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
        Prueba A/B · mitad de los chats nuevos recibe A y la otra mitad B
      </label>
      <p className="mt-1 text-[12px] leading-5 text-white/40">
        Encendida, reemplaza el texto de arriba. Apagarla la pausa; cambiar un texto empieza una ronda nueva.
      </p>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {WELCOME_VARIANTS.map((variant) => (
          <label key={variant} className="block">
            <span className="text-[12px] text-white/55">Mensaje {LETTER[variant]}</span>
            <textarea
              value={texts[variant]}
              rows={4}
              maxLength={WELCOME_MAX_LENGTH}
              onChange={(event) => setTexts((current) => ({ ...current, [variant]: event.target.value }))}
              className="mt-1 w-full rounded-2xl bg-white/8 p-3 text-[13px] outline-none"
            />
          </label>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => void save()}
          className="h-10 rounded-full bg-[#1d1d1f] px-4 text-[12px] text-white disabled:opacity-40"
        >
          {busy ? "Guardando…" : "Guardar prueba"}
        </button>
        {restarts ? <p className="text-[12px] text-white/45">Al guardar, los resultados empiezan de cero.</p> : null}
        {message ? <p className="text-[12px] text-white/45">{message}</p> : null}
      </div>

      {report ? (
        <div className="mt-4">
          <table className="w-full text-left text-[12px]">
            <thead className="text-white/40">
              <tr>
                <th className="py-1 font-normal">Variante</th>
                <th className="py-1 font-normal">Chats</th>
                <th className="py-1 font-normal">Respondieron</th>
                <th className="py-1 font-normal">Ventas</th>
              </tr>
            </thead>
            <tbody>
              {WELCOME_VARIANTS.map((variant) => {
                const stats = report.variants[variant];
                return (
                  <tr key={variant} className="border-t border-white/8">
                    <td className="py-1.5">{LETTER[variant]}</td>
                    <td className="py-1.5">{stats.chats}</td>
                    <td className="py-1.5">
                      {stats.replied} · {percent(stats.replyRate)}
                    </td>
                    <td className="py-1.5">
                      {stats.sold} · {percent(stats.soldRate)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-2 text-[12px] text-white/55">{verdictText(report)}</p>
          <p className="mt-1 text-[11px] text-white/35">
            Ronda desde {new Date(report.startedAt).toLocaleDateString("es-CO", { day: "numeric", month: "short" })}.
            «Respondieron» = escribió después del mensaje automático.
          </p>
        </div>
      ) : null}
    </div>
  );
}
