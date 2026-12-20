/** Motivos de moderación (lista cerrada). El texto es exactamente lo que verá la persona. */
export const REVIEW_NOTES = {
  guidelines: "No cumple las pautas de la comunidad.",
  personal: "Incluye datos personales. Quítalos y vuelve a enviarlo.",
  short: "Es muy corto o no se entiende. Cuéntalo con más detalle.",
  offensive: "Contiene lenguaje ofensivo.",
  spam: "Parece publicidad o contenido repetido.",
  other: "No pudimos publicarlo esta vez.",
} as const;
export type ReviewNoteKey = keyof typeof REVIEW_NOTES;

export const REVIEW_LABEL: Record<ReviewNoteKey, string> = {
  guidelines: "No cumple las pautas",
  personal: "Datos personales",
  short: "Muy corto o confuso",
  offensive: "Lenguaje ofensivo",
  spam: "Publicidad o repetido",
  other: "Otro motivo",
};

export const REJECT_KEYS: ReviewNoteKey[] = ["guidelines", "personal", "short", "offensive", "spam", "other"];
export const UNPUBLISH_KEYS: ReviewNoteKey[] = ["offensive", "personal", "spam", "other"];

/** Motivos con los que la gente reporta (los define el backend). */
export const REPORT_REASON_LABEL: Record<string, string> = {
  offensive: "Ofensivo",
  personal: "Datos personales",
  spam: "Spam",
  other: "Otro",
};
