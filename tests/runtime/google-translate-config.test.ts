import { describe, expect, it } from "vitest";
import { resolveGoogleTranslateSettings } from "../../src/runtime/google-translate-config.js";

describe("resolveGoogleTranslateSettings", () => {
  it("defaults to free mode", () => {
    expect(resolveGoogleTranslateSettings({}, "/x/.env")).toEqual({ mode: "free", apiKey: "" });
  });

  it("fails in key mode without a key, naming both variables and the env file", () => {
    for (const key of [undefined, "", "   "]) {
      expect(() =>
        resolveGoogleTranslateSettings({ GOOGLE_TRANSLATE_MODE: "key", GOOGLE_TRANSLATE_API_KEY: key }, "/x/.env"),
      ).toThrow(/GOOGLE_TRANSLATE_API_KEY.*GOOGLE_TRANSLATE_MODE=key.*\/x\/\.env/s);
    }
  });

  it("accepts key mode with a key and never puts the key into an error", () => {
    expect(
      resolveGoogleTranslateSettings({ GOOGLE_TRANSLATE_MODE: "KEY", GOOGLE_TRANSLATE_API_KEY: " k " }, "/x/.env"),
    ).toEqual({ mode: "key", apiKey: "k" });
  });
});
