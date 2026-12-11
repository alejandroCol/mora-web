import { jsonError, requirePermission } from "@/server/adminAuth";
import { loadCrmWorkspace } from "@/server/crm";
import { instagramReady, loadGrowthSettings } from "@/server/growthSettings";
import { loadWhatsAppSecurity, webhookUrl } from "@/server/whatsapp";
import { loadWhatsAppWebhookDebug } from "@/server/whatsappWebhookDebug";
import { siteOrigin } from "@/lib/site";

export const dynamic = "force-dynamic";

/**
 * `?meta=1`: solo vendedores, ajustes y conexión (la lista de chats llega en vivo desde
 * Firestore). Sin `meta`, la respuesta completa: es el respaldo si lo «en vivo» falla.
 */
export async function GET(request: Request) {
  try {
    const staff = await requirePermission(request, "whatsapp");
    const metaOnly = new URL(request.url).searchParams.get("meta") === "1";
    const workspace = await loadCrmWorkspace(staff.uid, { withConversations: !metaOnly });
    const [growth, webhookDebug, security] = await Promise.all([
      loadGrowthSettings(),
      loadWhatsAppWebhookDebug(),
      loadWhatsAppSecurity(),
    ]);
    return Response.json(
      {
        ok: true,
        ...workspace,
        connection: {
          ready: Boolean(
            growth.whatsappPhoneNumberId &&
              growth.whatsappAccessToken &&
              growth.whatsappDisplayNumber,
          ),
          displayNumber: growth.whatsappDisplayNumber,
          webhook: webhookUrl(siteOrigin()),
          welcome: Boolean(growth.whatsappWelcome.trim()),
          welcomeText: growth.whatsappWelcome,
          webhookDebug,
          twoStep: security.twoStep,
          twoStepSetAt: security.twoStepSetAt,
        },
        instagram: {
          ready: instagramReady(growth),
          username: growth.instagramUsername,
          humanAgent: growth.instagramHumanAgent,
        },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
