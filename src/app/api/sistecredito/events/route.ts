import { handleSistecreditoEvent } from "@/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `urlConfirmation` de Sistecrédito. Se pide por POST; la pasarela también sabe avisar por GET. */
export async function POST(request: Request) {
  return handleSistecreditoEvent(request);
}

export async function GET(request: Request) {
  if (new URL(request.url).searchParams.size === 0) {
    return Response.json({ ok: true, service: "sistecredito-webhook" });
  }
  return handleSistecreditoEvent(request);
}
