/** Extracts only bounded retry-duration metadata from an untrusted provider message. */
export function extractRetryHint(message: string | undefined): string | undefined {
  const match = message?.match(/retry\s+in\s+(?:\d+(?:\.\d+)?\s*(?:hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\s*)+/i);
  return match?.[0].slice(0, 120);
}

export function extractRateLimitRetryHint(message: string | undefined): string | undefined {
  const match = message?.match(/retry\s+in\s+(?:\d+(?:\.\d+)?\s*(?:hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\s*)+/i);
  return match?.[0].slice(0, 120);
}

/** Parses positive numeric Retry-After seconds; dates are retained by the caller. */
export function getRetryAfterSeconds(value: string | null): number | undefined {
  if (!value || !/^\d+(?:\.\d+)?$/.test(value)) return undefined;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}
