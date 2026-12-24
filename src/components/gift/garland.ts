/** Geometría de la guirnalda, igual en la página (SVG) y en la imagen descargable (canvas). */
export const BULB_COLORS = ["#ffd27a", "#ff9ec4", "#b9a6ff", "#9fe0ff", "#ffe9b0", "#a8f0c9"];

/** Bombillo dibujado colgando desde (0, 0); mide unos 18 × 28. */
export const BULB_GLASS = "M -4 7 C -11 12 -10 23 0 29 C 10 23 11 12 4 7 Z";

export type Bulb = { x: number; y: number; angle: number; color: string };

export function garland(opts: {
  width: number;
  top: number;
  sag: number;
  swags: number;
  perSwag: number;
  colorOffset?: number;
}) {
  const { width, top, sag, swags, perSwag, colorOffset = 0 } = opts;
  const span = width / swags;
  let path = `M 0 ${top}`;
  const bulbs: Bulb[] = [];
  for (let s = 0; s < swags; s += 1) {
    const x0 = s * span;
    // Curva cuadrática: el punto más bajo queda `sag` por debajo de los amarres.
    path += ` Q ${x0 + span / 2} ${top + sag * 2} ${x0 + span} ${top}`;
    for (let i = 0; i < perSwag; i += 1) {
      const t = (i + 0.5) / perSwag;
      const n = bulbs.length;
      bulbs.push({
        x: x0 + span * t,
        y: top + 4 * sag * t * (1 - t),
        angle: (0.5 - t) * 26 + (n % 2 ? 7 : -7),
        color: BULB_COLORS[(n + colorOffset) % BULB_COLORS.length],
      });
    }
  }
  return { path, bulbs };
}
