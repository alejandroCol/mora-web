"use client";

import { useEffect, useRef, useState } from "react";
import type { FirestoreError, Unsubscribe } from "firebase/firestore";
import { liveFailureMessage, type LiveStatus } from "@/crm/live";

/** Primer reintento a los 4 s; luego se dobla hasta 2 min. Al volver la red o la pestaña, de una. */
const RETRY_BASE_MS = 4000;
const RETRY_MAX_MS = 120_000;

export type LiveHealth = {
  status: LiveStatus;
  /** Texto para el equipo cuando `status` es `error`. */
  failure: string;
};

export type LiveContext = {
  key: string;
  epoch: number;
  /** Primer aviso de esta suscripción (también tras un reintento o un refresco forzado). */
  first: boolean;
};

const IDLE: LiveHealth = { status: "connecting", failure: "" };

/** Estado sellado con la suscripción que lo produjo: uno viejo no se muestra para una nueva. */
type StampedHealth = LiveHealth & { key: string | null; epoch: number };

/**
 * Mantiene viva una escucha de Firestore mientras haya `key`. Si la escucha se cae
 * (permisos, sesión, red rara), la vuelve a abrir sola con espera creciente y avisa por
 * `status` para que la pantalla lo diga y, si hace falta, se use la API de respaldo.
 * Subir `epoch` cierra la escucha y la abre de nuevo desde cero: así «tirar para
 * actualizar» trae una foto fresca del servidor.
 */
export function useLiveSource<T extends { fromCache: boolean }>(params: {
  key: string | null;
  epoch: number;
  subscribe: (key: string, onData: (value: T) => void, onError: (error: FirestoreError) => void) => Unsubscribe;
  onData: (value: T, context: LiveContext) => void;
}): LiveHealth {
  const { key, epoch } = params;
  // Siempre la última versión de los callbacks, sin reabrir la escucha en cada render.
  const subscribeRef = useRef(params.subscribe);
  const onDataRef = useRef(params.onData);
  useEffect(() => {
    subscribeRef.current = params.subscribe;
    onDataRef.current = params.onData;
  });
  const [health, setHealth] = useState<StampedHealth>({ ...IDLE, key: null, epoch: -1 });

  useEffect(() => {
    if (!key) return;
    let unsubscribe: Unsubscribe | null = null;
    let retry: number | null = null;
    let attempt = 0;
    let disposed = false;

    const stop = () => {
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
    };

    const failed = (error: FirestoreError) => {
      if (disposed) return;
      stop();
      const delay = Math.min(RETRY_BASE_MS * 2 ** attempt, RETRY_MAX_MS);
      attempt += 1;
      console.warn(`[crm live] ${key}: ${error.code ?? "error"} · reintento en ${Math.round(delay / 1000)} s`, error.message);
      setHealth({ key, epoch, status: "error", failure: liveFailureMessage(error) });
      retry = window.setTimeout(start, delay);
    };

    const start = () => {
      if (disposed) return;
      retry = null;
      stop();
      let first = true;
      let seenServer = false;
      try {
        unsubscribe = subscribeRef.current(
          key,
          (value) => {
            if (disposed) return;
            attempt = 0;
            if (!value.fromCache) seenServer = true;
            // La primera foto suele salir de la memoria local antes que la del servidor: eso es
            // «conectando», no «sin conexión» (sin red de verdad, el aviso sale por navigator.onLine).
            const status: LiveStatus = !value.fromCache ? "live" : seenServer ? "offline" : "connecting";
            setHealth((current) =>
              current.key === key && current.epoch === epoch && current.status === status && !current.failure
                ? current
                : { key, epoch, status, failure: "" },
            );
            const context = { key, epoch, first };
            first = false;
            onDataRef.current(value, context);
          },
          failed,
        );
      } catch (error) {
        failed({ code: "unknown", message: String(error), name: "FirestoreError" } as FirestoreError);
      }
    };

    // Con red de vuelta o pestaña visible no se espera el temporizador: se reintenta ya.
    const wake = () => {
      if (disposed || retry === null) return;
      window.clearTimeout(retry);
      start();
    };
    const onVisible = () => {
      if (!document.hidden) wake();
    };
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", onVisible);
    start();

    return () => {
      disposed = true;
      stop();
      if (retry !== null) window.clearTimeout(retry);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [key, epoch]);

  return key && health.key === key && health.epoch === epoch ? health : IDLE;
}
