import { afterEach, describe, expect, it, vi } from "vitest";
import { config } from "../../src/config.js";
import { getRuntimePaths } from "../../src/runtime/paths.js";
import { BookGeminiKeyCoolingError } from "../../src/book/key-gate.js";
import { describeBookFlowError } from "../../src/book/flow.js";
import { TtsProviderError } from "../../src/tts/client.js";
import {
  formatCooldownAvailability,
  parseGeminiCooldown,
} from "../../src/book/key-cooldown-time.js";

const receivedAt = new Date("2026-11-05T12:00:00.000Z");

describe("Gemini cooldown time", () => {
  const originalTimezone = config.timezone;
  afterEach(() => {
    config.timezone = originalTimezone;
  });

  it("formats actual chapter-flow cooldown errors using configured TIMEZONE", () => {
    config.timezone = "Asia/Ho_Chi_Minh";
    const error = new BookGeminiKeyCoolingError(
      "opaque-id",
      { cooldownUntil: "2026-11-06T09:29:54.000Z", source: "retry-after" },
      true,
    );

    expect(describeBookFlowError(error)).toContain("16:29:54 GMT+7");
  });

  it("loads TIMEZONE from the installed app home used by the production process", () => {
    vi.stubEnv("OPENCODE_TELEGRAM_HOME", "/root/.config/multitreadsbot-ocv2");
    expect(getRuntimePaths().envFilePath).toBe("/root/.config/multitreadsbot-ocv2/.env");
  });
  it("uses provider duration hints without truncating complete units", () => {
    expect(parseGeminiCooldown(new TtsProviderError("limited", 429, "quota notice; retry in 77394s; request rejected"), receivedAt))
      .toEqual({ cooldownUntil: "2026-11-06T09:29:54.000Z", source: "provider-hint" });
    expect(parseGeminiCooldown(new TtsProviderError("limited", 429, "retry in 21h29m54s"), receivedAt))
      .toEqual({ cooldownUntil: "2026-11-06T09:29:54.000Z", source: "provider-hint" });
  });

  it("accepts fractional durations and ignores invalid or non-rate-limit errors", () => {
    expect(parseGeminiCooldown(new TtsProviderError("limited", 429, "retry in 1.5 hours 30 minutes"), receivedAt))
      .toEqual({ cooldownUntil: "2026-11-05T14:00:00.000Z", source: "provider-hint" });
    expect(parseGeminiCooldown(new TtsProviderError("limited", 429, "retry in -4s"), receivedAt))
      .toMatchObject({ cooldownUntil: "2026-11-05T13:00:00.000Z", source: "estimated" });
    expect(parseGeminiCooldown(new TtsProviderError("unauthorized", 401, "retry in 10h"), receivedAt)).toBeUndefined();
    expect(parseGeminiCooldown(new TtsProviderError("limited", 429, undefined, 1e20), receivedAt))
      .toMatchObject({ source: "estimated", cooldownUntil: "2026-11-05T13:00:00.000Z" });
    expect(parseGeminiCooldown(new TtsProviderError("limited", 429, "retry in 1e20s"), receivedAt))
      .toMatchObject({ source: "estimated", cooldownUntil: "2026-11-05T13:00:00.000Z" });
    expect(parseGeminiCooldown(new TtsProviderError("limited", 429, undefined, Number.MAX_VALUE), receivedAt))
      .toMatchObject({ source: "estimated", cooldownUntil: "2026-11-05T13:00:00.000Z" });
  });

  it("prefers Retry-After and supports an HTTP date", () => {
    const error = new TtsProviderError("limited", 429, "retry in 5h", 120);
    expect(parseGeminiCooldown(error, receivedAt)).toEqual({
      cooldownUntil: "2026-11-05T12:02:00.000Z",
      source: "retry-after",
    });
    const dateError = new TtsProviderError("limited", 429, undefined, undefined, "Thu, 05 Nov 2026 13:00:00 GMT");
    expect(parseGeminiCooldown(dateError, receivedAt)).toEqual({
      cooldownUntil: "2026-11-05T13:00:00.000Z",
      source: "retry-after",
    });
  });

  it("estimates only malformed or missing timing for 429 errors", () => {
    expect(parseGeminiCooldown(new TtsProviderError("limited", 429), receivedAt)).toEqual({
      cooldownUntil: "2026-11-05T13:00:00.000Z",
      source: "estimated",
    });
    expect(parseGeminiCooldown(new TtsProviderError("forbidden", 403), receivedAt)).toBeUndefined();
    expect(parseGeminiCooldown(new TtsProviderError("unavailable", 503), receivedAt)).toBeUndefined();
  });

  it("renders exact local calendar time across date and DST boundaries", () => {
    expect(formatCooldownAvailability("2026-11-06T09:29:54.000Z", "Asia/Ho_Chi_Minh"))
      .toContain("2026-11-06 16:29:54 GMT+7");
    expect(formatCooldownAvailability("2026-03-08T07:30:00.000Z", "America/New_York"))
      .toContain("2026-03-08 03:30:00 EDT");
    expect(formatCooldownAvailability("2026-11-06T09:29:54.000Z", "Not/A_Zone"))
      .toContain("2026-11-06 09:29:54 UTC");
  });

  it("uses shared configured timezone in availability rendering", () => {
    expect(formatCooldownAvailability("2026-11-06T09:29:54.000Z", config.timezone))
      .toContain(config.timezone === "UTC" ? "2026-11-06 09:29:54 UTC" : "2026-11-06 16:29:54 GMT+7");
  });
});
