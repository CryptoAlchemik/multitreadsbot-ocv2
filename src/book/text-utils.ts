import path from "node:path";
import type { Context, InputFile } from "grammy";
import { getTelegramRetryAfterMs } from "../bot/utils/send-with-markdown-fallback.js";

export function truncateCodePoints(str: string, maxLen: number, ellipsis?: string): string {
  const chars = Array.from(str);
  if (chars.length <= maxLen) return str;
  if (!ellipsis) {
    return chars.slice(0, maxLen).join("");
  }
  const elChars = Array.from(ellipsis);
  const keep = Math.max(0, maxLen - elChars.length);
  return chars.slice(0, keep).join("") + ellipsis;
}

export function sanitizeSourceFileName(rawName: string | undefined, ext: string): string {
  const fallback = `source.${ext}`;
  if (!rawName) return fallback;
  const base = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!base || base === "." || base === ".." || base.replace(/[_.-]/g, "").length === 0) {
    return fallback;
  }
  return base;
}

export function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const h = Math.floor(m / 60);
  return h > 0
    ? `${h}:${String(m % 60).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${m}:${String(s).padStart(2, "0")}`;
}

export async function sendAudioFileWithRetry(
  api: Context["api"],
  chatId: number,
  file: InputFile,
  other: Parameters<Context["api"]["sendAudio"]>[2],
): Promise<unknown> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await api.sendAudio(chatId, file, other);
    } catch (err) {
      const waitMs = getTelegramRetryAfterMs(err);
      if (!waitMs || attempt >= 2) throw err;
      await new Promise((r) => setTimeout(r, waitMs + 100));
    }
  }
}

