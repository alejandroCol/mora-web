import type { WhatsAppMessage } from "@/growth/types";
import { buscarMunicipio } from "@/lib/colombiaGeo";

/** Datos de envío y cliente que el cliente manda por chat, listos para la venta. */
export type OrderData = {
  firstName?: string;
  lastName?: string;
  documentNumber?: string;
  phone?: string;
  email?: string;
  departamento?: string;
  ciudad?: string;
  direccion?: string;
  referencia?: string;
  /** Solo lo pone el texto pegado cuando no es cédula de ciudadanía. */
  documentType?: "CE" | "NIT";
};

export type ChatOrderData = {
  data: OrderData;
  /** Vino con etiquetas («Cédula: …»), p. ej. respondiendo «Datos del pedido». Se puede llenar solo. */
  labeled: boolean;
};

type Slot = "name" | "lastName" | "documentNumber" | "phone" | "email" | "ciudad" | "departamento" | "direccion" | "referencia";

const EMAIL_RE = /[^\s@:;,<>()]+@[^\s@:;,<>()]+\.[a-z]{2,}/i;
const ADDRESS_RE =
  /^(calle|cll|cl|carrera|cra|cr|kr|kra|carrea|avenida|av|ak|ac|diagonal|dg|transversal|tv|trans|circular|cq|manzana|mz|autopista|km|vereda)\b/;
const REFERENCE_RE = /^(barrio|apto|apartamento|apt|torre|conjunto|edificio|casa|unidad|interior|bloque|piso|oficina)\b/;
const NOT_A_NAME_RE =
  /\b(hola|buen[oa]s?|dias|tardes|noches|gracias|listo|ok|si|claro|perfecto|quiero|me|el|la|los|del|por|favor|pedido|anillo|mora|talla|pro|ultra)\b/;

/** Minúsculas y sin tildes; conserva el largo para poder recortar el original con los mismos índices. */
function fold(text: string) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function slotOf(label: string): Slot | null {
  const key = fold(label).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  if (!key || key.length > 32) return null;
  if (/^(nombres?( completos?)?|nombres? y apellidos?|quien recibe|destinatari[oa])$/.test(key)) return "name";
  if (/^apellidos?$/.test(key)) return "lastName";
  if (/^((numero|no|num)( de)? )?(cedula|documento|identificacion|cc|c c|nit)( de ciudadania)?$/.test(key)) {
    return "documentNumber";
  }
  if (/^((numero|no|num)( de)? )?(celular|cel|telefono|tel|movil|whatsapp|contacto)$/.test(key)) return "phone";
  if (/^(correo( electronico)?|e ?mail|mail|gmail)$/.test(key)) return "email";
  if (/^(ciudad|municipio|ciudad y departamento|ciudad departamento)$/.test(key)) return "ciudad";
  if (/^(departamento|depto|dpto)$/.test(key)) return "departamento";
  if (/^(direccion( completa| de (envio|entrega))?|dir)$/.test(key)) return "direccion";
  if (/^(barrio|barrio apto|barrio y apto|apto|apartamento|torre|conjunto|indicaciones|referencia|detalles?)( .*)?$/.test(key)) {
    return "referencia";
  }
  return null;
}

/** «Cédula 1032…» o «CC: 1032…» sin dos puntos o con ellos. */
const INLINE_LABEL_RE =
  /^(nombre completo|nombre|cedula|c\.? ?c\.?|documento|celular|cel|telefono|tel|whatsapp|correo|email|direccion|ciudad|barrio|apto|apartamento)\s+(.+)$/;

function onlyDigits(value: string) {
  return value.replace(/\D/g, "");
}

function cleanPhone(value: string) {
  const raw = onlyDigits(value);
  const local = raw.length === 12 && raw.startsWith("57") ? raw.slice(2) : raw;
  return local.length >= 7 && local.length <= 10 ? local : "";
}

function cleanDocument(value: string) {
  const raw = onlyDigits(value);
  return raw.length >= 5 && raw.length <= 12 ? raw : "";
}

function cleanText(value: string) {
  return value.replace(/\s+/g, " ").replace(/^[\s,.;:-]+|[\s,.;]+$/g, "");
}

