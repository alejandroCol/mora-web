import type { Metadata } from "next";
import { GuidelinesDeck, GuidelinesShared } from "@/components/guidelines/GuidelinesDeck";
import { isGuidelinesShareValid } from "@/server/guidelineShares";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Guía para creadores",
  description: "Cómo grabar tu historia con Mora Ring.",
  robots: { index: false, follow: false },
};

export default async function GuidelinesPage({
  searchParams,
}: {
  searchParams: Promise<{ k?: string | string[] }>;
}) {
  const { k } = await searchParams;
  const code = Array.isArray(k) ? k[0] : k;
  if (code && (await isGuidelinesShareValid(code).catch(() => false))) {
    return <GuidelinesShared />;
  }
  return <GuidelinesDeck />;
}
