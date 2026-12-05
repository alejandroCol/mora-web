import type { Metadata, Viewport } from "next";
import { SurveyFlow } from "@/components/survey/SurveyFlow";
import { getSurveySettings } from "@/server/surveys";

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

export default async function OpinaComunPage() {
  const settings = await getSurveySettings().catch(() => null);
  return <SurveyFlow mode={{ kind: "open", enabled: settings?.openEnabled ?? true }} />;
}
