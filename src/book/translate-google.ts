import { logger } from "../utils/logger.js";

/**
 * UNOFFICIAL Google Translate web endpoint (no API key, no billing). Operator accepted the risk
 * on 2026-12-13: it is undocumented, has no SLA, and may change, throttle or block at any time.
 * Failures surface as GoogleTranslateError; nothing falls back to another provider silently.
 */
export const GOOGLE_TRANSLATE_ENDPOINT = "https://translate.googleapis.com/translate_a/single";

/**
 * No official source exists for this endpoint, so the timeout is registered as pending-user
 * (reason: undocumented endpoint). There is deliberately no automatic retry: the retry count is 0
 * and a failed fragment is retried by the existing book retry flow.
 */
export const GOOGLE_TRANSLATE_TIMEOUT_MS = 30_000;

export type GoogleTranslateErrorKind = "http" | "shape" | "empty" | "network" | "timeout";

/** Typed Google Translate failure; carries no response body. */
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

export async function translateWithGoogle(sourceText: string): Promise<string> {
  const url = `${GOOGLE_TRANSLATE_ENDPOINT}?${new URLSearchParams({ client: "gtx", sl: "auto", tl: "ru", dt: "t" })}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GOOGLE_TRANSLATE_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: new URLSearchParams({ q: sourceText }).toString(),
      signal: controller.signal,
    });
    if (response.status !== 200) {
      throw new GoogleTranslateError("http", `Google Translate returned HTTP ${response.status}`, response.status);
    }
    return readTranslation(await response.json().catch(() => undefined));
  } catch (error) {
    if (error instanceof GoogleTranslateError) throw error;
    if (controller.signal.aborted) {
      throw new GoogleTranslateError("timeout", `Google Translate timed out after ${GOOGLE_TRANSLATE_TIMEOUT_MS}ms`);
    }
    logger.debug("[BookTranslate] Google Translate request failed", error);
    throw new GoogleTranslateError("network", "Google Translate request failed");
  } finally {
    clearTimeout(timer);
  }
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
