import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import test from "node:test";

type Next = (target: string, context: unknown) => { url?: string; format?: string };
// Los tipos de Node instalados son anteriores a `registerHooks`.
const { registerHooks } = nodeModule as unknown as {
  registerHooks: (hooks: {
    resolve: (specifier: string, context: unknown, next: Next) => object;
    load: (url: string, context: unknown, next: Next) => object;
  }) => void;
};

// node --test no conoce el alias `@/` ni los import de JSON sin atributo.
const src = new URL("../", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    if (!specifier.startsWith("@/")) return next(specifier, context);
    const base = new URL(specifier.slice(2), src);
    const url = existsSync(new URL(`${base.href}.ts`)) ? `${base.href}.ts` : base.href;
    return { url, shortCircuit: true };
  },
  load(url, context, next) {
    if (!url.endsWith(".json")) return next(url, context);
    return { format: "module", source: `export default ${readFileSync(new URL(url), "utf8")}`, shortCircuit: true };
  },
});

// @ts-expect-error node:test carga el .ts directo; tsc no admite esa extensión
const { parseOrderData, parseOrderText } = await import("./orderData.ts");

const medellin = { departamento: "ANTIOQUIA", ciudad: "MEDELLÍN" };
const laura = {
  firstName: "Laura",
  lastName: "Gómez",
  documentNumber: "1032456789",
  phone: "3101234567",
  email: "laura@gmail.com",
  ...medellin,
};

test("párrafo con comas", () => {
  assert.deepEqual(
    parseOrderText(
      "Laura Gómez, C.C. 1.032.456.789, +57 310 123 4567, laura@gmail.com, Cra. 43A No. 1-50, apto 301, Medellín, Antioquia",
    ),
    { ...laura, direccion: "Cra. 43A No. 1-50", referencia: "apto 301" },
  );
});

test("párrafo en prosa", () => {
  assert.deepEqual(
    parseOrderText(
      "Hola, mi nombre es Laura Gómez. Mi cédula es 1032456789 y mi celular es 3101234567. Mi correo es laura@gmail.com. Vivo en Medellín, Antioquia en la Calle 10 con carrera 43.",
    ),
    { ...laura, direccion: "Calle 10 con carrera 43" },
  );
});

test("etiquetas en una sola línea", () => {
  assert.deepEqual(
    parseOrderText(
      "Nombre completo: Laura Gómez cédula de ciudadanía 1032456789 número de celular 3101234567 correo electrónico laura@gmail.com ciudad Medellín dirección de envío Calle 10 # 20-30 barrio Laureles",
    ),
    { ...laura, direccion: "Calle 10 # 20-30", referencia: "barrio Laureles" },
  );
});

test("con saltos de línea y etiqueta suelta", () => {
  assert.deepEqual(
    parseOrderText("Laura Gómez\nCédula:\n1032456789\nCel 310 123 4567\nlaura@gmail.com\nMedellín\nCalle 10 # 20-30"),
    { ...laura, direccion: "Calle 10 # 20-30" },
  );
});

test("Bogotá, D.C. y Rionegro, Antioquia se mantienen", () => {
  assert.equal(parseOrderText("Ana Ruiz, Cl. 100 # 15-20, Bogotá, D.C.").ciudad, "BOGOTÁ, D.C.");
  const rionegro = parseOrderText("Ana Ruiz, 3101234567, Rionegro, Antioquia");
  assert.equal(rionegro.ciudad, "RIONEGRO");
  assert.equal(rionegro.departamento, "ANTIOQUIA");
});

test("nombre con partículas y dirección pegada a la prosa", () => {
  const data = parseOrderText("soy Laura del Pilar Gómez y vivo en Medellín Carrera 43 # 1-50");
  assert.equal(data.firstName, "Laura del Pilar");
  assert.equal(data.lastName, "Gómez");
  assert.equal(data.direccion, "Carrera 43 # 1-50");
  assert.equal(data.ciudad, "MEDELLÍN");
});

test("torre y apto se guardan, y «la Cra» queda limpia", () => {
  const data = parseOrderText("Juan Pérez, mi dirección es la Cra 7 No. 45-10 torre 2 apto 501");
  assert.equal(data.direccion, "Cra 7 No. 45-10");
  assert.equal(data.referencia, "torre 2 · apto 501");
});

