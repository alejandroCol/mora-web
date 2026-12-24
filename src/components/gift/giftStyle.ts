/** Lo que comparten la página (SVG/CSS) y la imagen descargable (canvas). */
export const DEEP = "#3d1859";
export const PURPLE = "#7d57b8";

export const GIFT_ASSETS = {
  photo: "/gift/mora-ring-mano-cuadrada.webp",
  backdrop: "/gift/mora-ring-fondo.webp",
  logo: "/brand/wordmark-label.png",
  /** Recortes de la tarjeta de referencia, cada uno pegado a su esquina. */
  pine: "/gift/pino.webp",
  ribbonTop: "/gift/cinta-arriba.webp",
  ribbonBottom: "/gift/cinta-abajo.webp",
  bauble: "/gift/bola.webp",
} as const;

export type GiftAssetName = keyof typeof GIFT_ASSETS;

export const PILL_TEXT = "está en camino";
export const ARRIVAL_NOTE = "Llegará muy pronto para celebrar esta Navidad";
export const THANKS_LINES = ["Gracias por recibir", "bienestar, calma y balance."] as const;

/** Iconos de línea: trazo redondeado sobre su propia caja `width` × `height`. */
export const ICONS = {
  gift: {
    width: 200,
    height: 120,
    paths: [
      // caja y tapa
      "M 66 60 H 134 V 108 Q 134 113 129 113 H 71 Q 66 113 66 108 Z",
      "M 62 41 H 138 Q 142 41 142 45 V 56 Q 142 60 138 60 H 62 Q 58 60 58 56 V 45 Q 58 41 62 41 Z",
      // cinta vertical y lazo
      "M 100 41 V 113",
      "M 100 41 C 88 40 72 34 73 23 C 75 10 94 17 100 41 C 106 17 125 10 127 23 C 128 34 112 40 100 41",
      // rayitos
      "M 43 31 L 28 21 M 40 56 H 21 M 157 31 L 172 21 M 160 56 H 179",
    ],
  },
  truck: {
    width: 64,
    height: 40,
    paths: [
      "M 17 9 V 6 Q 17 4 19 4 H 41 V 31 M 41 12 H 51 L 60 22 V 31 H 56 M 46 31 H 31 M 21 31 H 17 V 27",
      "M 31 31 a 5 5 0 1 1 -10 0 a 5 5 0 1 1 10 0 M 56 31 a 5 5 0 1 1 -10 0 a 5 5 0 1 1 10 0",
      "M 3 12 H 24 M 7 18 H 21 M 11 24 H 18",
    ],
  },
  bow: {
    width: 60,
    height: 44,
    paths: [
      "M 30 16 C 22 3 6 1 7 12 C 8 21 22 19 30 16 C 38 3 54 1 53 12 C 52 21 38 19 30 16",
      "M 30 16 C 27 26 22 34 15 40 M 30 16 C 33 26 38 34 45 40",
    ],
  },
} as const;

export const SPARKLE = "M 0 -20 Q 2 -2 13 0 Q 2 2 0 20 Q -2 2 -13 0 Q -2 -2 0 -20 Z";
