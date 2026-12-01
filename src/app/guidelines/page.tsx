import type { Metadata } from "next";
import { GuidelinesDeck } from "@/components/guidelines/GuidelinesDeck";

export const metadata: Metadata = {
  title: "Guía para creadores",
  robots: { index: false, follow: false },
};

export default function GuidelinesPage() {
  return <GuidelinesDeck />;
}
