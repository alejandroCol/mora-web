import type { Metadata, Viewport } from "next";
import { SurveyFlow } from "@/components/survey/SurveyFlow";
import { getSurveyInvite } from "@/server/surveys";

export const dynamic = "force-dynamic";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#fbfbfd",
};

export const metadata: Metadata = {
  title: "Cuéntanos cómo te va",
  description: "Un minuto y te regalamos 10 % para tu próxima compra.",
  robots: { index: false, follow: false },
};

export default async function OpinaPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const invite = await getSurveyInvite(code).catch(() => null);
  return <SurveyFlow mode={{ kind: "invite", invite }} />;
}