test("la ciudad pegada al final de la dirección se separa", () => {
  const cases = [
    ["Calle 10 # 5-20 Medellín", "Calle 10 # 5-20", "MEDELLÍN"],
    ["Cra 7 No. 45-10 Bogotá D.C.", "Cra 7 No. 45-10", "BOGOTÁ, D.C."],
    ["Calle 10 # 5-20 en Medellín", "Calle 10 # 5-20", "MEDELLÍN"],
    ["Carrera 50 # 49-12 Rionegro Antioquia", "Carrera 50 # 49-12", "RIONEGRO"],
    ["Av. 6N # 23-45 Santiago de Cali", "Av. 6N # 23-45", "SANTIAGO DE CALI"],
  ];
  for (const [text, direccion, ciudad] of cases) {
    const data = parseOrderText(`Laura Gómez, 3101234567, ${text}`);
    assert.equal(data.direccion, direccion, text);
    assert.equal(data.ciudad, ciudad, text);
    assert.ok(data.departamento, text);
  }
  const data = parseOrderText("Calle 10 # 5-20 barrio Laureles Medellín");
  assert.equal(data.referencia, "barrio Laureles");
  assert.equal(data.ciudad, "MEDELLÍN");
});

test("un nombre de vía o de barrio no es la ciudad", () => {
  for (const text of [
    "Avenida Boyacá",
    "Calle 80 Avenida Boyacá",
    "Calle 10 barrio Antioquia",
    "Carrera 7 Sur",
    "Calle 13 # 2-3 Avenida Ciudad de Cali",
    "Calle 10 # 5-20 barrio Caldas",
    "Calle 10 # 5-20 Rionegro",
  ]) {
    assert.equal(parseOrderText(text).ciudad, undefined, text);
  }
});

const parsed = (text: string) => {
  const d = parseOrderText(text);
  return [d.firstName, d.lastName, d.documentNumber, d.phone, d.ciudad];
};

test("E1: «Recibe», «ced», TI y «número» + celular", () => {
  assert.deepEqual(parsed("Recibe Ana María de la Cruz, ced 1143222111, número 3004445566"), [
    "Ana María", "de la Cruz", "1143222111", "3004445566", undefined,
  ]);
  assert.equal(parseOrderText("Sofía Herrera, TI 1001002003").documentNumber, "1001002003");
});

test("E2: separa por « - » y un saludo nunca es nombre", () => {
  assert.deepEqual(parsed("Buen día. Datos: Mauricio Ortiz Peña - 79456123 - 3176665544 - Cúcuta"), [
    "Mauricio", "Ortiz Peña", "79456123", "3176665544", "SAN JOSÉ DE CÚCUTA",
  ]);
  assert.deepEqual(parsed("Buen día\n3101234567"), [undefined, undefined, undefined, "3101234567", undefined]);
  assert.equal(parseOrderText("Ana Ruiz, Cra 15 # 93 - 47").direccion, "Cra 15 # 93 - 47");
});

test("E3: «Ciudad Departamento» sin coma es ciudad, nunca nombre", () => {
  assert.deepEqual(
    parsed("Cliente: Paola Andrea Salazar, NIT 900123456-7, celular 3108887766, Villavicencio Meta, km 3"),
    ["Paola Andrea", "Salazar", "900123456", "3108887766", "VILLAVICENCIO"],
  );
  for (const [text, ciudad] of [["Manizales Caldas", "MANIZALES"], ["Ibagué Tolima", "IBAGUÉ"], ["Cali Valle", "SANTIAGO DE CALI"]]) {
    assert.deepEqual(parsed(`${text}\n3101234567`), [undefined, undefined, undefined, "3101234567", ciudad], text);
  }
});

test("E4: «somos de …» deja solo la ciudad", () => {
  assert.deepEqual(parseOrderText("Buenas, somos de Medellín Antioquia, gracias"), medellin);
});

test("E5: un número suelto terminado en 000 o 900 no es cédula", () => {
  for (const price of ["1299000", "1299900"]) {
    assert.equal(parseOrderText(`Laura Gómez, 3101234567, ${price}`).documentNumber, undefined);
  }
});

test("E6: entre fijo y celular gana el celular", () => {
  assert.equal(parseOrderText("tel 6068881234, whatsapp 3145556677").phone, "3145556677");
});

test("E7: con dos personas quedan los datos de quien recibe", () => {
  const two = "Yo soy Julián Torres cc 1098765432, celular 3011112222. Enviar a nombre de Camila Vargas";
  assert.deepEqual(parsed(`${two}, cel 3023334444`), ["Camila", "Vargas", undefined, "3023334444", undefined]);
  assert.deepEqual(parsed(two), ["Camila", "Vargas", undefined, undefined, undefined]);
});

test("«Recibe», «Cliente» y «Para el envío» + celular dan el nombre", () => {
  for (const intro of ["Recibe:", "Cliente:", "Para el envío:"]) {
    assert.deepEqual(parsed(`${intro} Ana Ruiz, cel 3101234567`), ["Ana", "Ruiz", undefined, "3101234567", undefined], intro);
  }
});

test("nombre pegado antes de los números", () => {
  assert.deepEqual(parsed("Andrés Felipe Gómez 1020304050 3209998877"), [
    "Andrés Felipe", "Gómez", "1020304050", "3209998877", undefined,
  ]);
});

