/** Texto para comparar al buscar: sin tildes y en minúsculas. */
export function foldSearch(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/** Desde cuántas letras el buscador del CRM pregunta al servidor (todos los chats y sus mensajes). */
export const CRM_SEARCH_MIN = 2;
