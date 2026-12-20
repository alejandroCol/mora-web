import type { MoritaMessage } from "@/commerce/morita";
import { jsonError, requirePermission } from "@/server/adminAuth";
import { moritaChat } from "@/server/morita/chat";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Chat de Morita con la base de datos (solo lectura). */
export async function POST(request: Request) {
  try {
    const staff = await requirePermission(request, "morita");
    const body = (await request.json()) as { messages?: MoritaMessage[] };
    const messages = (body.messages ?? []).filter(
      (m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim(),
    );
    const result = await moritaChat(messages, staff.role);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    return jsonError(error);
  }
}
