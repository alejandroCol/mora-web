import type { StaffRole } from "@/commerce/roles";
import type { MoritaMessage } from "@/commerce/morita";
import { callClaude, textOf, type Block, type LlmMessage } from "./llm";
import { MORITA_TOOLS, runMoritaTool } from "./tools";

/** Prompt corto y fijo (se cachea). Lo no obvio del negocio va aquí; el resto lo averigua con las herramientas. */
const SYSTEM = `Eres Morita, analista de Mora Ring (anillos inteligentes, Colombia). Hablas con el super admin. Español, corto, tablas para números, sin relleno. Montos en COP.
Solo lees datos (herramientas consultar/contar/ventas); no puedes escribir ni enviar nada. Si piden cambiar algo, di que se hace en el panel.
Reglas: para ventas usa "ventas". Venta = pedido pagado en adelante, sin cortesías. modelo aero=Mora Pro, titan=Mora Ultra. Talla 0 = aún con medidor. orders: status, items[], totals.total, paidAt, createdAt (ms). whatsappConversations: status(new|interested|quoted|sold|closed), desk, interest, lastInboundAt, lastAt (ms).
Eficiencia: contar antes de listar; pide solo los "fields" necesarios; límites pequeños. No muestres datos personales salvo que pregunten por una persona. Si no hay datos, dilo; no inventes.`;

const MAX_TURNS = 5;
const MAX_HISTORY = 10;

export async function moritaChat(history: MoritaMessage[], role: StaffRole) {
  const messages: LlmMessage[] = history.slice(-MAX_HISTORY).map((m) => ({
    role: m.role,
    content: m.content.slice(0, 2000),
  }));
  if (!messages.length || messages[messages.length - 1].role !== "user") {
    throw Object.assign(new Error("Escribe una pregunta."), { status: 400 });
  }
  const tools = MORITA_TOOLS.map((tool, index) =>
    index === MORITA_TOOLS.length - 1 ? { ...tool, cache_control: { type: "ephemeral" as const } } : tool,
  );

  let queries = 0;
  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    // En la última vuelta no hay herramientas: Morita debe contestar con lo que ya tiene.
    const last = turn === MAX_TURNS - 1;
    const response = await callClaude({ system: SYSTEM, messages, tools: last ? undefined : tools, maxTokens: 900 });
    const calls = response.content.filter((b): b is Extract<Block, { type: "tool_use" }> => b.type === "tool_use");
    if (!calls.length) return { reply: textOf(response.content) || "No tengo respuesta.", queries };

    messages.push({ role: "assistant", content: response.content });
    const results: Block[] = [];
    for (const [index, call] of calls.entries()) {
      if (index >= 2) {
        results.push({ type: "tool_result", tool_use_id: call.id, content: "Omitida: máximo 2 consultas por vuelta.", is_error: true });
        continue;
      }
      queries += 1;
      try {
        results.push({ type: "tool_result", tool_use_id: call.id, content: await runMoritaTool(call.name, call.input, role) });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Falló la consulta.";
        results.push({ type: "tool_result", tool_use_id: call.id, content: message.slice(0, 300), is_error: true });
      }
    }
    messages.push({ role: "user", content: results });
  }
  return { reply: "La consulta fue muy larga. Hazla más específica (fechas, un modelo).", queries };
}
