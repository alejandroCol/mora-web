import {
  addiPublicConfig,
  boldIsConfigured,
  resolveBoldEnvironment,
  sistecreditoAvailable,
} from "@/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const [addi, boldEnv, sistecredito] = await Promise.all([
    addiPublicConfig(),
    resolveBoldEnvironment(),
    sistecreditoAvailable(),
  ]);
  return Response.json({
    ok: true,
    methods: {
      bold: boldIsConfigured(boldEnv),
      addi: addi.configured,
      sistecredito,
    },
    addi,
  });
}
