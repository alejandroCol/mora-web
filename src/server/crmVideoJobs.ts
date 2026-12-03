import { adminDb } from "@/lib/firebaseAdmin";

/**
 * Envío de un video o documento subido por partes, con el resultado en Firestore: si Safari pasa a segundo plano
 * mientras se convierte o se envía, iOS corta la conexión («Load failed») aunque el servidor termine.
 * Al volver, el navegador lo consulta con `videoJobStatus`.
 */
type Result = Record<string, unknown>;
type Job = { status: "working" | "done" | "error"; result?: Result; error?: string; at: number };

function jobRef(id: string) {
  return adminDb().collection("crmVideoJobs").doc(id);
}

function reply(job: Job | undefined) {
  if (!job) return Response.json({ ok: false, error: "No encontré ese archivo. Vuelve a subirlo." }, { status: 404 });
  if (job.status === "done") return Response.json({ ok: true, ...job.result });
  if (job.status === "error") return Response.json({ ok: false, error: job.error }, { status: 400 });
  return Response.json({ ok: true, pending: true }, { status: 202 });
}

/** Corre `work` una sola vez por subida; otro POST con el mismo id recibe el estado en vez de repetirla. */
export async function runVideoJob(id: string, work: () => Promise<Result>) {
  const ref = jobRef(id);
  const claimed = await ref.create({ status: "working", at: Date.now() } satisfies Job).then(
    () => true,
    () => false,
  );
  if (!claimed) return reply((await ref.get()).data() as Job | undefined);
  try {
    const result = await work();
    await ref.set({ status: "done", result, at: Date.now() } satisfies Job);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "No se pudo enviar el archivo.";
    await ref.set({ status: "error", error: message, at: Date.now() } satisfies Job).catch(() => undefined);
    throw error;
  }
}

export async function videoJobStatus(id: string) {
  return reply((await jobRef(id).get()).data() as Job | undefined);
}
