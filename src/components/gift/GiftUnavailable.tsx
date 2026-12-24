import { BRAND } from "@/brand";
import "./gift.css";

export function GiftUnavailable() {
  return (
    <main className="gift-root gift-root-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="gift-logo" src={BRAND.assets.wordmark} alt={BRAND.siteName} />
      <h1 className="gift-unavailable">Este regalo no está disponible.</h1>
      <p className="gift-unavailable-note">Pídele a quien te lo envió que te comparta el enlace otra vez.</p>
      {/* Carga completa a propósito: al salir de aquí vuelven la analítica y el píxel. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a className="gift-foot-link" href="/">
        Ir a Mora Ring
      </a>
    </main>
  );
}
