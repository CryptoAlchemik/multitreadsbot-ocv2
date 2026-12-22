import fs from "node:fs";
import { config } from "../config.js";
import { logger } from "../utils/logger.js";

export const DEFAULT_ASK_SYSTEM_PROMPT = [
  "You are a concise, accurate assistant answering inside a Telegram group chat.",
  "Reply in the language of the user's message.",
  "Be direct: give the answer first, then the reasoning.",
  "When asked to explain or verify a claim, state what is true, what is doubtful, and give proofs: concrete facts, sources or reproducible reasoning.",
  "Never invent sources. If you are not sure, say so.",
  "Use plain Markdown, keep answers short enough for a chat message.",
].join("\n");

export const DEFAULT_ASK_TASK =
  "Explain the content of the message above and give proofs: facts, sources or reasoning that confirm or refute it.";

let cache: { path: string; mtimeMs: number; text: string } | null = null;

/** The prompt lives in the agent-kit repo; the file is re-read whenever its mtime changes. */
export function loadAskSystemPrompt(filePath = config.ask.systemPromptPath): string {
  try {
    const stat = fs.statSync(filePath);
    if (cache && cache.path === filePath && cache.mtimeMs === stat.mtimeMs) {
      return cache.text;
    }
    const text = fs.readFileSync(filePath, "utf8").trim();
    if (text) {
      cache = { path: filePath, mtimeMs: stat.mtimeMs, text };
      return text;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      logger.warn(`[Ask] Cannot read system prompt ${filePath}, using the built-in one`, error);
    }
  }
  return DEFAULT_ASK_SYSTEM_PROMPT;
}

export function resetAskPromptCacheForTests(): void {
  cache = null;
}