/** En Colombia: dos nombres y dos apellidos. «Laura Gómez» → Laura / Gómez. */
export function splitName(full: string): { firstName: string; lastName: string } {
  const words = cleanText(full).split(" ").filter(Boolean);
  if (words.length <= 1) return { firstName: words[0] ?? "", lastName: "" };
  const cut = words.length >= 4 ? 2 : 1;
  return { firstName: words.slice(0, cut).join(" "), lastName: words.slice(cut).join(" ") };
}

function looksLikeName(line: string) {
  const words = line.trim().split(/\s+/);
  return (
    words.length >= 2 &&
    words.length <= 5 &&
    /^[\p{L}' ]+$/u.test(line.trim()) &&
    !NOT_A_NAME_RE.test(fold(line))
  );
}

/** Lee un mensaje del cliente. Entiende la plantilla «Datos del pedido» y líneas sueltas. */
export function parseOrderData(text: string): { data: OrderData; found: number; labeled: number } {
  const out: OrderData = {};
  const refs: string[] = [];
  let name = "";
  let nameGuess = "";
  let cityRaw = "";
  let deptRaw = "";
  let labeled = 0;
  let pending: Slot | null = null;

  function put(slot: Slot, raw: string): boolean {
    const value = cleanText(raw);
    if (!value) return false;
    switch (slot) {
      case "name":
        name = value;
        return true;
      case "lastName":
        out.lastName = value;
        return true;
      case "documentNumber": {
        const doc = cleanDocument(value);
        if (doc) out.documentNumber = doc;
        return Boolean(doc);
      }
      case "phone": {
        const phone = cleanPhone(value);
        if (phone) out.phone = phone;
        return Boolean(phone);
      }
      case "email": {
        const email = EMAIL_RE.exec(value)?.[0];
        if (email) out.email = email.toLowerCase();
        return Boolean(email);
      }
      case "ciudad": {
        cityRaw = value;
        const geo = buscarMunicipio(value);
        if (geo) {
          out.departamento = geo.departamento;
          out.ciudad = geo.ciudad;
        }
        return true;
      }
      case "departamento":
        deptRaw = value;
        return true;
      case "direccion":
        out.direccion = value;
        return true;
      case "referencia":
        refs.push(value);
        return true;
    }
  }

  const lines = text.normalize("NFC").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.replace(/^[^\p{L}\p{N}]+/u, "").trim();
    if (!line) continue;
    const folded = fold(line);
    // «CC 5212… y mi correo es ana@…»: el correo sale aunque la línea sea de otro dato.
    const mail = EMAIL_RE.exec(line)?.[0];
    if (mail) out.email = mail.toLowerCase();

    const colon = line.search(/[:=]/);
    if (colon > 0) {
      const slot = slotOf(line.slice(0, colon));
      if (slot) {
        const value = line.slice(colon + 1).trim();
        pending = value ? null : slot;
        if (value && put(slot, slot === "referencia" && /^barrio/.test(folded) ? `Barrio ${value}` : value)) labeled += 1;
        continue;
      }
    }

    const inline = INLINE_LABEL_RE.exec(folded);
    if (inline) {
      const slot = slotOf(inline[1]);
      const value = line.slice(line.length - inline[2].length);
      if (slot && put(slot, slot === "referencia" ? line : value)) {
        labeled += 1;
        pending = null;
        continue;
      }
    }

    const label = slotOf(line);
    if (label) {
      pending = label;
      continue;
    }

    if (pending) {
      const slot = pending;
      pending = null;
      if (put(slot, line)) {
        labeled += 1;
        continue;
      }
    }

    const email = EMAIL_RE.exec(line)?.[0];
    if (email) {
      out.email = email.toLowerCase();
      continue;
    }
    if (/^[\d\s.+()-]+$/.test(line)) {
      const raw = onlyDigits(line);
      if (/^(57)?3\d{9}$/.test(raw)) out.phone = cleanPhone(raw);
      else if (cleanDocument(raw)) out.documentNumber = cleanDocument(raw);
      continue;
    }
    if (ADDRESS_RE.test(folded) || /#\s*\d/.test(line)) {
      out.direccion = cleanText(line);
      continue;
    }
    if (REFERENCE_RE.test(folded)) {
      refs.push(cleanText(line));
      continue;
    }
    if (line.length <= 40 && !out.ciudad) {
      const geo = buscarMunicipio(line);
      if (geo) {
        out.departamento = geo.departamento;
        out.ciudad = geo.ciudad;
        continue;
      }
    }
    if (!nameGuess && looksLikeName(line)) nameGuess = line;
  }

  // «Rionegro» existe en dos departamentos: con «Departamento: Antioquia» ya se sabe cuál.
  if (cityRaw && deptRaw && !out.ciudad) {
    const geo = buscarMunicipio(`${cityRaw}, ${deptRaw}`);
    if (geo) {
      out.departamento = geo.departamento;
      out.ciudad = geo.ciudad;
    }
  }
  if (refs.length) out.referencia = refs.join(" · ");
  const found = Object.values(out).filter(Boolean).length;
  // Un nombre suelto solo cuenta si el mensaje trae otros datos: si no, es charla.
  const fullName = name || (found >= 2 ? nameGuess : "");
  if (fullName) {
    const split = splitName(fullName);
    out.firstName = split.firstName;
    if (!out.lastName && split.lastName) out.lastName = split.lastName;
  }
  return { data: out, found: Object.values(out).filter(Boolean).length, labeled };
}

