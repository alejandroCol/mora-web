import { ensurePricing } from "@/server/pricing";
import { publicPromos } from "@/server/promos";
import { getSalesPresentation } from "@/server/salesPolicy";
import { caseColorsOut, comboIsOut } from "@/server/scarcity";

export const dynamic = "force-dynamic";

export async function GET() {
  const [sales, pricing, promos, caseOut, comboOut] = await Promise.all([
    getSalesPresentation(),
    ensurePricing(),
    publicPromos(),
    caseColorsOut(),
    comboIsOut(),
  ]);
  return Response.json({ ok: true, sales, pricing, promos, caseOut, comboOut });
}
