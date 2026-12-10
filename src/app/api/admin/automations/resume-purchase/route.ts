import { jsonError, requirePermission } from "@/server/adminAuth";
import { listResumePurchase, sendResumePurchase } from "@/server/resumePurchase";

export const maxDuration = 120;

/** Lista de «Retomar compra» con lo que le toca a cada chat. */
export async function GET(request: Request) {
  try {
    await requirePermission(request, "growth");
    return Response.json({ ok: true, rows: await listResumePurchase() });
  } catch (error) {
    return jsonError(error);
  }
}

/** Manda la plantilla a los pendientes. */
export async function POST(request: Request) {
  try {
    const staff = await requirePermission(request, "growth");
    const result = await sendResumePurchase({ uid: staff.uid, name: staff.name || staff.email });
    return Response.json({ ok: true, ...result });
  } catch (error) {
    return jsonError(error);
  }
}
