import type { MoraOrder } from "./types";

/** Municipios donde entrega un domiciliario de Mora: Cali y Jamundí (Valle). */
const LOCAL_CITIES: Record<string, "Cali" | "Jamundí"> = {
  cali: "Cali",
  "santiago de cali": "Cali",
  jamundi: "Jamundí",
};

export function placeKey(raw: string) {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function localMatch(order: Pick<MoraOrder, "shipping">) {
  return LOCAL_CITIES[placeKey(order.shipping.ciudad.split(",")[0] ?? "")];
}

export function isLocalDelivery(order: Pick<MoraOrder, "shipping">) {
  if (!localMatch(order)) return false;
  const dept = placeKey(order.shipping.departamento || "");
  return !dept || dept.includes("valle");
}

/** Municipio de un envío local, como se le muestra a la gente. Úsalo solo si el envío es local. */
export function localCityName(order: Pick<MoraOrder, "shipping">): "Cali" | "Jamundí" {
  return localMatch(order) ?? "Cali";
}
