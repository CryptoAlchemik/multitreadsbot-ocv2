import { describe, expect, it } from "vitest";
import {
  DEFAULT_STT_SETTINGS,
  isSttModelId,
  parseSttIdleMinutes,
  sanitizeSttSettingsValue,
} from "../../src/stt/model.js";

describe("STT model settings", () => {
  it("defaults to local provider, small, prewarm off and 100 idle minutes", () => {
    expect(DEFAULT_STT_SETTINGS).toEqual({
      provider: "local",
      model: "small",
      prewarm: false,
      idleMinutes: 100,
      google: { model: "gemini-3.5-transcribe", mode: "verbatim" },
    });
  });

  it("parses a stored block with google options", () => {
    expect(
      sanitizeSttSettingsValue({
        model: "medium",
        provider: "google",
        google: { model: "gemini-3.5-transcribe", mode: "smart" },
      }),
    ).toEqual({
      provider: "google",
      model: "medium",
      prewarm: false,
      idleMinutes: 100,
      google: { model: "gemini-3.5-transcribe", mode: "smart" },
    });
  });

  it("falls back to google defaults when the block is absent or invalid", () => {
    const parsed = sanitizeSttSettingsValue({
      model: "small",
      provider: "bogus",
      google: { model: "unknown-model", mode: "loud" },
    });
    expect(parsed?.provider).toBe("local");
    expect(parsed?.google).toEqual({ model: "gemini-3.5-transcribe", mode: "verbatim" });
  });

  it("returns undefined for a value without a valid local model", () => {
    expect(sanitizeSttSettingsValue({ provider: "google" })).toBeUndefined();
  });

  it("accepts only the whisper-stt service model ids", () => {
    expect(isSttModelId("small")).toBe(true);
    expect(isSttModelId("medium")).toBe(true);
    expect(isSttModelId("large-v3-turbo")).toBe(true);
    expect(isSttModelId("whisper-large-v3-turbo")).toBe(false);
    expect(isSttModelId(undefined)).toBe(false);
  });

  it.each(["0", "100", "1000"])("accepts idle minutes %s", (input) => {
    expect(parseSttIdleMinutes(input)).toBe(Number(input));
  });

  it.each(["-1", "1001", "1.5", "abc", "", "   "])("rejects idle minutes %j", (input) => {
    expect(parseSttIdleMinutes(input)).toBeNull();
  });
});
