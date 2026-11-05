import { describe, expect, it } from "vitest";
import { TtsProviderError } from "../../src/tts/client.js";
import {
  RATE_LIMIT_DEFAULT_WAIT_MS,
  RATE_LIMIT_MAX_WAIT_MS,
  getTtsRetryDelayMs,
} from "../../src/book/rate-limit.js";

describe("getTtsRetryDelayMs", () => {
  it("honours a retry-in hint in the provider message", () => {
    const err = new TtsProviderError("Gemini TTS API returned HTTP 429: Please retry in 17s", 429, "Please retry in 17s");
    expect(getTtsRetryDelayMs(err)).toBe(17_000);
  });

  it("finds a short retry hint even when a longer one precedes it in the message", () => {
    const message = "quota exceeded; retry in 2h; retry in 17s";
    const err = new TtsProviderError(`Gemini TTS API returned HTTP 429: ${message}`, 429, message);
    expect(getTtsRetryDelayMs(err)).toBe(17_000);
  });

  it("uses Retry-After seconds before any message hint", () => {
    const err = new TtsProviderError("limited", 429, "retry in 9s", 30);
    expect(getTtsRetryDelayMs(err)).toBe(30_000);
  });

  it("falls back to the default and caps long waits", () => {
    expect(getTtsRetryDelayMs(new TtsProviderError("limited", 429))).toBe(RATE_LIMIT_DEFAULT_WAIT_MS);
    expect(getTtsRetryDelayMs(new TtsProviderError("limited", 429, "retry in 500s"))).toBe(RATE_LIMIT_MAX_WAIT_MS);
  });
});
