import { getFirebaseApp, isLocalHost } from "@/lib/firebase";

/** Un evento suelto a Firebase Analytics. Nunca rompe: si Analytics no está, no pasa nada. */
export function gaEvent(name: string, params: Record<string, unknown> = {}) {
  if (typeof window === "undefined" || isLocalHost()) return;
  void import("firebase/analytics")
    .then(async ({ getAnalytics, isSupported, logEvent }) => {
      if (!(await isSupported())) return;
      logEvent(getAnalytics(getFirebaseApp()), name, params);
    })
    .catch(() => undefined);
}

/** `exception` con lo que pasó de verdad. GA4 corta los textos en 100 caracteres. */
export function gaException(where: string, error: unknown, fatal = false) {
  const err = error instanceof Error ? error : new Error(String(error));
  const digest = (err as Error & { digest?: string }).digest;
  const text = digest ? `digest ${digest}` : `${err.name}: ${err.message}`;
  gaEvent("exception", {
    description: `${where} · ${text}`.slice(0, 100),
    fatal,
  });
}
