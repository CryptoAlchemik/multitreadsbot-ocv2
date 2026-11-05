import { config } from "../config.js";
import { TtsProviderError } from "../tts/client.js";
import { parseProviderDuration } from "./cooldown-duration.js";

export type CooldownSource = "retry-after" | "provider-hint" | "estimated";

export type CooldownDecision = {
  readonly cooldownUntil: string;
  readonly source: CooldownSource;
};

const ESTIMATED_COOLDOWN_MS = 60 * 60 * 1000;

export function parseGeminiCooldown(
  error: unknown,
  receivedAt: Date,
): CooldownDecision | undefined {
  if (!(error instanceof TtsProviderError) || error.status !== 429) return undefined;
  const header = parseRetryAfter(error.retryAfterSec, error.retryAfter, error.retryAfterDate, receivedAt);
  if (header) return decision(header, "retry-after");
  const bodyDuration = parseProviderDuration(error.retryHint);
  if (bodyDuration) return decision(receivedAt.getTime() + bodyDuration, "provider-hint");
  return decision(receivedAt.getTime() + ESTIMATED_COOLDOWN_MS, "estimated");
}

export function formatCooldownAvailability(until: string, timezone: string): string {
  const instant = new Date(until);
  const effectiveTimezone = isTimezoneValid(timezone) ? timezone : "UTC";
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: effectiveTimezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  });
  const parts = Object.fromEntries(formatter.formatToParts(instant).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} ${parts.timeZoneName}`;
}

export function getConfiguredCooldownAvailability(until: string): string {
  return formatCooldownAvailability(until, config.timezone);
}

function parseRetryAfter(
  seconds: number | undefined,
  rawHeader: string | undefined,
  date: string | undefined,
  receivedAt: Date,
): number | undefined {
  if (seconds !== undefined) {
    const milliseconds = seconds * 1000;
    if (Number.isFinite(milliseconds) && milliseconds > 0) return receivedAt.getTime() + milliseconds;
  }
  const timestamp = Date.parse(date ?? rawHeader ?? "");
  return Number.isFinite(timestamp) && timestamp > receivedAt.getTime() ? timestamp : undefined;
}

function decision(timestamp: number, source: CooldownSource): CooldownDecision {
  return { cooldownUntil: new Date(timestamp).toISOString(), source };
}

function isTimezoneValid(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
    return true;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}
