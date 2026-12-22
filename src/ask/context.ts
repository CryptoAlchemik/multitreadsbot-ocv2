import { config } from "../config.js";
import type { AskChatMessage } from "./llm.js";
import type { AskNode } from "./store.js";

/** Keeps the newest turns that fit the budget; the history always starts with a user turn. */
export function buildAskMessages(
  systemPrompt: string,
  chain: readonly AskNode[],
  userContent: string,
  limits = { maxNodes: config.ask.maxContextNodes, maxChars: config.ask.maxContextChars },
): AskChatMessage[] {
  let history = chain.slice(-limits.maxNodes);
  let chars = history.reduce((sum, node) => sum + node.content.length, 0) + userContent.length;
  while (history.length > 0 && chars > limits.maxChars) {
    chars -= history[0].content.length;
    history = history.slice(1);
  }
  while (history.length > 0 && history[0].role !== "user") {
    history = history.slice(1);
  }
  return [
    { role: "system", content: systemPrompt },
    ...history.map((node): AskChatMessage => ({ role: node.role, content: node.content })),
    { role: "user", content: userContent },
  ];
}

export interface AskParsed {
  /** Text after "/ask", empty when the message is a plain reply. */
  args: string;
  isCommand: boolean;
}

export function parseAskText(text: string): AskParsed | null {
  const match = /^\/ask(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (match) {
    return { args: (match[1] ?? "").trim(), isCommand: true };
  }
  if (text.trim().startsWith("/")) {
    return null;
  }
  return { args: text.trim(), isCommand: false };
}

export function composeAskUserContent(params: {
  args: string;
  quoted?: { author: string; text: string };
  defaultTask: string;
  isContinuation: boolean;
}): string | null {
  const { args, quoted, defaultTask, isContinuation } = params;
  if (isContinuation) {
    return args || null;
  }
  if (quoted) {
    return `Message from ${quoted.author}:\n"""\n${quoted.text}\n"""\n\n${args || defaultTask}`;
  }
  return args || null;
}
