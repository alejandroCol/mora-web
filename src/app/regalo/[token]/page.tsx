import type { Metadata } from "next";
import { cache } from "react";
import { GiftLanding } from "@/components/gift/GiftLanding";
import { GiftUnavailable } from "@/components/gift/GiftUnavailable";
import { resolveGiftReceipt } from "@/server/giftReceipt";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ a?: string | string[] }>;
};

/** Una sola lectura por visita: la comparten los metadatos y la página. */
const loadGift = cache(resolveGiftReceipt);

async function giftOf({ params, searchParams }: Props) {
  const [{ token }, { a }] = await Promise.all([params, searchParams]);
  return loadGift(token, typeof a === "string" && /^\d{1,2}$/.test(a) ? Number(a) : 0);
}

/** La vista previa del chat no muestra nada del pedido; el enlace no se indexa ni viaja en el referrer. */
export async function generateMetadata(props: Props): Promise<Metadata> {
  const found = Boolean(await giftOf(props));
  const title = found ? "¡Te regalaron un Mora Ring!" : "Enlace no disponible";
  const description = found
    ? "Alguien que te quiere te dejó un regalo de Navidad. Ábrelo."
    : "Pide que te compartan el enlace otra vez.";
  // Imagen genérica, sin datos del pedido. Un enlace que no sirve no anuncia ningún regalo.
  const image = found
    ? { url: "/brand/regalo-og.jpg", width: 1200, height: 630, alt: title }
    : { url: "/opengraph-image.jpg", alt: "Mora Ring" };
  return {
    title: { absolute: title },
    description,
    referrer: "no-referrer",
    robots: { index: false, follow: false, googleBot: { index: false, follow: false } },
    openGraph: { title, description, siteName: "Mora Ring", locale: "es_CO", type: "website", images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

export default async function GiftReceiptPage(props: Props) {
  const gift = await giftOf(props);
  return gift ? <GiftLanding delivered={gift.delivered} /> : <GiftUnavailable />;
}
