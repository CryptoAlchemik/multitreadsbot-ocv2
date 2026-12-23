import { config } from "../config.js";

export type AskContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface AskChatMessage {
  role: "system" | "user" | "assistant";
  content: string | AskContentPart[];
}

export class AskLlmError extends Error {}

function authHeaders(): Record<string, string> {
  return {
    "Content-Type": "application/json",
    ...(config.ask.apiKey ? { Authorization: `Bearer ${config.ask.apiKey}` } : {}),
  };
}

/** Direct chat-completions call: no OpenCode session, tools or OpenCode system prompts are involved. */
export async function askCompletion(model: string, messages: AskChatMessage[]): Promise<string> {
  const response = await fetch(`${config.ask.apiUrl}/chat/completions`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({
      model,
      messages,
      max_tokens: config.ask.maxOutputTokens,
      stream: false,
    }),
    signal: AbortSignal.timeout(config.ask.timeoutMs),
  });
  if (!response.ok) {
    throw new AskLlmError(`LLM request failed with HTTP ${response.status}`);
  }
  const body = (await response.json()) as {
    choices?: { message?: { content?: unknown } }[];
  };
  const content = body.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new AskLlmError("LLM returned an empty answer");
  }
  return content.trim();
}

export async function listAskModels(): Promise<string[]> {
  const response = await fetch(`${config.ask.apiUrl}/models`, {
    headers: authHeaders(),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new AskLlmError(`Model list request failed with HTTP ${response.status}`);
  }
  const body = (await response.json()) as { data?: { id?: unknown }[] };
  return (body.data ?? [])
    .map((item) => item.id)
    .filter((id): id is string => typeof id === "string")
    .sort();
}