/* ── Párrafo pegado a mano ───────────────────────────────────────────────────
   Se parte en líneas y lo lee parseOrderData, como si llegara por el chat. */

/** Etiquetas completas, las largas primero. */
const TEXT_LABEL =
  "(?:nombres? y apellidos?|nombre completo|nombres?|apellidos?|quien recibe|destinatari[oa]|n[uú]mero de (?:c[eé]dula|documento|celular|tel[eé]fono)|c[eé]dula de ciudadan[ií]a|c[eé]dula|documento|identificaci[oó]n|c\\.c\\.?|cc|correo electr[oó]nico|correo|e-?mail|celular|cel\\.?|tel[eé]fono|tel\\.?|whatsapp|direcci[oó]n de (?:env[ií]o|entrega)|direcci[oó]n completa|direcci[oó]n|barrio|apartamento|apto\\.?|torre|ciudad y departamento|ciudad|municipio|departamento)(?![\\p{L}\\p{N}])";

const SPLIT_LABEL_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:[ye][ \\t]+)?(?:(?:en el|en la|mi|el|la|su|al|a|en)[ \\t]+)?${TEXT_LABEL}`,
  "giu",
);
const OWN_LABEL_RE = new RegExp(`^(?:mi|el|la|su)\\s+(?=${TEXT_LABEL})`, "iu");
const LABEL_VALUE_RE = new RegExp(`^(${TEXT_LABEL})\\s*(?::|=|es(?![\\p{L}]))?\\s*(.*)$`, "iu");

const TEXT_EMAIL_RE = new RegExp(
  `(?:(?<![\\p{L}])(?:(?:mi|el|su)\\s+)?(?:correo(?:\\s+electr[oó]nico)?|e-?mail|mail|gmail)(?![\\p{L}])[\\s:=]*(?:es(?![\\p{L}])[\\s:=]*)?)?(${EMAIL_RE.source})`,
  "giu",
);
const TEXT_DOCUMENT_RE =
  /(?<![\p{L}])(?:(?:mi|el|su)\s+)?(?:(?:tipo de documento|documento|identificaci[oó]n)\s*:?\s*(?=(?:c\.?\s?e\.?|nit|c[eé]dula)(?![\p{L}])))?(?:(?:n[uú]mero|no\.|num\.?)\s*(?:de\s+)?)?(c[eé]dula\s+(?:de\s+)?extranjer[ií]a|c\.\s?e\.?|ce|c[eé]dula(?:\s+de\s+ciudadan[ií]a)?|ced\.?|c\.\s?c\.?|cc|t\.\s?i\.?|ti|documento(?:\s+de\s+identidad)?|identificaci[oó]n|nit)(?![\p{L}])[\s:=#.-]*(?:(?:es|n[uú]mero|no\.|num\.?|n[°º])(?![\p{L}])[\s:=#.-]*)*(\d{1,3}([. ])\d{3}(?:\3\d{3})*(?!\d)|\d+)/giu;
const TEXT_PHONE_LABELED_RE =
  /(?<![\p{L}])(?:(?:mi|el|su)\s+)?(?:(?:n[uú]mero|no\.|num\.?)\s*(?:de\s+)?)?(?:celular|cel|tel[eé]fono|tel|m[oó]vil|whatsapp|contacto)(?![\p{L}])[\s:=#.-]*(?:(?:es|n[uú]mero|no\.)(?![\p{L}])[\s:=#.-]*)*((?:\+?57[ \t-]?)?(?:3\d{2}[ \t.-]?\d{3}[ \t.-]?\d{2}[ \t.-]?\d{2}|(?:\(?60\d\)?[ \t.-]?)?\d{3}[ \t.-]?\d{2}[ \t.-]?\d{2}))(?!\d)/giu;
const TEXT_PHONE_RE =
  /(?<![\d$#.-])(?:\+?57[ \t-]?)?3\d{2}[ \t.-]?\d{3}[ \t.-]?\d{2}[ \t.-]?\d{2}(?![.-]?\d)/g;

const STREET = "(?:calle|cll|cl|carrera|cra|cr|kr|kra|avenida|av|diagonal|dg|transversal|tv|circular|manzana|mz|autopista|km|vereda)";
const STREET_START_RE = new RegExp(`(?<![\\p{L}])${STREET}(?![\\p{L}])\\.?\\s*(?=\\d)`, "iu");
const STREET_LINE_RE = new RegExp(`^${STREET}(?![\\p{L}])`, "iu");
/** Lo que va antes de la dirección y dice que no hay que cortar ahí. */
const STREET_JOINED_RE =
  /(?:(?<![\p{L}])(?:con|entre|y|esquina(?:\s+de)?)|direcci[oó]n(?:\s+(?:de\s+(?:env[ií]o|entrega)|completa))?\s*(?:es(?![\p{L}])|:|=)?(?:\s*la)?)\s*$/iu;

const OWN_STREET_RE = new RegExp(`^(?:la|el)\\s+(?=${STREET}(?![\\p{L}]))`, "iu");

/** «Cra. 43A», «No. 1-50», «Bogotá, D.C.»: ese punto no separa datos. */
const SENTENCE_RE =
  /(?<!(?<![\p{L}])(?:cra|cr|cl|cll|kr|av|dg|tv|no|apto|apt|c|d|tel|cel|sra|sr|dra|dr|nro|num|int|ed|urb))\.[ \t]+(?=\p{L})/giu;

/** En prosa, «… y vivo en Medellín» empieza otro dato. */
const PHRASE_RE = /[ \t]+(?=(?:y[ \t]+)?(?:vivo en|estoy en|mi nombre es|me llamo|quiero)(?![\p{L}]))/giu;

const PRICE_END_RE = /(?:\$|(?<![\p{L}])(?:total|valor|precio|vale|cuesta))\s*:?$/iu;

/** Quita lo que sobra de una frase («vivo en…», «me llamo…»). */
function stripProse(segment: string) {
  let value = segment.trim();
  for (let before = ""; before !== value; ) {
    before = value;
    value = value
      .replace(/^(?:hola|buen(?:os|as|a)?(?: d[ií]as?| tardes?| noches?)?|y|e|pues|tambi[eé]n)(?![\p{L}])[\s,!.:]*/iu, "")
      .replace(/^(?:[\p{L} ]*?\s)?datos(?: del pedido| de env[ií]o)?\s*:\s*/iu, "")
      .replace(/^para el env[ií]o\s*:\s*/iu, "")
      .replace(/^(?:yo\s+)?(?:somos de|soy de|vivo en|estoy en|env[ií]o a|env[ií]ar a|en|para)(?![\p{L}])\s*(?:(?:la|el)(?![\p{L}])\s*)?/iu, "")
      .replace(OWN_LABEL_RE, "")
      .replace(OWN_STREET_RE, "")
      .replace(/(?:^|[\s,]+)(?:y|por favor|gracias)$/iu, "")
      .replace(/^[\s,.;:–—-]+|[\s,.!–—-]+$/gu, "")
      .trim();
  }
  return value;
}

/** «Medellín» + «Antioquia» o «Bogotá» + «D.C.» van juntos. */
function isSameCity(city: string, rest: string) {
  if (/^d\.?\s?c$/i.test(rest)) return /^bogot[aá]$/i.test(city);
  const geo = buscarMunicipio(`${city}, ${rest}`);
  return Boolean(geo) && fold(geo!.departamento) === fold(rest);
}

/** Lo que antecede a un nombre de vía o de barrio: «Avenida Boyacá», «barrio Antioquia». */
const PLACE_PREFIX_RE = new RegExp(
  `^(?:${STREET}|via|barrio|conjunto|edificio|unidad|urbanizacion|urb|sector|parque|torre|apto|apartamento|casa|de|del|la|las|los|el|san|santa|con|entre|y)\\.?$`,
);

/** «Calle 10 # 5-20 Medellín»: la ciudad escrita al final, sin coma. Ambigua no cuenta. */
function splitTrailingCity(line: string) {
  const words = line.split(/\s+/);
  for (let size = Math.min(4, words.length - 1); size > 0; size -= 1) {
    const tail = words.slice(-size);
    let geo = buscarMunicipio(tail.join(" "));
    // «Rionegro Antioquia»: con el departamento detrás deja de ser ambigua.
    for (let cut = 1; !geo && cut < size; cut += 1) {
      const city = tail.slice(0, cut).join(" ");
      const department = tail.slice(cut).join(" ");
      if (isSameCity(city, department)) geo = buscarMunicipio(`${city}, ${department}`);
    }
    if (!geo) continue;
    const rest = words
      .slice(0, -size)
      .join(" ")
      .replace(/(?:^|\s+)en$/i, "")
      .replace(/[\s,.;:-]+$/, "");
    const previous = fold(rest.split(" ").pop() ?? "");
    return rest && !PLACE_PREFIX_RE.test(previous) ? { rest, ...geo } : null;
  }
  return null;
}

const HAS_STREET_NUMBER_RE = new RegExp(`(?<![\\p{L}])${STREET}(?![\\p{L}]).*\\d|#\\s*\\d`, "iu");

