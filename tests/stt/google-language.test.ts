import { describe, expect, it } from "vitest";
import { toGeminiLanguageCodes } from "../../src/stt/google-language.js";

describe("toGeminiLanguageCodes", () => {
  it.each([
    ["ru", "ru-RU"],
    ["en", "en-US"],
    ["de", "de-DE"],
    ["es", "es-ES"],
    ["fr", "fr-FR"],
    ["zh", "zh-CN"],
    ["RU", "ru-RU"],
  ])("maps Whisper code %s to %s", (input, expected) => {
    expect(toGeminiLanguageCodes(input)).toEqual([expected]);
  });

  it("passes well-formed BCP-47 tags through unchanged", () => {
    expect(toGeminiLanguageCodes("pt-BR")).toEqual(["pt-BR"]);
    expect(toGeminiLanguageCodes("sr-Latn-RS")).toEqual(["sr-Latn-RS"]);
  });

  it("drops malformed values instead of sending an invalid hint", () => {
    expect(toGeminiLanguageCodes("russian please")).toEqual([]);
    expect(toGeminiLanguageCodes("ru_RU; drop")).toEqual([]);
  });

  it("returns no hint for an empty or whitespace value", () => {
    expect(toGeminiLanguageCodes("")).toEqual([]);
    expect(toGeminiLanguageCodes("   ")).toEqual([]);
  });
});
