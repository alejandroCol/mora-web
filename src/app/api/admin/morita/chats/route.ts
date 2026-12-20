import { jsonError, requirePermission } from "@/server/adminAuth";
import { getPrepared, prepareHotChats, sendPrepared } from "@/server/morita/hotChats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Última lista preparada por Morita, con el estado actual de cada chat. */
export async function GET(request: Request) {
  try {
    await requirePermission(request, "morita");
    return Response.json({ ok: true, prepared: await getPrepared() });
  } catch (error) {
    return jsonError(error);
  }
}

/** `{action: "prepare"}` arma la lista (no envía). `{action: "send", mode: "template" | "text"}` manda a los pendientes de ese tipo. */
export async function POST(request: Request) {
  try {
    const staff = await requirePermission(request, "morita");
    const body = (await request.json().catch(() => ({}))) as { action?: string; mode?: string };
    if (body.action === "send") {
      const result = await sendPrepared(
        { uid: staff.uid, name: staff.name || staff.email },
        body.mode === "text" ? "text" : "template",
      );
      return Response.json({ ok: true, ...result });
    }
    if (body.action === "prepare") {
      return Response.json({ ok: true, prepared: await prepareHotChats() });
    }
    return Response.json({ ok: false, error: "Acción inválida." }, { status: 400 });
  } catch (error) {
    return jsonError(error);
  }
}
