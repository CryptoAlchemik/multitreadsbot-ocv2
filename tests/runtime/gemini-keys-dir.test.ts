import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveGeminiKeysDir } from "../../src/runtime/gemini-keys-dir.js";

const appHome = path.resolve("/srv/bot-home");

describe("resolveGeminiKeysDir", () => {
  it("returns an empty string when unset or blank, which disables the key pool", () => {
    expect(resolveGeminiKeysDir("", appHome)).toBe("");
    expect(resolveGeminiKeysDir("   ", appHome)).toBe("");
  });

  it("keeps absolute paths as given", () => {
    expect(resolveGeminiKeysDir("/etc/keys/g-tts", appHome)).toBe(path.resolve("/etc/keys/g-tts"));
  });

  it("resolves relative paths against the project root", () => {
    expect(resolveGeminiKeysDir("secrets/g-tts", appHome)).toBe(
      path.join(appHome, "secrets", "g-tts"),
    );
  });
});
