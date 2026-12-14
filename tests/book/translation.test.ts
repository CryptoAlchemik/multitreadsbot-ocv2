import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  generateText: vi.fn(),
  sessionCreate: vi.fn(),
  getClientForScope: vi.fn(),
  getStoredModel: vi.fn(),
}));

vi.mock("../../src/server/client-scope.js", () => ({ getClientForScope: mocked.getClientForScope }));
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
  beforeEach(() => {
    mocked.getClientForScope.mockResolvedValue({
      serverId: "default",
      client: { generate: { text: mocked.generateText }, session: { create: mocked.sessionCreate } },
    });
  });
  afterEach(() => vi.clearAllMocks());

  it("translates through generate.text with the selected model and creates no session", async () => {
    mocked.getStoredModel.mockReturnValue({ providerID: "cliproxy", modelID: "gpt-5.6" });
    mocked.generateText.mockResolvedValue({ text: "  Переведённый фрагмент\n" });
    const selected = currentTranslatorModel("-100:123");

    const translated = await translateBookChunk("Source text", selected, "-100:123");

    expect(translated).toBe("Переведённый фрагмент");
    expect(mocked.getClientForScope).toHaveBeenCalledWith("-100:123");
    expect(mocked.generateText).toHaveBeenCalledWith({
      prompt: expect.stringContaining("Source text"),
      model: { id: "gpt-5.6", providerID: "cliproxy" },
    });
    expect(mocked.sessionCreate).not.toHaveBeenCalled();
  });

  it("does not return source text when translation output is empty", async () => {
    mocked.generateText.mockResolvedValue({ text: "  \n" });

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
    mocked.generateText
      .mockResolvedValueOnce({ text: "Первый" })
      .mockResolvedValueOnce({ text: "Второй" });
    const translator = { providerID: "provider", modelID: "model" };
    const first = await translatedSubChunks(["source 1", "source 2"], translator, "scope");
    const resumed = await translatedSubChunks(["source 1", "source 2"], translator, "scope", { cached: first.translated, cacheIdentities: first.identities });

    expect(resumed.texts).toEqual(["Первый", "Второй"]);
    expect(mocked.generateText).toHaveBeenCalledTimes(2);
  });

  it("retranslates a cached chunk when its source changes at the same index", async () => {
    mocked.generateText.mockResolvedValueOnce({ text: "Перевод старого текста" }).mockResolvedValueOnce({ text: "Перевод нового текста" });
    const translator = { providerID: "provider", modelID: "model" };
    const first = await translatedSubChunks(["old source"], translator, "scope");

    const changed = await translatedSubChunks(["new source"], translator, "scope", {
      cached: first.translated,
      cacheIdentities: first.identities,
    });

    expect(changed.texts).toEqual(["Перевод нового текста"]);
    expect(mocked.generateText).toHaveBeenCalledTimes(2);
  });

  it("retranslates cached chunks when the translator model changes", async () => {
    mocked.generateText.mockResolvedValueOnce({ text: "Старая модель" }).mockResolvedValueOnce({ text: "Новая модель" });
    const first = await translatedSubChunks(["source"], { providerID: "provider", modelID: "old" }, "scope");

    const changed = await translatedSubChunks(["source"], { providerID: "provider", modelID: "new" }, "scope", {
      cached: first.translated,
      cacheIdentities: first.identities,
    });

    expect(changed.texts).toEqual(["Новая модель"]);
    expect(mocked.generateText).toHaveBeenCalledTimes(2);
  });

  it("keeps successful translated chunks when a later translation fails", async () => {
    mocked.generateText.mockResolvedValueOnce({ text: "Успешно" }).mockRejectedValueOnce(new Error("translator unavailable"));
    const saved: Record<number, string> = {};

    await expect(translatedSubChunks(["source one", "source two"], { providerID: "p", modelID: "m" }, "scope", {
      onTranslated: (index, text) => { saved[index] = text; },
    }))
      .rejects.toThrow("translator unavailable");
    expect(mocked.generateText).toHaveBeenCalledTimes(2);
    expect(saved).toEqual({ 0: "Успешно" });
  });
});
