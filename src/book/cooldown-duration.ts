const DURATION_PATTERN = /retry\s+in\s+((?:\d+(?:\.\d+)?\s*(?:hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\s*)+)/i;
const DURATION_TOKEN_PATTERN = /(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)/gi;

export function parseProviderDuration(message: string | undefined): number | undefined {
  if (!message) return undefined;
  const duration = DURATION_PATTERN.exec(message)?.[1];
  if (!duration) return undefined;
  const normalized = duration.replace(/\b(?:hours?|hrs?|minutes?|mins?|seconds?|secs?)\b/gi, (unit) => {
    const first = unit[0]?.toLowerCase();
    return first === "h" ? "h" : first === "m" ? "m" : "s";
  });
  const matches = [...normalized.matchAll(DURATION_TOKEN_PATTERN)];
  const reconstructed = matches.map(([token]) => token.replace(/\s/g, "")).join("");
  if (!matches.length || reconstructed.toLowerCase() !== normalized.replace(/\s/g, "").toLowerCase()) return undefined;
  const milliseconds = matches.reduce((total, [, amount, unit]) => {
    const normalizedUnit = unit.toLowerCase();
    const multiplier = normalizedUnit.startsWith("h") ? 3_600_000 : normalizedUnit.startsWith("m") ? 60_000 : 1_000;
    return total + Number(amount) * multiplier;
  }, 0);
  return Number.isFinite(milliseconds) && milliseconds > 0 ? milliseconds : undefined;
}

export function parseShortProviderDuration(message: string): number | undefined {
  const seconds = message.match(/retry\s+in\s+(\d+(?:\.\d+)?)\s*s/i)?.[1];
  return seconds ? Number(seconds) : undefined;
}
