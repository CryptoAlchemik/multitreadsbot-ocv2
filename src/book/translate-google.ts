import { config, type GoogleTranslateMode } from "../config.js";
import { logger } from "../utils/logger.js";

/**
 * Free mode (GOOGLE_TRANSLATE_MODE=free): UNOFFICIAL Google Translate web endpoint (no API key, no billing).
 * Operator accepted the risk on 2026-12-13: it is undocumented, has no SLA, and may change, throttle or block
 * at any time (measured HTTP 429 from this server on 2026-12-13).
 * Failures surface as GoogleTranslateError; nothing falls back to another provider silently.
 */
export const GOOGLE_TRANSLATE_ENDPOINT = "https://translate.googleapis.com/translate_a/single";

/**
 * Key mode (GOOGLE_TRANSLATE_MODE=key): official Cloud Translation v2 REST method translate,
 * https://cloud.google.com/translate/docs/reference/rest/v2/translate (POST, JSON body {q, target, format}).
 * The key travels in the X-goog-api-key header, never in the URL, as documented in
 * https://cloud.google.com/docs/authentication/api-keys-use (the `key` query parameter exposes the key in URLs).
 * The documented maximum of 128 strings in `q` is not approached: exactly one string is sent per request.
 */
export const GOOGLE_TRANSLATE_KEY_ENDPOINT = "https://translation.googleapis.com/language/translate/v2";

/**
 * No official source exists for the free endpoint, so the timeout is registered as pending-user
 * (reason: undocumented endpoint). There is deliberately no automatic retry: the retry count is 0
 * and a failed fragment is retried by the existing book retry flow.
 */
export const GOOGLE_TRANSLATE_TIMEOUT_MS = 30_000;

export type GoogleTranslateErrorKind = "http" | "auth" | "shape" | "empty" | "network" | "timeout" | "config";

/** Typed Google Translate failure; carries no response body, no request URL and no API key. */
export class GoogleTranslateError extends Error {
  constructor(
    readonly kind: GoogleTranslateErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "GoogleTranslateError";
  }
}

export interface GoogleTranslateOptions {
  readonly mode: GoogleTranslateMode;
  readonly apiKey: string;
}

export async function translateWithGoogle(
  sourceText: string,
  options: GoogleTranslateOptions = { mode: config.translator.googleMode, apiKey: config.translator.googleApiKey },
): Promise<string> {
  const keyMode = options.mode === "key";
  if (keyMode && !options.apiKey) {
    throw new GoogleTranslateError("config", "Google Translate key mode requires GOOGLE_TRANSLATE_API_KEY");
  }
  const request: { url: string; init: RequestInit } = keyMode
    ? {
        url: GOOGLE_TRANSLATE_KEY_ENDPOINT,
        init: {
          method: "POST",
          headers: { "Content-Type": "application/json; charset=utf-8", "X-goog-api-key": options.apiKey },
          body: JSON.stringify({ q: sourceText, target: "ru", format: "text" }),
        },
      }
    : {
        url: `${GOOGLE_TRANSLATE_ENDPOINT}?${new URLSearchParams({ client: "gtx", sl: "auto", tl: "ru", dt: "t" })}`,
        init: {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
          body: new URLSearchParams({ q: sourceText }).toString(),
        },
      };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GOOGLE_TRANSLATE_TIMEOUT_MS);
  try {
    const response = await fetch(request.url, { ...request.init, signal: controller.signal });
    if (response.status !== 200) {
      const kind = response.status === 401 || response.status === 403 ? "auth" : "http";
      throw new GoogleTranslateError(kind, `Google Translate returned HTTP ${response.status}`, response.status);
    }
    const payload = await response.json().catch(() => undefined);
    return keyMode ? readOfficialTranslation(payload) : readTranslation(payload);
  } catch (error) {
    if (error instanceof GoogleTranslateError) throw error;
    if (controller.signal.aborted) {
      throw new GoogleTranslateError("timeout", `Google Translate timed out after ${GOOGLE_TRANSLATE_TIMEOUT_MS}ms`);
    }
    // Only the error class is logged: a transport error message could echo request details.
    logger.debug("[BookTranslate] Google Translate request failed", error instanceof Error ? error.name : typeof error);
    throw new GoogleTranslateError("network", "Google Translate request failed");
  } finally {
    clearTimeout(timer);
  }
}

function readOfficialTranslation(payload: unknown): string {
  const translations = (payload as { data?: { translations?: unknown } } | null | undefined)?.data?.translations;
  if (!Array.isArray(translations) || translations.length === 0) {
    throw new GoogleTranslateError("shape", "Google Translate response has an unexpected shape");
  }
  const pieces = translations.map((entry: unknown) => {
    const text = (entry as { translatedText?: unknown } | null)?.translatedText;
    if (typeof text !== "string") {
      throw new GoogleTranslateError("shape", "Google Translate translation has an unexpected shape");
    }
    return text;
  });
  const translated = pieces.join("").trim();
  if (!translated) throw new GoogleTranslateError("empty", "Google Translate returned empty text");
  return translated;
}

function readTranslation(payload: unknown): string {
  if (!Array.isArray(payload) || !Array.isArray(payload[0])) {
    throw new GoogleTranslateError("shape", "Google Translate response has an unexpected shape");
  }
  const pieces: string[] = [];
  for (const segment of payload[0] as unknown[]) {
    if (!Array.isArray(segment) || typeof segment[0] !== "string") {
      throw new GoogleTranslateError("shape", "Google Translate segment has an unexpected shape");
    }
    pieces.push(segment[0]);
  }
  const translated = pieces.join("").trim();
  if (!translated) throw new GoogleTranslateError("empty", "Google Translate returned empty text");
  return translated;
}
