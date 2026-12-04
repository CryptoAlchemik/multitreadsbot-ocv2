import path from "node:path";
import type { Context } from "grammy";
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

export const DEFAULT_BOOK_TITLE = "Book";
const TITLE_MAX_CODE_POINTS = 120;

/**
 * Makes a title single-line: every whitespace run (newlines, tabs, Unicode
 * separators) and zero-width spaces collapse to one space, then the result is trimmed and capped.
 */
export function normalizeTitle(raw: string, maxCodePoints = TITLE_MAX_CODE_POINTS): string {
  const collapsed = raw.replace(/[\s\u200B]+/g, " ").trim();
  return truncateCodePoints(collapsed, maxCodePoints).trim();
}

/** Readable title from a file name: extension stripped, normalized, never empty. */
export function titleFromFileName(fileName: string): string {
  const base = path.basename(fileName).replace(/\.fb2\.zip$/i, "").replace(/\.[^.]*$/, "");
  return normalizeTitle(base) || DEFAULT_BOOK_TITLE;
}

/** ASCII-only upload name (`<slug>.ogg`); the readable title goes to the caption and `title` instead. */
export function toAudioFileName(name: string): string {
  const slug = name.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 64);
  return `${slug || "audio"}.ogg`;
}

export type ChapterAudioFileNameInput = {
  readonly chapterNumber: number;
  readonly chapterTitle: string;
  readonly bookTitle: string;
  readonly part?: { readonly label: string; readonly number: number };
};

const FILE_NAME_MAX_CODE_POINTS = 180;
const FILE_NAME_BOOK_TITLE_MAX_CODE_POINTS = 60;

/** Formats a safe Unicode chapter filename while preserving its identifying prefix and extension. */
export function formatChapterAudioFileName(input: ChapterAudioFileNameInput): string {
  const chapter = String(input.chapterNumber).padStart(2, "0");
  const part = input.part ? ` - ${input.part.label} ${input.part.number}` : "";
  const prefix = `${chapter} `;
  const bookTitle = truncateCodePoints(
    sanitizeFilenameText(input.bookTitle),
    FILE_NAME_BOOK_TITLE_MAX_CODE_POINTS,
    "…",
  );
  const suffix = `${part} - ${bookTitle}.ogg`;
  const title = sanitizeFilenameText(input.chapterTitle);
  const budget = Math.max(0, FILE_NAME_MAX_CODE_POINTS - Array.from(prefix + suffix).length);
  return `${prefix}${truncateCodePoints(title, budget).trim()}${suffix}`;
}

function sanitizeFilenameText(value: string): string {
  return value
    .replace(/[\u0000-\u001F\u007F/\\<>:"|?*]/g, " ")
    .replace(/[\s\u200B]+/g, " ")
    .trim() || "Untitled";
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
  file: Parameters<Context["api"]["sendAudio"]>[1],
  other: Parameters<Context["api"]["sendAudio"]>[2],
): Promise<Awaited<ReturnType<Context["api"]["sendAudio"]>>> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await api.sendAudio(chatId, file, other);
    } catch (err) {
      const waitMs = getTelegramRetryAfterMs(err);
      if (!waitMs || attempt >= 2) throw err;
      await new Promise((r) => setTimeout(r, waitMs + 100));
    }
  }
  throw new Error("Telegram audio send retries exhausted");
}
