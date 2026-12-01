import { awaitSistecreditoRedirect } from "@/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * El medio de pago entrega la URL unos segundos después del `create`. El checkout llama aquí
 * mientras tanto; cada llamada espera hasta ~20 s.
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { reference?: string };
    const reference = body.reference?.trim() ?? "";
    if (!/^SC_[A-Z0-9_]{6,57}$/.test(reference)) {
      return Response.json({ ok: false, error: "Falta la referencia." }, { status: 400 });
    }
    const result = await awaitSistecreditoRedirect(reference);
    if (result.failure) {
      return Response.json({ ok: false, error: result.failure }, { status: 409 });
    }
    return Response.json({
      ok: true,
      redirectUrl: result.redirectUrl,
      approved: "approved" in result ? Boolean(result.approved) : false,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sistecrédito no respondió.";
    return Response.json({ ok: false, error: message }, { status: 502 });
  }
}
