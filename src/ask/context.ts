import { config } from "../config.js";
import type { AskChatMessage, AskContentPart } from "./llm.js";
import type { AskImage, AskNode } from "./store.js";

const IMAGE_OMITTED_NOTE = "\n[image omitted: too many images in this branch]";

function withImages(text: string, images: readonly AskImage[]): string | AskContentPart[] {
  if (images.length === 0) {
    return text;
  }
  return [
    { type: "text", text },
    ...images.map(
      (image): AskContentPart => ({
        type: "image_url",
        image_url: { url: `data:${image.mime};base64,${image.data.toString("base64")}` },
      }),
    ),
  ];
}

/** Keeps the newest turns that fit the budget; the history always starts with a user turn. */
export function buildAskMessages(
  systemPrompt: string,
  chain: readonly AskNode[],
  userContent: string,
  userImages: readonly AskImage[] = [],
  limits = {
    maxNodes: config.ask.maxContextNodes,
    maxChars: config.ask.maxContextChars,
    maxImages: config.ask.maxImages,
  },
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
    ...toHistoryMessages(history, Math.max(0, limits.maxImages - userImages.length)),
    { role: "user", content: withImages(userContent, userImages.slice(0, limits.maxImages)) },
  ];
}

function toHistoryMessages(history: readonly AskNode[], imageBudget: number): AskChatMessage[] {
  let left = imageBudget;
  const out: AskChatMessage[] = [];
  for (const node of [...history].reverse()) {
    const nodeImages = node.images ?? [];
    const keep = Math.min(nodeImages.length, left);
    left -= keep;
    const kept = nodeImages.slice(nodeImages.length - keep);
    const text = keep < nodeImages.length ? node.content + IMAGE_OMITTED_NOTE : node.content;
    out.unshift({ role: node.role, content: withImages(text, kept) });
  }
  return out;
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
  hasImages?: boolean;
}): string | null {
  const { args, quoted, defaultTask, isContinuation, hasImages = false } = params;
  if (isContinuation) {
    return args || (hasImages ? "See the attached image." : null);
  }
  if (quoted) {
    return `Message from ${quoted.author}:\n"""\n${quoted.text}\n"""\n\n${args || defaultTask}`;
  }
  if (hasImages) {
    return args || defaultTask;
  }
  return args || null;
}
