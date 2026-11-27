import { afterEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  runOneShotPrompt: vi.fn(),
  getStoredModel: vi.fn(),
}));

vi.mock("../../src/opencode/one-shot.js", () => ({ runOneShotPrompt: mocked.runOneShotPrompt }));
vi.mock("../../src/model/manager.js", () => ({ getStoredModel: mocked.getStoredModel }));

import {
  currentTranslatorModel,
  translateBookChunk,
  translationCacheIdentity,
  translatedChapterCacheIdentity,
  translatedSynthesisCacheIdentity,
  translatedSubChunks,
} from "../../src/book/translation.js";

describe("book translation", () => {
  afterEach(() => vi.clearAllMocks());

  it("uses the selected OpenCode model and returns translated text", async () => {
    mocked.getStoredModel.mockReturnValue({ providerID: "cliproxy", modelID: "gpt-5.6" });
    mocked.runOneShotPrompt.mockResolvedValue("Переведённый фрагмент");
    const selected = currentTranslatorModel("-100:123");

    const translated = await translateBookChunk("Source text", selected, "-100:123");

    expect(translated).toBe("Переведённый фрагмент");
    expect(mocked.runOneShotPrompt).toHaveBeenCalledWith(expect.objectContaining({
      scopeKey: "-100:123",
      selection: { providerID: "cliproxy", modelID: "gpt-5.6" },
    }));
  });

  it("does not return source text when translation output is empty", async () => {
    mocked.runOneShotPrompt.mockResolvedValue("  \n");

    await expect(translateBookChunk("Source text", { providerID: "p", modelID: "m" }, "scope"))
      .rejects.toThrow("Translator returned empty text");
  });

  it("changes cache identity when source, target language, or translator model changes", () => {
    const base = translationCacheIdentity("text", { providerID: "provider-a", modelID: "model-a" });

    expect(translationCacheIdentity("other", { providerID: "provider-a", modelID: "model-a" })).not.toBe(base);
    expect(translationCacheIdentity("text", { providerID: "provider-b", modelID: "model-a" })).not.toBe(base);
    expect(translationCacheIdentity("text", { providerID: "provider-a", modelID: "model-a" }, "en")).not.toBe(base);
  });

  it("separates translated synthesis cache by effective TTS model and voice", () => {
    const text = "Russian translated text";
    const identity = translatedSynthesisCacheIdentity(text, "gemini-flash-tts", "Kore");

    expect(translatedSynthesisCacheIdentity(text, "gemini-pro-tts", "Kore")).not.toBe(identity);
    expect(translatedSynthesisCacheIdentity(text, "gemini-flash-tts", "Aoede")).not.toBe(identity);
  });

  it("changes translated chapter synthesis identity when the effective translated text changes", () => {
    const model = { providerID: "provider", modelID: "translator" };
    const identity = translatedChapterCacheIdentity("source", "translation one", model, "tts", "voice");
    expect(translatedChapterCacheIdentity("source", "translation two", model, "tts", "voice")).not.toBe(identity);
  });

  it("translates each source subchunk once and reuses successful translated chunks", async () => {
    mocked.runOneShotPrompt
      .mockResolvedValueOnce("Первый")
      .mockResolvedValueOnce("Второй");
    const translator = { providerID: "provider", modelID: "model" };
    const first = await translatedSubChunks(["source 1", "source 2"], translator, "scope");
    const resumed = await translatedSubChunks(["source 1", "source 2"], translator, "scope", { cached: first.translated, cacheIdentities: first.identities });

    expect(resumed.texts).toEqual(["Первый", "Второй"]);
    expect(mocked.runOneShotPrompt).toHaveBeenCalledTimes(2);
  });

  it("retranslates a cached chunk when its source changes at the same index", async () => {
    mocked.runOneShotPrompt.mockResolvedValueOnce("Перевод старого текста").mockResolvedValueOnce("Перевод нового текста");
    const translator = { providerID: "provider", modelID: "model" };
    const first = await translatedSubChunks(["old source"], translator, "scope");

    const changed = await translatedSubChunks(["new source"], translator, "scope", {
      cached: first.translated,
      cacheIdentities: first.identities,
    });

    expect(changed.texts).toEqual(["Перевод нового текста"]);
    expect(mocked.runOneShotPrompt).toHaveBeenCalledTimes(2);
  });

  it("retranslates cached chunks when the translator model changes", async () => {
    mocked.runOneShotPrompt.mockResolvedValueOnce("Старая модель").mockResolvedValueOnce("Новая модель");
    const first = await translatedSubChunks(["source"], { providerID: "provider", modelID: "old" }, "scope");

    const changed = await translatedSubChunks(["source"], { providerID: "provider", modelID: "new" }, "scope", {
      cached: first.translated,
      cacheIdentities: first.identities,
    });

    expect(changed.texts).toEqual(["Новая модель"]);
    expect(mocked.runOneShotPrompt).toHaveBeenCalledTimes(2);
  });

  it("keeps successful translated chunks when a later translation fails", async () => {
    mocked.runOneShotPrompt.mockResolvedValueOnce("Успешно").mockRejectedValueOnce(new Error("translator unavailable"));
    const saved: Record<number, string> = {};

    await expect(translatedSubChunks(["source one", "source two"], { providerID: "p", modelID: "m" }, "scope", {
      onTranslated: (index, text) => { saved[index] = text; },
    }))
      .rejects.toThrow("translator unavailable");
    expect(mocked.runOneShotPrompt).toHaveBeenCalledTimes(2);
    expect(saved).toEqual({ 0: "Успешно" });
  });
});
