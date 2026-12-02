export const RING_POSE = {
  rotation: [-0.52, 0.35, 0.08] as [number, number, number],
  spin: 0.16,
  float: 0.05,
  floatSpeed: 0.55,
};

/** Detalle: de pie, solo flota. */
export const DETAIL_POSE = {
  rotation: [-0.52, 2.36, 0.08] as [number, number, number],
  spin: 0,
  float: 0.055,
  floatSpeed: 1.05,
};

export const DETAIL_CAMERA = {
  position: [0, -0.06, 3.55] as [number, number, number],
  fov: 28,
};

/**
 * La ficha muestra imágenes fijas de este lienzo (`/dev/ring-stills` las regenera).
 * El fov es vertical: el anillo mide lo mismo respecto al alto del lienzo. Se guarda un recorte
 * centrado (fracción del lienzo), y el centro del recorte es donde la cámara mira.
 */
export const DETAIL_STILL = {
  scale: 0.66,
  desktopScale: 0.62,
  width: 1200,
  height: 800,
  dpr: 3,
  outHeight: 2000,
  crop: { width: 0.3, height: 0.5 },
};