/** Palabras que nunca hacen parte de un nombre suelto. */
const NOT_NAME_WORDS = new Set(
  (
    "hola buen buena buenos buenas dia dias tardes noches saludos gracias datos cliente senor senora " +
    "envio enviar entrega entregar recibe pedido anillo mora ultra pro aero titan silver gold black medidor talla " +
    "pago pague pagar contraentrega contra transferencia transferi nequi efectivo abono total valor precio " +
    "quiero soy somos es son llamar antes favor confirmo urgente listo ok si no claro perfecto " +
    "frente parque centro norte sur oriente occidente casa oficina porteria local piso int interior " +
    "barrio apto apartamento torre conjunto edificio unidad via vereda km calle carrera avenida " +
    "regalo novia novio mi me para por con sin en al que " +
    "muy quedo atenta atento amable color comparto info informacion mucho muchas gusto fecha guia mis te paso ce extranjeria " +
    "direccion ciudad departamento municipio celular cel cedula ced cc ti nit correo telefono tel whatsapp numero nombre apellido"
  ).split(" "),
);
/** Segundos nombres comunes: en «Paola Andrea Salazar» hay un solo apellido. */
const SECOND_NAMES = new Set(
  (
    "alejandra alejandro andrea andres camila camilo carlos carolina catalina cristina daniela david eduardo " +
    "elena esperanza esteban felipe fernanda fernando isabel jairo jose juliana lucia luis luisa marcela maria " +
    "mario milena natalia paola patricia sebastian sofia tatiana valentina victoria ximena yaneth dary"
  ).split(" "),
);
const PARTICLES = new Set(["de", "del", "la", "las", "los", "y"]);
const NOT_FIRST_WORDS = new Set([...PARTICLES, "el", "san", "santa", "villa", "puerto"]);

