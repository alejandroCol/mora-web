import { jsonError, requirePermission } from "@/server/adminAuth";
import { searchCrmConversations } from "@/server/crmSearch";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requirePermission(request, "whatsapp");
    const q = (new URL(request.url).searchParams.get("q") ?? "").slice(0, 80);
    const result = await searchCrmConversations(q);
    return Response.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
