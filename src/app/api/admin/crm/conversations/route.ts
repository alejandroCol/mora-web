import { jsonError, requirePermission } from "@/server/adminAuth";
import { listConversationPage } from "@/server/whatsapp";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requirePermission(request, "whatsapp");
    const before = new URL(request.url).searchParams.get("before") ?? undefined;
    const page = await listConversationPage({ before });
    return Response.json({ ok: true, ...page }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