/** Municipio solo o con su departamento, con o sin coma («Manizales Caldas»). */
function findCity(value: string) {
  const whole = buscarMunicipio(value);
  if (whole) return whole;
  const words = value.split(/[\s,]+/).filter(Boolean);
  for (let cut = 1; cut < words.length; cut += 1) {
    const rest = words.slice(cut).join(" ");
    const geo = buscarMunicipio(`${words.slice(0, cut).join(" ")}, ${rest}`);
    if (geo && fold(geo.departamento).startsWith(fold(rest))) return geo;
  }
  return null;
}

/** Más estricto que el chat: mejor sin nombre que con «Buen día» o una ciudad. */
function isName(value: string, minWords: number) {
  const words = value.split(/\s+/);
  if (words.length < minWords || words.length > 6 || !/^[\p{L}'’ ]+$/u.test(value)) return false;
  const folded = words.map(fold);
  if (NOT_FIRST_WORDS.has(folded[0]) || folded.some((word) => NOT_NAME_WORDS.has(word))) return false;
  return !findCity(value);
}

/** Quien recibe manda: «Recibe…», «a nombre de…», «Para el envío: …». */
const RECIPIENT_RE =
  /(?<![\p{L}])(?:a nombre de|quien recibe|recibe|destinatari[oa]|para el env[ií]o(?=\s*:))(?![\p{L}])/giu;

function findRecipient(text: string) {
  for (const marker of text.matchAll(RECIPIENT_RE)) {
    const after = text.slice(marker.index + marker[0].length);
    const found = /^([ \t]*:?\s*)(?:(?:es|la|el|señora?|sra?\.?)\s+)*([\p{L}'’ ]+)/iu.exec(after);
    if (!found) continue;
    const words: string[] = [];
    for (const word of found[2].trim().split(/\s+/)) {
      if (NOT_NAME_WORDS.has(fold(word))) break;
      words.push(word);
    }
    while (words.length && PARTICLES.has(fold(words[words.length - 1]))) words.pop();
    // «el portero recibe paquetes»: una sola palabra solo vale si está claro que es un nombre.
    const sure = found[1].includes(":") || fold(marker[0]) === "a nombre de";
    const name = words.join(" ");
    if (name && isName(name, sure ? 1 : 2)) return { name, index: marker.index };
  }
  return null;
}

/** Datos sacados de un párrafo pegado: con comas, en prosa, con etiquetas o por líneas. */
export function parseOrderText(text: string): OrderData {
  let email = "";
  let documentNumber = "";
  let documentType: OrderData["documentType"];
  const phones: string[] = [];
  let body = text
    .normalize("NFC")
    .replace(TEXT_EMAIL_RE, (_, value: string) => {
      email ||= value;
      return "\n";
    })
    .replace(TEXT_DOCUMENT_RE, (_, label: string, value: string) => {
      if (!documentNumber) {
        if (/^nit$/i.test(label)) documentType = "NIT";
        else if (/extranjer|^c\.?\s?e\.?$/i.test(label)) documentType = "CE";
        documentNumber = value;
      }
      return "\n";
    })
    .replace(TEXT_PHONE_LABELED_RE, (_, value: string) => {
      phones.push(value);
      return "\n";
    })
    .replace(TEXT_PHONE_RE, (value) => {
      phones.push(value);
      return "\n";
    })
    // «Nombre - cédula - celular»; «93 - 47» sigue siendo una dirección.
    .replace(/[ \t]+[-–—|](?=[ \t\n])/g, (dash: string, offset: number, all: string) =>
      /\d[a-z]?$/i.test(all.slice(0, offset)) && /^\s*\d/.test(all.slice(offset + dash.length)) ? dash : "\n",
    );
  // Con fijo y celular, gana el celular.
  const phone = phones.find((value) => /^(?:57)?3\d{9}$/.test(onlyDigits(value))) ?? phones[0] ?? "";

  // Solo la primera dirección se separa de lo que venga antes.
  const street = STREET_START_RE.exec(body);
  if (street) {
    const before = body.slice(0, street.index);
    const current = before.split(/[\n;,]/).pop()!.trim();
    if (!STREET_JOINED_RE.test(before) && !STREET_LINE_RE.test(current)) body = `${before}\n${body.slice(street.index)}`;
  }

  body = body
    .replace(SENTENCE_RE, "\n")
    .replace(PHRASE_RE, "\n")
    .replace(SPLIT_LABEL_RE, (match: string, offset: number, all: string) =>
      /(?:barrio|conjunto|edificio|avenida|av\.?)\s+$/i.test(all.slice(0, offset)) ? match : `\n${match}`,
    );

  const segments: string[] = [];
  for (const row of body.split(/[\n;]/)) {
    let joinable = false;
    for (const part of row.split(",")) {
      const value = stripProse(part);
      if (!value) continue;
      // «Andrés Gómez 1020304050»: el nombre y el número van aparte.
      const glued = /^([\p{L}'’ ]+?)[ \t-]+(\d[\d. ]*)$/u.exec(value);
      if (glued && isName(glued[1], 2)) {
        segments.push(glued[1], glued[2]);
        joinable = false;
        continue;
      }
      const last = segments.length - 1;
      if (joinable && isSameCity(segments[last], value)) segments[last] = `${segments[last]}, ${value}`;
      else segments.push(value);
      joinable = true;
    }
  }

  const lines: string[] = [];
  const bareNames = new Set<string>();
  let pastAddress = false;
  let awaiting = false;
  segments.forEach((segment, index) => {
    // Lo que sigue a una etiqueta sola («Ciudad», «Nombre:») es su valor.
    const isValue = awaiting;
    awaiting = false;
    const named = /^(?:(?:yo\s+)?soy|mi nombre es|me llamo|a nombre de|cliente\s*:|(?:quien )?recibe\s*:?)\s+(.+)$/iu.exec(
      segment,
    );
    if (named) {
      // «soy Oscar Peña de Cali». «de la Cruz» es apellido, no ciudad.
      const from = /^(?:yo\s+)?(?:soy|mi nombre|me llamo)/i.test(segment)
        ? /^(.+?)\s+de\s+(?!(?:la|las|los|el)\s)(.+)$/iu.exec(named[1])
        : null;
      if (from && isName(from[1], 1) && findCity(from[2])) {
        const geo = findCity(from[2])!;
        lines.push(`Nombre: ${from[1]}`, `Ciudad: ${geo.ciudad}, ${geo.departamento}`);
      } else if (isName(named[1], 1)) lines.push(`Nombre: ${named[1]}`);
      return;
    }
    // Un número solo: cédula si no parece precio ni teléfono fijo. Nunca se pasa tal cual.
    if (/^(?:es\s+)?[\d\s.+()$-]+$/i.test(segment)) {
      const raw = onlyDigits(segment);
      const price = segment.includes("$") || /(?:000|900)$/.test(raw) || PRICE_END_RE.test(segments[index - 1] ?? "");
      const date = /^20\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(raw);
      if (!documentNumber && !price && !date && raw.length >= 6 && raw.length <= 10 && !/^60[1-8]\d{7}$/.test(raw)) {
        documentNumber = raw;
      }
      return;
    }
    const labeled = LABEL_VALUE_RE.exec(segment);
    if (labeled) {
      const [, label, value] = labeled;
      if (!value) {
        awaiting = true;
        lines.push(segment);
        return;
      }
      pastAddress ||= /^direcci/i.test(label);
      // Barrio, apto y torre se guardan con su palabra.
      if (REFERENCE_RE.test(fold(label))) lines.push(`Referencia: ${label} ${value}`);
      else if (/^(?:ciudad|municipio)$/i.test(label)) lines.push(`${label}: ${value.replace(/^de\s+/i, "")}`);
      else lines.push(`${label}: ${value.replace(OWN_STREET_RE, "")}`);
      return;
    }
    const folded = fold(segment);
    if (STREET_LINE_RE.test(segment) || /#\s*\d/.test(segment)) {
      pastAddress = true;
      lines.push(segment);
    } else if (REFERENCE_RE.test(folded) || segment.includes(":") || isValue) {
      lines.push(segment);
    } else if (findCity(segment)) {
      const geo = findCity(segment)!;
      lines.push(`Ciudad: ${buscarMunicipio(segment) ? segment : `${geo.ciudad}, ${geo.departamento}`}`);
    } else if (buscarMunicipio(`${segment}, ${segments[index + 1] ?? ""}`) || /^(?:rionegro|la uni[oó]n)$/i.test(segment)) {
      lines.push(segment);
    } else if (!pastAddress && isName(segment, 2)) {
      // Los nombres van antes de la dirección; después suelen ser barrios.
      bareNames.add(segment);
    }
    // Lo demás se descarta: parseOrderData lo tomaría como nombre.
  });
  if (documentNumber) lines.push(`Cédula: ${documentNumber}`);
  if (phone) lines.push(`Celular: ${phone}`);
  if (email) lines.push(`Correo: ${email}`);

  const { data } = parseOrderData(lines.join("\n"));
  const recipient = findRecipient(text);
  // Un nombre suelto va con mayúsculas; si todo viene en minúsculas o quedan varios, no se adivina.
  const lowercase = text === text.toLowerCase();
  const candidates = [...bareNames].filter(
    (name) => lowercase || name.split(/\s+/).every((word) => PARTICLES.has(fold(word)) || /^\p{Lu}/u.test(word)),
  );
  const bareName = candidates.length === 1 ? candidates[0] : "";
  // Un nombre suelto solo cuenta si el texto trae algún otro dato.
  const chosen = recipient?.name ?? (!data.firstName && Object.values(data).some(Boolean) ? bareName : "");
  if (chosen) {
    const split = splitName(chosen);
    data.firstName = split.firstName;
    if (split.lastName) data.lastName = split.lastName;
    else if (recipient) delete data.lastName;
  }
  // «Laura del Pilar Gómez»: el segundo nombre compuesto no se va al apellido.
  const full = [data.firstName, data.lastName].filter(Boolean).join(" ");
  const compound =
    /^(\S+ (?:del (?:pilar|carmen|rosario|mar|socorro)|de (?:jes[uú]s|los [aá]ngeles|las mercedes|la paz|f[aá]tima|lourdes))) (.+)$/iu.exec(
      full,
    );
  if (compound) {
    data.firstName = compound[1];
    data.lastName = compound[2];
  }
  if (documentType && data.documentNumber) data.documentType = documentType;
  // Dos personas: lo de quien compra no se le pone a quien recibe.
  if (recipient && recipient.index > 0) {
    const own = parseOrderText(text.slice(recipient.index));
    // Con celular o cédula propios valen solo esos; sin ellos, se miran si antes había otra persona.
    const buyer = own.phone || own.documentNumber ? null : parseOrderText(text.slice(0, recipient.index));
    if (!buyer || (buyer.firstName && buyer.firstName !== data.firstName)) {
      delete data.phone;
      delete data.documentNumber;
      delete data.documentType;
      if (own.phone) data.phone = own.phone;
      if (own.documentNumber) data.documentNumber = own.documentNumber;
      if (own.documentType) data.documentType = own.documentType;
    }
  }
  const names = [data.firstName, data.lastName].filter(Boolean).join(" ").split(" ");
  if (names.length === 3 && data.firstName === names[0] && SECOND_NAMES.has(fold(names[1]))) {
    data.firstName = `${names[0]} ${names[1]}`;
    data.lastName = names[2];
  }
  // Solo si antes hay una vía con número: la ciudad pegada a la dirección o a las indicaciones.
  if (!data.ciudad && data.direccion && HAS_STREET_NUMBER_RE.test(data.direccion)) {
    for (const field of ["direccion", "referencia"] as const) {
      const found = data[field] ? splitTrailingCity(data[field]) : null;
      // La vía no puede quedarse sin su número.
      if (!found || (field === "direccion" && !HAS_STREET_NUMBER_RE.test(found.rest))) continue;
      data[field] = found.rest;
      data.departamento = found.departamento;
      data.ciudad = found.ciudad;
      break;
    }
  }
  return data;
}

/** Mensajes del cliente que se leen buscando datos; los más nuevos ganan. */
const SCAN_INBOUND = 30;

export function orderDataFromChat(messages: WhatsAppMessage[]): ChatOrderData {
  const inbound = messages.filter((message) => message.direction === "in" && message.text).slice(-SCAN_INBOUND);
  const data: OrderData = {};
  let labeled = false;
  for (const message of inbound) {
    const parsed = parseOrderData(message.text);
    if (parsed.found === 0) continue;
    Object.assign(data, parsed.data);
    if (parsed.labeled >= 2) labeled = true;
  }
  return { data, labeled };
}

export function hasOrderData(data: OrderData) {
  return Object.values(data).some(Boolean);
}
