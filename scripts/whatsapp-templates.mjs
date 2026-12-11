/**
 * Crea las plantillas de WhatsApp de Mora en Meta y las registra en el CRM
 * (`settings/crm.templates`) para que aparezcan en el botón «Plantilla» cuando
 * la ventana de 24 h está cerrada.
 *
 * Uso (desde web/):
 *   WABA_ID=1234567890 node scripts/whatsapp-templates.mjs
 *   ONLY=contacto_creadora WABA_ID=… node scripts/whatsapp-templates.mjs   # solo esas
 *
 * El WABA_ID es el «Identificador de la cuenta de WhatsApp Business» que
 * muestra Meta Business Suite → WhatsApp Manager (o developers.facebook.com →
 * app → WhatsApp → Configuración de la API). El token y el número salen de
 * `settings/growth`, igual que en producción.
 *
 * Es idempotente: si la plantilla ya existe en Meta, no la vuelve a crear;
 * en el CRM reemplaza la entrada del mismo nombre.
 *
 * Requiere FIREBASE_SERVICE_ACCOUNT_JSON en el entorno o en .env.local
 */
import { existsSync, readFileSync } from "node:fs";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const GRAPH = "https://graph.facebook.com/v21.0";

/**
 * Sin variables: el CRM las manda tal cual. Meta puede reclasificar la
 * categoría (allow_category_change); la que quede se guarda en el CRM porque
 * define el costo que muestra el panel.
 */
