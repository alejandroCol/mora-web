import { jsonError, requirePermission } from "@/server/adminAuth";
import { loadCrmSettings } from "@/server/crm";
import { loadWhatsAppUsageCached, USAGE_FRESH_MS } from "@/server/whatsappUsage";

export const dynamic = "force-dynamic";

/** `?fresh=1` (tirar para actualizar): acepta solo un reporte de hace menos de 2 minutos. */
export async function GET(request: Request) {
  try {
    await requirePermission(request, "whatsapp");
    const fresh = new URL(request.url).searchParams.get("fresh") === "1";
    const settings = await loadCrmSettings();
    const usage = await loadWhatsAppUsageCached(settings.templates, fresh ? { maxAgeMs: USAGE_FRESH_MS } : {});
    return Response.json({ ok: true, usage }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
