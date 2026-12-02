/** Accesorios de la tienda: el Case (por color) y el Combo Regalo (una sola referencia). */
export type AccessoryId = "case" | "combo";
/** `ice` (Hielo) ya no se vende: sigue aquí solo para que los pedidos viejos muestren su nombre y su foto. */
export type CaseColorId =
  | "white"
  | "black"
  | "gray"
  | "ice"
  | "mint"
  | "chocolate"
  | "sage"
  | "sky"
  | "lavender";

export type CaseColor = {
  id: CaseColorId;
  title: string;
  whisper: string;
  slug: string;
  swatch: string;
  src: string;
};

export type CaseProduct = {
  id: AccessoryId;
  slug: "case";
  kind: "case";
  name: string;
  line: string;
  material: string;
  price: number;
  colors: CaseColorId[];
  promise: string;
  details: string[];
};

export const CASE_PRODUCT: CaseProduct = {
  id: "case",
  slug: "case",
  kind: "case",
  name: "Case",
  line: "Silicona",
  material: "Silicona suave",
  price: 19_900,
  colors: ["white", "black", "gray", "mint", "chocolate", "sage", "sky", "lavender"],
  promise: "Lo cuida. No se ve.",
  details: [
    "Cubre el anillo sin añadir peso.",
    "Cada color, un mismo gesto.",
    "Para Pro y Ultra.",
  ],
};

export const caseColors: Record<CaseColorId, CaseColor> = {
  white: {
    id: "white",
    title: "Blanco",
    whisper: "Blanco limpio, sin brillo.",
    slug: "blanco",
    swatch: "linear-gradient(145deg, #ffffff 0%, #f3f3f5 55%, #dedee2 100%)",
    src: "/cases/white.jpg",
  },
  black: {
    id: "black",
    title: "Negro",
    whisper: "Negro mate, sin reflejos.",
    slug: "negro",
    swatch: "linear-gradient(145deg, #4a4a4e 0%, #2a2a2d 52%, #141416 100%)",
    src: "/cases/black.jpg",
  },
  gray: {
    id: "gray",
    title: "Gris",
    whisper: "Gris suave, va con todo.",
    slug: "gris",
    swatch: "linear-gradient(145deg, #dcdde0 0%, #c2c4c9 52%, #a6a8ae 100%)",
    src: "/cases/gray.jpg",
  },
  ice: {
    id: "ice",
    title: "Hielo",
    whisper: "Blanco que no brilla.",
    slug: "hielo",
    swatch: "linear-gradient(145deg, #ffffff 0%, #e8eef2 55%, #cfd8de 100%)",
    src: "/cases/ice.jpg",
  },
  mint: {
    id: "mint",
    title: "Menta",
    whisper: "Verde claro, casi aire.",
    slug: "menta",
    swatch: "linear-gradient(145deg, #eef6ef 0%, #c9d9c8 52%, #a8bba8 100%)",
    src: "/cases/mint.jpg",
  },
  chocolate: {
    id: "chocolate",
    title: "Chocolate",
    whisper: "Marrón que no grita.",
    slug: "chocolate",
    swatch: "linear-gradient(145deg, #6b5348 0%, #4a342c 55%, #2c1d18 100%)",
    src: "/cases/chocolate.jpg",
  },
  sage: {
    id: "sage",
    title: "Salvia",
    whisper: "Verde que se queda.",
    slug: "salvia",
    swatch: "linear-gradient(145deg, #9aa38d 0%, #7a8b73 52%, #5c6b56 100%)",
    src: "/cases/sage.jpg",
  },
  sky: {
    id: "sky",
    title: "Azul",
    whisper: "Azul sin pantalla.",
    slug: "azul",
    swatch: "linear-gradient(145deg, #8a97d4 0%, #5b6fbf 52%, #3d4e9a 100%)",
    src: "/cases/sky.jpg",
  },
  lavender: {
    id: "lavender",
    title: "Lavanda",
    whisper: "Rosa que tira a lila.",
    slug: "lavanda",
    swatch: "linear-gradient(145deg, #f3dcee 0%, #dcb6d8 52%, #c097bf 100%)",
    src: "/cases/lavender.jpg",
  },
};

export const CASE_COLOR_LIST = CASE_PRODUCT.colors.map((id) => caseColors[id]);

export function isAccessoryId(value: unknown): value is AccessoryId {
  return value === "case" || value === "combo";
}

export function isCaseColorId(value: unknown): value is CaseColorId {
  return (
    value === "white" ||
    value === "black" ||
    value === "gray" ||
    value === "ice" ||
    value === "mint" ||
    value === "chocolate" ||
    value === "sage" ||
    value === "sky" ||
    value === "lavender"
  );
}

export function caseColor(id: unknown): CaseColor {
  return isCaseColorId(id) ? caseColors[id] : caseColors[CASE_PRODUCT.colors[0]];
}

export function casePath() {
  return "/case";
}

export function caseColorPath(id: CaseColorId) {
  return `${casePath()}?color=${caseColors[id].slug}`;
}

export function caseFromCheckoutPath(id: CaseColorId) {
  return `${caseColorPath(id)}&desde=pedido`;
}

export function caseColorFromSlug(value: string | null | undefined): CaseColorId | null {
  if (!value) return null;
  const key = value.trim().toLowerCase();
  const match = CASE_COLOR_LIST.find((item) => item.slug === key || item.id === key);
  return match?.id ?? null;
}

export function landingCaseColor(color?: string | null): CaseColorId {
  return caseColorFromSlug(color) ?? CASE_PRODUCT.colors[0];
}

export function writeCaseColor(id: CaseColorId) {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  params.set("color", caseColors[id].slug);
  const path = `${casePath()}?${params}`;
  const current = `${window.location.pathname}${window.location.search}`;
  if (current === path) return;
  window.history.replaceState(null, "", path);
}

export function caseLineKey(colorId: CaseColorId) {
  return `case:${colorId}`;
}
