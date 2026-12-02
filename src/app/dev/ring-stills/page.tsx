import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { RingStillCapture } from "@/components/ring/RingStillCapture";

export const metadata: Metadata = {
  title: "Imágenes del anillo",
  robots: { index: false, follow: false },
};

/** Solo en `next dev`: regenera `public/ring/*` desde la escena 3D de la ficha. */
export default function RingStillsPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <RingStillCapture />;
}
