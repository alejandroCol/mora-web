/**
 * Guía de tallas de Mora. El contorno es la ficha del dedo índice
 * (talla 7 = 5,75 cm, y de ahí 0,25 cm hasta la 13).
 * `diameterMm` es el hueco del anillo: contorno ÷ π, a décima de milímetro.
 * El medidor virtual compara ese hueco con el círculo de la pantalla.
 */
export type RingSizeRow = {
  size: number;
  diameterMm: number;
  aroundMm: number;
};

/** Contorno oficial, en centímetros. */
const CONTOUR_CM: ReadonlyArray<readonly [size: number, cm: number]> = [
  [7, 5.75],
  [8, 6],
  [9, 6.25],
  [10, 6.5],
  [11, 6.75],
  [12, 7],
  [13, 7.25],
];

function holeMm(aroundMm: number) {
  return Math.round((aroundMm / Math.PI) * 10) / 10;
}

export const RING_SIZES: RingSizeRow[] = CONTOUR_CM.map(([size, cm]) => {
  const aroundMm = cm * 10;
  return { size, aroundMm, diameterMm: holeMm(aroundMm) };
});

const decimal = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 1 });
const centimeters = new Intl.NumberFormat("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function ringSize(size: number): RingSizeRow | undefined {
  return RING_SIZES.find((row) => row.size === size);
}

/** «18,3 mm» */
export function diameterLabel(row: RingSizeRow) {
  return `${decimal.format(row.diameterMm)} mm`;
}

/** «5,75 cm» */
export function aroundLabel(row: RingSizeRow) {
  return `${centimeters.format(row.aroundMm / 10)} cm`;
}
