import { TtsProviderError } from "../tts/client.js";
import { logger } from "../utils/logger.js";

export const RATE_LIMIT_DEFAULT_WAIT_MS = 20_000;
export const RATE_LIMIT_MAX_WAIT_MS = 65_000;
export const RATE_LIMIT_MAX_ATTEMPTS = 3;

const RETRY_IN_RE = /retry in (\d+(?:\.\d+)?)\s*s/i;

export type SleepFn = (ms: number) => Promise<void>;

export function isTtsRateLimitError(err: unknown): boolean {
  return err instanceof TtsProviderError && err.status === 429;
}

/**
 * How long to wait before retrying a TTS 429. Honours `Retry-After` or a
 * "Please retry in 17s" hint, falls back to a default and is capped.
 */
export function getTtsRetryDelayMs(err: unknown): number {
  if (!(err instanceof TtsProviderError)) return RATE_LIMIT_DEFAULT_WAIT_MS;
  const hintedSec =
    err.retryAfterSec ?? parseRetryInSec(`${err.providerMessage ?? ""} ${err.message}`);
  if (hintedSec === undefined || !Number.isFinite(hintedSec) || hintedSec <= 0) {
    return RATE_LIMIT_DEFAULT_WAIT_MS;
  }
  return Math.min(Math.ceil(hintedSec * 1000), RATE_LIMIT_MAX_WAIT_MS);
}

/**
 * Runs a TTS call and, on HTTP 429, waits and retries the same request
 * up to RATE_LIMIT_MAX_ATTEMPTS times. Other errors are rethrown immediately.
 */
export async function withTtsRateLimitRetry<T>(
  operation: () => Promise<T>,
  sleep: SleepFn,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (err) {
      if (!isTtsRateLimitError(err) || attempt >= RATE_LIMIT_MAX_ATTEMPTS) throw err;
      const delayMs = getTtsRetryDelayMs(err);
      logger.warn(
        `[BookRateLimit] TTS rate limited (attempt ${attempt}/${RATE_LIMIT_MAX_ATTEMPTS}), waiting ${delayMs}ms`,
      );
      await sleep(delayMs);
    }
  }
}

function parseRetryInSec(text: string): number | undefined {
  const match = RETRY_IN_RE.exec(text);
  return match ? Number(match[1]) : undefined;
}
