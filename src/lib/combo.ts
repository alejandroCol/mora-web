/**
 * Combo Regalo: una caja lista para entregar con cuatro piezas. Accesorio hermano del Case:
 * una sola referencia de stock (`combo__regalo`) y precio vivo en Inventario (`pricing.combo`).
 * No se vende solo: va con un anillo (`comboWithoutRingError`). Se ofrece en la franja de la
 * ficha de cada anillo.
 */
export type ComboVariantId = "regalo";

export type ComboPieceId = "caja" | "antifaz" | "pelota" | "toalla";

export type ComboPiece = {
  id: ComboPieceId;
  title: string;
  whisper: string;
  src: string;
  width: number;
  height: number;
};

export type ComboProduct = {
  id: "combo";
  kind: "combo";
  variant: ComboVariantId;
  name: string;
  line: string;
  price: number;
  promise: string;
  /** Lo que ve el cliente debajo del nombre: las cuatro piezas en una línea. */
  contents: string;
  details: string[];
  /** La caja abierta con todo adentro. Fondo transparente: se usa sobre el degradado. */
  hero: { src: string; width: number; height: number; alt: string };
  swatch: string;
};

export const COMBO_PRODUCT: ComboProduct = {
  id: "combo",
  kind: "combo",
  variant: "regalo",
  name: "Combo Regalo",
  line: "Caja de regalo",
  price: 149_900,
  promise: "Para regalar calma.",
  contents: "Caja, antifaz de gel, pelota antiestrés y toalla.",
  details: [
    "Llega lista para entregar.",
    "Va con cualquier Mora Ring.",
    "Un solo paquete, un solo envío.",
  ],
  hero: {
    src: "/combo/set.png",
    width: 1145,
    height: 1173,
    alt: "Combo Regalo Mora Ring: caja abierta con antifaz de gel, pelota antiestrés y toalla",
  },
  swatch: "linear-gradient(145deg, #c9b6f0 0%, #8b5fd6 55%, #5b3aa8 100%)",
};

export const COMBO_PIECES: ComboPiece[] = [
  {
    id: "caja",
    title: "Caja de regalo",
    whisper: "Blanca y morada, lista para entregar.",
    src: "/combo/caja.jpg",
    width: 1536,
    height: 1024,
  },
  {
    id: "antifaz",
    title: "Antifaz de gel",
    whisper: "Frío o tibio, para descansar la cara.",
    src: "/combo/antifaz.jpg",
    width: 1254,
    height: 1254,
  },
  {
    id: "pelota",
    title: "Pelota antiestrés",
    whisper: "Para las manos cuando la cabeza no para.",
    src: "/combo/pelota.jpg",
    width: 1024,
    height: 1024,
  },
  {
    id: "toalla",
    title: "Toalla de microfibra",
    whisper: "Seca rápido y cabe en cualquier bolso.",
    src: "/combo/toalla.jpg",
    width: 1086,
    height: 1448,
  },
];

export function isComboVariantId(value: unknown): value is ComboVariantId {
  return value === "regalo";
}

export function comboLineKey() {
  return `combo:${COMBO_PRODUCT.variant}`;
}

/** Nombre completo, como sale en el carrito, los correos y el pedido. */
export function comboTitle() {
  return `Mora ${COMBO_PRODUCT.name}`;
}