const TEMPLATES = [
  {
    name: "seguimiento_consulta",
    label: "Retomar",
    desk: "sales",
    category: "MARKETING",
    body:
      "Hola, soy Lina del equipo de Mora Ring. Vi tu mensaje, ¿deseas que continuemos con el proceso de compra?",
  },
  {
    name: "acompanamiento_carrito",
    label: "Acompañamiento",
    desk: "sales",
    category: "MARKETING",
    body:
      "¡Hola! 💜 Vimos que estabas a punto de llevarte tu Mora Ring y queríamos saber si podemos ayudarte con algo. ✨ ¿Tienes alguna duda sobre el producto, las tallas o el proceso de compra? ¡Estamos aquí para acompañarte! 🫶🏻",
  },
  {
    name: "retomar_compra",
    label: "Retomar compra",
    desk: "sales",
    category: "MARKETING",
    body:
      "Hola {{1}}, soy Lina de Mora Ring 💜\n\nHace unos días hablamos de tu Mora Ring y quería saber si aún te interesa. Te recuerdo que el envío y el medidor de talla son gratis, y puedes pagar a cuotas con Addi o Sistecrédito ✨\n\n¿Retomamos tu pedido?",
    examples: ["Ana"],
  },
  {
    name: "retomar_compra_general",
    label: "Retomar compra (sin nombre)",
    desk: "sales",
    category: "MARKETING",
    body:
      "Hola, soy Lina de Mora Ring 💜\n\nHace unos días hablamos de tu Mora Ring y quería saber si aún te interesa. Te recuerdo que el envío y el medidor de talla son gratis, y puedes pagar a cuotas con Addi o Sistecrédito ✨\n\n¿Retomamos tu pedido?",
  },
  {
    // Meta rechaza «¡Hola, {{1}}! 💜»: demasiadas variables para su longitud.
    name: "saludo_cliente",
    label: "Hola",
    desk: "both",
    category: "MARKETING",
    body: "¡Hola, {{1}}! ¿Cómo estás? 💜",
    examples: ["Ana"],
  },
  {
    name: "confirmar_talla_pedido",
    label: "Confirmar talla",
    desk: "sales",
    category: "UTILITY",
    body:
      "Hola {{1}}, soy Lina del equipo Mora Ring. Estamos preparando con mucho amor tu pedido 💜 y queríamos preguntarte si estás segura(o) de tu talla, ya que no manejamos cambios de talla. Podemos enviarte primero, totalmente gratis, un medidor de tallas para que estés segura(o).\n\n¿Estás segura(o) de tu talla o prefieres que te enviemos el medidor primero?",
    examples: ["Ana"],
  },
  {
    name: "talla_pendiente",
    label: "Talla pendiente",
    desk: "sales",
    category: "MARKETING",
    body:
      "Hola, soy de Mora. Quedamos pendientes de tu talla para apartar el anillo. ¿Ya pudiste medirte? Si quieres te mando el medidor.",
  },
  {
    name: "novedad_pedido",
    label: "Pedido",
    desk: "support",
    category: "UTILITY",
    body:
      "Hola, te escribo de Mora por tu pedido. Tengo una novedad y necesito confirmar un dato contigo. ¿Me respondes por aquí cuando puedas?",
  },
  {
    name: "contacto_creadora",
    label: "Creadora",
    desk: "creators",
    category: "MARKETING",
    body:
      "Hola {{1}}, soy Lina del equipo de Mora Ring 💜 Siguiendo nuestra conversación por Instagram, me gustaría coordinar contigo el envío de tu anillo y los demás detalles del contenido. ¿Te parece si lo hablamos por aquí?",
    examples: ["Ana"],
  },
  {
    name: "saludo_creadora",
    label: "Saludo",
    desk: "creators",
    category: "MARKETING",
    body: "¡Hola, {{1}}! 💜\n\nSoy Lina del equipo de Mora Ring, un gusto saludarte.",
    examples: ["Ana"],
  },
  {
    name: "buenos_dias_creadora",
    label: "Buenos días",
    desk: "creators",
    category: "MARKETING",
    body: "Hola {{1}}, buenos días 💜",
    examples: ["Ana"],
  },
  {
    name: "propuesta_creadora",
    label: "¿Te interesa la propuesta?",
    desk: "creators",
    category: "MARKETING",
    body:
      "Hola {{1}}, ¿cómo estás? Soy Lina, del equipo Mora Ring 💜 Quería saber si estás interesada en nuestra propuesta ✨",
    examples: ["Ana"],
  },
  {
    name: "retomar_creadora",
    label: "Retomar con Julio",
    desk: "creators",
    category: "MARKETING",
    body:
      "¡Hola, {{1}}! 💜\n\nMi nombre es Lina y hago parte del equipo de Mora Ring.\n\nRetomando la conversación que tuviste con nuestro líder de Marketing, Julio Noguera, nos encantaría comenzar a trabajar contigo, siguiendo lo que conversaron previamente.\n\n¡Nos hace mucha ilusión que hagas parte de Mora Ring! ✨\n\n¿Te parece si avanzamos? 💜",
    examples: ["Ana"],
  },
  {
    name: "experiencia_creadora",
    label: "Cómo vas",
    desk: "creators",
    category: "MARKETING",
    body:
      "¡Hola, {{1}}! 💜\n\nNos encantaría saber cómo vas con tu Mora Ring y cómo ha sido tu experiencia utilizándolo. ✨\n\n¿Qué tal te has sentido con él? ¿Has podido explorar sus funcionalidades y descubrir todo lo que tiene para ofrecerte?",
    examples: ["Ana"],
  },
  {
    name: "medidor_entregado_creadora",
    label: "Medidor entregado",
    desk: "creators",
    category: "UTILITY",
    body:
      "¡Hola, {{1}}! 💜\n\nTu medidor de talla ya fue entregado. ✨\n\nEstamos muy emocionados de que nos compartas tu talla para enviarte tu Mora Ring.\n\n¿Nos cuentas qué número te quedó? 🥰",
    examples: ["Ana"],
  },
  {
    name: "seguimiento_entrega",
    label: "Post-entrega",
    desk: "support",
    category: "UTILITY",
    body:
      "¡Hola {{1}}! 💜\n\n¡Esperamos que estés disfrutando de tu Mora Ring! ✨\n\nQueremos saber si tu pedido llegó correctamente y cómo ha sido tu primera experiencia con nosotros.\n\n¿Ya pudiste probar tu anillo y conectarlo con la app? Nos encantaría saber qué tal te ha ido y acompañarte en tus primeros días con Mora.\n\nRecuerda que estamos aquí para ayudarte con cualquier duda que tengas.\n\n¡Gracias por ser parte de Mora Ring!\n\nBaja tu marea. 🌊💜",
    examples: ["Ana"],
  },
];

/** Meta rechaza plantillas con variables si no trae un ejemplo por cada una. */
function bodyComponent(template) {
  return template.examples?.length
    ? { type: "BODY", text: template.body, example: { body_text: [template.examples] } }
    : { type: "BODY", text: template.body };
}

