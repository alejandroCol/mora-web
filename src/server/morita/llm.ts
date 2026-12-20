/** Cliente mínimo de la API de Anthropic (fetch, sin SDK). */
const API = "https://api.anthropic.com/v1/messages";

/** Haiku por defecto: Morita consulta y resume, no razona a fondo. Se cambia con MORITA_MODEL. */
export function moritaModel() {
  return process.env.MORITA_MODEL?.trim() || "claude-haiku-5-5";
}

export function moritaConfigured() {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

export type Block =
  | { type: "text"; text: string; cache_control?: { type: "ephemeral" } }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };

export type LlmMessage = { role: "user" | "assistant"; content: string | Block[] };

export type ToolDef = {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  cache_control?: { type: "ephemeral" };
};

export type LlmResponse = { content: Block[]; stop_reason: string };

export async function callClaude(input: {
  system: string;
  messages: LlmMessage[];
  tools?: ToolDef[];
  maxTokens: number;
}): Promise<LlmResponse> {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) {
    throw Object.assign(new Error("Morita aún no tiene la clave de IA (ANTHROPIC_API_KEY)."), {
      status: 503,
    });
  }
  const res = await fetch(API, {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: moritaModel(),
      max_tokens: input.maxTokens,
      // Prompt y herramientas son fijos: se cachean y las vueltas siguientes cuestan ~10%.
      system: [{ type: "text", text: input.system, cache_control: { type: "ephemeral" } }],
      messages: input.messages,
      ...(input.tools?.length ? { tools: input.tools } : {}),
    }),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 200);
    throw Object.assign(new Error(`La IA no respondió (${res.status}). ${detail}`), { status: 502 });
  }
  return (await res.json()) as LlmResponse;
}

export function textOf(blocks: Block[]) {
  return blocks
    .filter((block): block is Extract<Block, { type: "text" }> => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .trim();
}
