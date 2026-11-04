import type { I18nKey } from "../i18n/en.js";
import { truncateCodePoints } from "./text-utils.js";

export type BookTranslate = (key: I18nKey, params?: Record<string, string | number>) => string;

const DETAIL_MAX_CODE_POINTS = 300;

const SECRET_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/(https?:\/\/)[^\s/@]+@/gi, "$1***@"],
  [/([?&](?:key|token|api[_-]?key|access[_-]?token|secret|password)=)[^&\s"']+/gi, "$1***"],
  [/\d{5,}:[A-Za-z0-9_-]{30,}/g, "<bot-token>"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer ***"],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, "<api-key>"],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, "<api-key>"],
];

/**
 * Reduces a raw error message to one safe line: first non-empty line only (no stack
 * frames), whitespace collapsed, credentials/tokens/API keys redacted, length capped.
 */
export function sanitizeErrorDetail(raw: string): string {
  const firstLine = raw
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  let detail = (firstLine ?? "").replace(/\s+/g, " ").trim();
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    detail = detail.replace(pattern, replacement);
  }
  return truncateCodePoints(detail, DETAIL_MAX_CODE_POINTS, "…");
}

export interface BookErrorDescription {
  code: string;
  label: string;
  detail: string;
  sentenceKey: I18nKey;
  retryAfterSec?: number;
}

const SENTENCE_BY_CODE: Readonly<Record<string, I18nKey>> = {
  UNSUPPORTED_FORMAT: "book.error_unsupported_format",
  EMPTY_BOOK: "book.error_empty_book",
  PARSE_FAILED: "book.error_parse_failed",
  DOWNLOAD_FAILED: "book.error.sentence_download",
  TELEGRAM_SEND: "book.error.sentence_send",
  TOPIC_RENAME: "book.error.sentence_topic",
  TRUNCATED: "book.error.sentence_synth",
  TIMEOUT: "book.error.sentence_synth",
  RATE_LIMIT: "book.error.sentence_synth",
  API_ERROR: "book.error.sentence_synth",
  INVALID_AUDIO: "book.error.sentence_synth",
  SIZE_EXCEEDED: "book.error.sentence_synth",
};

function readProp(source: unknown, key: string): unknown {
  if (typeof source !== "object" || source === null || !(key in source)) return undefined;
  return (source as Record<string, unknown>)[key];
}

function readString(source: unknown, key: string): string | undefined {
  const value = readProp(source, key);
  return typeof value === "string" ? value : undefined;
}

function readNumber(source: unknown, key: string): number | undefined {
  const value = readProp(source, key);
  return typeof value === "number" ? value : undefined;
}

function messageOf(value: unknown): string {
  if (value instanceof Error) return value.message;
  if (typeof value === "string") return value;
  return String(value);
}

/**
 * Classifies a book error for the user: a stable code label (with HTTP status when known),
 * a sanitized one-line detail taken from the root cause, and the sentence to show.
 */
export function describeBookError(err: unknown): BookErrorDescription {
  const cause = readProp(err, "cause");
  const source = cause ?? err;
  const code = readString(err, "code") ?? (err instanceof Error ? err.name : "UNKNOWN");
  const status = readNumber(source, "status") ?? readNumber(source, "error_code");

  let label = code;
  if (code === "TELEGRAM_SEND") {
    label = `TELEGRAM_SEND (${status !== undefined ? `HTTP ${status}` : "client-side"})`;
  } else if (status !== undefined) {
    label = `${code} (HTTP ${status})`;
  }

  const rawDetail = readString(source, "description") ?? messageOf(source);
  return {
    code,
    label,
    detail: sanitizeErrorDetail(rawDetail) || label,
    sentenceKey: SENTENCE_BY_CODE[code] ?? "book.error.sentence_generic",
    retryAfterSec: readNumber(source, "retryAfterSec"),
  };
}

/** Localized, plain-text error for users: sentence, then "Error: <code>" and "Details: <detail>". */
export function formatBookError(translate: BookTranslate, err: unknown): string {
  const info = describeBookError(err);
  const retry =
    info.retryAfterSec !== undefined
      ? ` (${translate("book.error.retry_after", { seconds: info.retryAfterSec })})`
      : "";
  const line = translate("book.error.detail", { code: info.label, detail: `${info.detail}${retry}` });
  return `${translate(info.sentenceKey)}\n${line}`;
}
