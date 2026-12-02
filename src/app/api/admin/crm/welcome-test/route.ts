import { jsonError, requirePermission } from "@/server/adminAuth";
import { loadWelcomeTest, saveWelcomeTest, welcomeTestReport } from "@/server/welcomeTest";
import type { WelcomeTestConfig } from "@/crm/welcomeTest";

export async function GET(request: Request) {
  try {
    await requirePermission(request, "growth");
    const config = await loadWelcomeTest();
    return Response.json({ ok: true, config, report: await welcomeTestReport(config) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PUT(request: Request) {
  try {
    const staff = await requirePermission(request, "growth");
    const body = (await request.json()) as Partial<Pick<WelcomeTestConfig, "enabled" | "a" | "b">>;
    const config = await saveWelcomeTest(
      {
        enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
        a: typeof body.a === "string" ? body.a : undefined,
        b: typeof body.b === "string" ? body.b : undefined,
      },
      staff.uid,
    );
    return Response.json({ ok: true, config, report: await welcomeTestReport(config) });
  } catch (error) {
    return jsonError(error);
  }
}
