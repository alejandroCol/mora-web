"use client";

const WAIT_FOR_MS = 60_000;

/** La transacción sigue viva: reintentar la misma, no crear otro pedido. */
export class SistecreditoStillOpening extends Error {
  constructor() {
    super(
      "Sistecrédito está tardando en abrir. Tu pedido quedó apartado: toca Continuar otra vez en un momento.",
    );
    this.name = "SistecreditoStillOpening";
  }
}

/**
 * URL de un solo uso de Sistecrédito. Si el `create` no la trajo, la sigue pidiendo; cada
 * llamada al servidor espera hasta ~20 s.
 */
export async function sistecreditoRedirect(reference: string, ready?: string) {
  if (ready) return ready;
  const deadline = Date.now() + WAIT_FOR_MS;
  while (Date.now() < deadline) {
    const res = await fetch("/api/sistecredito/redirect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reference }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      redirectUrl?: string;
      approved?: boolean;
    };
    if (!data.ok) throw new Error(data.error ?? "Sistecrédito no respondió.");
    if (data.redirectUrl) return data.redirectUrl;
    if (data.approved) return `/pago?ref=${encodeURIComponent(reference)}`;
  }
  throw new SistecreditoStillOpening();
}
