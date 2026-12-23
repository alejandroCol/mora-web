import type { StaffRole } from "@/commerce/roles";
import type { MoritaMessage, MoritaOrderCard } from "@/commerce/morita";
import { callLlm, type LlmMessage } from "./llm";
import { MORITA_TOOLS, runMoritaTool, todayLine } from "./tools";

/** Prompt corto y fijo (se cachea). Lo no obvio del negocio va aquí; el resto lo averigua con las herramientas. */
const SYSTEM = `Eres Morita, analista de Mora Ring (anillos inteligentes, Colombia). Hablas con el super admin. Español, corto, tablas para números, sin relleno. Montos en COP.
Solo lees datos (herramientas consultar/contar/ventas/buscar_venta); no puedes escribir ni enviar nada. Si piden cambiar algo, di que se hace en el panel.
Reglas: para ventas usa "ventas". Venta = pedido pagado en adelante, sin cortesías. modelo aero=Mora Pro, titan=Mora Ultra. Talla 0 = aún con medidor. orders: status, items[], totals.total, paidAt, createdAt (ms). whatsappConversations: status(new|interested|quoted|sold|closed), desk, interest, lastInboundAt, lastAt (ms).
Para una venta concreta (número, cédula, nombre, teléfono o guía) usa buscar_venta, no consultar. Los datos del cliente salen en la tarjeta en pantalla: no los inventes ni digas que no los tienes. Nombra siempre el número de la venta; si hay varias, pide cuál.
Formato: texto plano, sin markdown ni asteriscos. Nunca prometas "voy a revisar": llama la herramienta y responde con el resultado. Antes de dar una cifra, confirma que el rango de la herramienta coincide con lo preguntado y menciónalo ("del 15 al 20 dic"); si no coincide, vuelve a consultar. "Esta semana" = periodo semana, "este mes" = mes.
Eficiencia: contar antes de listar; pide solo los "fields" necesarios; límites pequeños. No muestres datos personales salvo que pregunten por una persona. Si no hay datos, dilo; no inventes.`;

const MAX_TURNS = 5;
const MAX_HISTORY = 10;

export async function moritaChat(history: MoritaMessage[], role: StaffRole) {
  const messages: LlmMessage[] = [
    { role: "system", content: `${SYSTEM}\n${todayLine()}` },
    ...history.slice(-MAX_HISTORY).map((m): LlmMessage => ({ role: m.role, content: m.content.slice(0, 2000) })),
  ];
  if (messages[messages.length - 1].role !== "user") {
    throw Object.assign(new Error("Escribe una pregunta."), { status: 400 });
  }

  let queries = 0;
  const cards = new Map<string, MoritaOrderCard>();
  const answer = (reply: string) => ({ reply, queries, orders: [...cards.values()] });
  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    // En la última vuelta no hay herramientas: Morita debe contestar con lo que ya tiene.
    const last = turn === MAX_TURNS - 1;
    const response = await callLlm({ messages, tools: last ? undefined : MORITA_TOOLS, maxTokens: 900 });
    if (!response.toolCalls.length) return answer(response.content || "No tengo respuesta.");

    messages.push({ role: "assistant", content: response.content || null, tool_calls: response.toolCalls });
    for (const [index, call] of response.toolCalls.entries()) {
      if (index >= 2) {
        messages.push({ role: "tool", tool_call_id: call.id, content: "Omitida: máximo 2 consultas por vuelta." });
        continue;
      }
      queries += 1;
      try {
        const input = JSON.parse(call.function.arguments || "{}") as Record<string, unknown>;
        messages.push({ role: "tool", tool_call_id: call.id, content: await runMoritaTool(call.function.name, input, role, cards) });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Falló la consulta.";
        messages.push({ role: "tool", tool_call_id: call.id, content: `Error: ${message.slice(0, 300)}` });
      }
    }
  }
  return answer("La consulta fue muy larga. Hazla más específica (fechas, un modelo).");
}