test("vía con nombre y número: la ciudad del final se separa", () => {
  const data = parseOrderText("Av Caracas # 45-12 Bogotá");
  assert.equal(data.direccion, "Av Caracas # 45-12");
  assert.equal(data.ciudad, "BOGOTÁ, D.C.");
});

test("las frases sueltas no son nombre", () => {
  const before = [
    "Quedo atento\n",
    "Muy amable\n",
    "Te comparto info, ",
    "Color dorado, ",
    "Con mucho gusto, ",
    "Talla 8, color negro mate, ",
    "Muchas gracias\nQuedo atenta\n",
  ];
  for (const phrase of before) {
    const data = parseOrderText(`${phrase}Oscar Peña, 3019998877`);
    assert.deepEqual([data.firstName, data.lastName], ["Oscar", "Peña"], phrase);
  }
  assert.equal(parseOrderText("quedo pendiente\n3019998877").firstName, undefined);
});

test("varios candidatos a nombre, o varios en minúsculas, quedan vacíos", () => {
  assert.equal(parseOrderText("Oscar Peña, Rosa Díaz, 3019998877").firstName, undefined);
  assert.equal(parseOrderText("oscar peña, rosa díaz, 3019998877").firstName, undefined);
  assert.equal(parseOrderText("oscar peña, 3019998877").firstName, "oscar");
});

test("«soy … de Cali» separa la ciudad", () => {
  assert.deepEqual(parsed("soy Oscar Peña de Cali"), ["Oscar", "Peña", undefined, undefined, "SANTIAGO DE CALI"]);
  assert.deepEqual(parsed("Me llamo Oscar Peña y quiero el anillo dorado, 3019998877").slice(0, 2), ["Oscar", "Peña"]);
});

test("el celular y la cédula de quien compra no pasan a quien recibe", () => {
  for (const buyer of ["Compra: Oscar Peña", "Compra Oscar Peña", "Oscar"]) {
    const text = `${buyer} cc 80123456 cel 3019998877 correo oscar@x.com. Recibe: Rosa Díaz cel 3151112233, Tunja`;
    assert.deepEqual(parsed(text), ["Rosa", "Díaz", undefined, "3151112233", "TUNJA"], buyer);
  }
});

test("una fecha suelta no es cédula", () => {
  assert.equal(parseOrderText("Oscar Peña\n3019998877\n20261224").documentNumber, undefined);
});

test("NIT y cédula de extranjería dicen su tipo", () => {
  const cases = [
    ["NIT 900123456-7", "NIT", "900123456"],
    ["CE 1234567", "CE", "1234567"],
    ["C.E. 1234567", "CE", "1234567"],
    ["cédula de extranjería No. 1234567", "CE", "1234567"],
    ["Documento: CE 1234567", "CE", "1234567"],
    ["cc 1234567", undefined, "1234567"],
  ];
  for (const [text, type, number] of cases) {
    const data = parseOrderText(`Oscar Peña, ${text}, 3019998877`);
    assert.deepEqual([data.documentType, data.documentNumber], [type, number], text);
    assert.deepEqual([data.firstName, data.lastName], ["Oscar", "Peña"], text);
  }
});

test("un precio o un fijo no son cédula", () => {
  for (const text of ["899.000", "$899.000", "total: 899.000", "Valor, 899000", "precio\n899000", "6041234567"]) {
    assert.equal(parseOrderText(`Laura Gómez, 3101234567, ${text}`).documentNumber, undefined, text);
  }
});

test("un número suelto no pisa la cédula etiquetada", () => {
  assert.equal(parseOrderText("99887766, cédula 1032456789").documentNumber, "1032456789");
  assert.equal(parseOrderText("Laura Gómez, 1032456789").documentNumber, "1032456789");
});

test("texto sin datos", () => {
  assert.deepEqual(parseOrderText("Hola, quiero un anillo, gracias"), {});
  assert.deepEqual(parseOrderText(""), {});
});

test("parseOrderData sigue igual: plantilla del chat", () => {
  assert.deepEqual(
    parseOrderData("Nombre: Laura Gómez\nCédula: 1.032.456.789\nCelular: 310 123 4567\nCiudad: Medellín\nBarrio: Laureles"),
    {
      data: {
        firstName: "Laura",
        lastName: "Gómez",
        documentNumber: "1032456789",
        phone: "3101234567",
        ...medellin,
        referencia: "Barrio Laureles",
      },
      found: 7,
      labeled: 5,
    },
  );
});

test("parseOrderData sigue igual: líneas sueltas y charla", () => {
  assert.deepEqual(parseOrderData("Laura Gómez\n3101234567\nCra 43 # 1-50").data, {
    firstName: "Laura",
    lastName: "Gómez",
    phone: "3101234567",
    direccion: "Cra 43 # 1-50",
  });
  assert.equal(parseOrderData("Laura Gómez").found, 0);
});
