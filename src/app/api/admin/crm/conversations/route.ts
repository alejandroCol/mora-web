import { jsonError, requirePermission } from "@/server/adminAuth";
import { listConversationPage } from "@/server/whatsapp";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requirePermission(request, "whatsapp");
    const params = new URL(request.url).searchParams;
    const before = params.get("before") ?? undefined;
    // `limit=1` es la sonda del CRM en vivo: comprueba que lo que ve el navegador va al día.
    const limit = Number(params.get("limit")) || undefined;
    const page = await listConversationPage({ before, limit });
    return Response.json({ ok: true, ...page }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
