/** Cliente mínimo de OpenAI (chat completions, fetch, sin SDK). Misma clave y modelo que Morita de la app. */
const API = "https://api.openai.com/v1/chat/completions";
const TIMEOUT_MS = 45_000;

/** Igual que la Morita de la app (`app-backend`). Se cambia con MORITA_MODEL. */
export function moritaModel() {
  return process.env.MORITA_MODEL?.trim() || "gpt-6-luna";
}

export function moritaConfigured() {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

export type LlmMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type ToolDef = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

export async function callLlm(input: {
  messages: LlmMessage[];
  tools?: ToolDef[];
  maxTokens: number;
}): Promise<{ content: string; toolCalls: ToolCall[] }> {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) {
    throw Object.assign(new Error("Morita aún no tiene la clave de IA (OPENAI_API_KEY)."), { status: 503 });
  }
  const effort = process.env.MORITA_REASONING?.trim() || "none";
  const body: Record<string, unknown> = {
    model: moritaModel(),
    messages: input.messages,
    max_completion_tokens: input.maxTokens,
    store: false,
    ...(input.tools?.length ? { tools: input.tools } : {}),
  };
  if (effort !== "off") body.reasoning_effort = effort;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(API, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw Object.assign(new Error(`La IA no respondió (HTTP ${res.status}).`), { status: 502 });
    }
    const data = (await res.json()) as {
      choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[];
    };
    const message = data.choices?.[0]?.message;
    return { content: (message?.content ?? "").trim(), toolCalls: message?.tool_calls ?? [] };
  } finally {
    clearTimeout(timer);
  }
}
