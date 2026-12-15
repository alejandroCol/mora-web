import { jsonError, requirePermission } from "@/server/adminAuth";
import { linkMany, linkMatch, unlinkInflow } from "@/server/income";

type Body = {
  action?: string;
  inflowId?: string;
  payoutIds?: string[];
  pairs?: { inflowId: string; payoutIds: string[] }[];
};

export async function POST(request: Request) {
  try {
    await requirePermission(request, "budget");
    const body = (await request.json()) as Body;
    if (body.action === "unlink" && body.inflowId) {
      await unlinkInflow(body.inflowId);
      return Response.json({ ok: true });
    }
    if (body.action === "link-many" && Array.isArray(body.pairs)) {
      const result = await linkMany(body.pairs);
      return Response.json({ ok: true, ...result });
    }
    if (body.action === "link" && body.inflowId && Array.isArray(body.payoutIds)) {
      await linkMatch(body.inflowId, body.payoutIds);
      return Response.json({ ok: true });
    }
    return Response.json({ ok: false, error: "Falta qué unir." }, { status: 400 });
  } catch (error) {
    return jsonError(error);
  }
}