function loadServiceAccount() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()) {
    return JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
  }
  // Mismo archivo que usa la app en desarrollo (src/lib/firebaseAdmin.ts).
  if (existsSync(".secrets/firebase-admin.json")) {
    return JSON.parse(readFileSync(".secrets/firebase-admin.json", "utf8"));
  }
  const envPath = ".env.local";
  if (!existsSync(envPath)) throw new Error("Falta FIREBASE_SERVICE_ACCOUNT_JSON, .secrets/firebase-admin.json o .env.local");
  const line = readFileSync(envPath, "utf8")
    .split("\n")
    .find((row) => row.startsWith("FIREBASE_SERVICE_ACCOUNT_JSON="));
  let value = line ? line.slice("FIREBASE_SERVICE_ACCOUNT_JSON=".length).trim() : "";
  if ((value.startsWith("'") && value.endsWith("'")) || (value.startsWith('"') && value.endsWith('"'))) {
    value = value.slice(1, -1);
  }
  if (!value) throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON está vacío en .env.local");
  return JSON.parse(value);
}

async function graph(token, path, init) {
  const res = await fetch(`${GRAPH}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const data = await res.json();
  if (data.error) {
    const err = data.error;
    throw new Error(`${err.message}${err.error_user_msg ? ` · ${err.error_user_msg}` : ""} (code ${err.code})`);
  }
  return data;
}

async function main() {
  const wabaId = (process.env.WABA_ID ?? process.argv[2] ?? "").trim();
  if (!/^\d{10,20}$/.test(wabaId)) throw new Error("Pasa el WABA_ID (solo dígitos).");

  if (!getApps().length) initializeApp({ credential: cert(loadServiceAccount()) });
  const db = getFirestore();
  const growth = (await db.doc("settings/growth").get()).data() ?? {};
  const token = growth.whatsappAccessToken;
  if (!token) throw new Error("settings/growth no tiene whatsappAccessToken.");

  const existing = await graph(
    token,
    `${wabaId}/message_templates?fields=id,name,status,category,language,components&limit=200`,
  );
  const byName = new Map((existing.data ?? []).map((item) => [`${item.name}/${item.language}`, item]));

  const registered = [];
  const only = (process.env.ONLY ?? "").split(",").map((name) => name.trim()).filter(Boolean);
  for (const template of TEMPLATES.filter((item) => !only.length || only.includes(item.name))) {
    const key = `${template.name}/es`;
    let remote = byName.get(key);
    if (remote) {
      const remoteBody = (remote.components ?? []).find((c) => c.type === "BODY")?.text ?? "";
      if (remoteBody.trim() !== template.body.trim()) {
        // Editar vuelve a mandar la plantilla a revisión (PENDING). Máx. 10 ediciones/30 días.
        await graph(token, remote.id, {
          method: "POST",
          body: JSON.stringify({ components: [bodyComponent(template)] }),
        });
        remote = { ...remote, status: "PENDING" };
        console.log(`✎ ${template.name} editada en Meta (PENDING, ${remote.category})`);
      } else {
        console.log(`· ${template.name} ya existe (${remote.status}, ${remote.category})`);
      }
    } else {
      const created = await graph(token, `${wabaId}/message_templates`, {
        method: "POST",
        body: JSON.stringify({
          name: template.name,
          language: "es",
          category: template.category,
          allow_category_change: true,
          components: [bodyComponent(template)],
        }),
      });
      remote = { status: created.status, category: created.category ?? template.category };
      console.log(`✔ ${template.name} creada (${remote.status}, ${remote.category})`);
    }
    const category = String(remote.category ?? template.category).toLowerCase();
    registered.push({
      id: template.name,
      name: template.name,
      language: "es",
      label: template.label,
      desk: template.desk,
      billingCategory: category === "utility" || category === "authentication" ? category : "marketing",
      body: template.body,
      variables: new Set(template.body.match(/\{\{\d+\}\}/g) ?? []).size,
    });
  }

  const crmRef = db.doc("settings/crm");
  const current = (await crmRef.get()).data() ?? {};
  const kept = (Array.isArray(current.templates) ? current.templates : []).filter(
    (item) => !registered.some((next) => next.name === item.name && next.language === item.language),
  );
  await crmRef.set({ templates: [...kept, ...registered], updatedAt: Date.now() }, { merge: true });
  console.log(`CRM: ${registered.length} plantillas registradas en settings/crm.`);
  console.log("Meta las revisa; hasta que estén APPROVED el envío falla con un error claro del panel.");
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
