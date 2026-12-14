import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  buildBookMenuKeyboard,
  buildBookMenuText,
  buildTranslatorModelKeyboard,
  formatModelLabel,
  getDefaultModel,
  getDefaultVoice,
  checkAndSendSamples,
} from "../../src/book/menu.js";
import { GEMINI_TTS_MODELS, GEMINI_TTS_VOICES } from "../../src/tts/selection.js";
import { buildContinueKeyboard } from "../../src/book/failure-menu.js";
import type { StoredBookState } from "../../src/book/progress.js";

vi.mock("../../src/book/samples.js", () => ({
  getSamplesStatus: vi.fn().mockResolvedValue({ userId: 42, sentVoices: [], missingVoices: ["Kore"] }),
  ensureVoiceSamplesSent: vi.fn().mockResolvedValue({
    sent: ["Kore"],
    skipped: [],
    failed: [],
    dmBlocked: false,
  }),
}));

import { getSamplesStatus, ensureVoiceSamplesSent } from "../../src/book/samples.js";

describe("book menu", () => {
  const sampleBook: StoredBookState = {
    id: "testbook123",
    chatId: -1001,
    threadId: 2,
    userId: 42,
    title: "War and Peace",
    format: "epub",
    sourcePath: "/tmp/book.epub",
    voice: {
      provider: "gemini",
      model: "gemini-3.8-flash-tts",
      voice: "Kore",
    },
    chapters: [
      { index: 0, title: "Chapter 1", charCount: 5000, status: "pending" },
      { index: 1, title: "Chapter 2", charCount: 6000, status: "pending" },
    ],
    nextChapterIndex: 0,
    awaitingContinue: false,
    updatedAt: Date.now(),
  };

  it("selects default Gemini model and voice", () => {
    expect(getDefaultModel()).toBeDefined();
    expect(GEMINI_TTS_MODELS).toContain(getDefaultModel());
    expect(getDefaultVoice()).toBeDefined();
    expect(GEMINI_TTS_VOICES).toContain(getDefaultVoice());
  });

  it("formats model label with checkmark when selected", () => {
    expect(formatModelLabel("gemini-3.8-flash-tts", true)).toContain("✅");
    expect(formatModelLabel("gemini-3.8-flash-tts", false)).not.toContain("✅");
  });

  it("builds keyboard where EVERY callback data string is <= 64 bytes", async () => {
    const kb = await buildBookMenuKeyboard(sampleBook);
    const rows = kb.inline_keyboard;

    let totalButtons = 0;
    for (const row of rows) {
      for (const btn of row) {
        totalButtons += 1;
        expect("callback_data" in btn).toBe(true);
        if ("callback_data" in btn) {
          const byteLen = Buffer.byteLength(btn.callback_data, "utf8");
          expect(byteLen).toBeLessThanOrEqual(64);
        }
      }
    }
    expect(totalButtons).toBeGreaterThan(10);
  });

  it("shows the intermediate-parts toggle in the first setup menu, default off", async () => {
    const kb = await buildBookMenuKeyboard(sampleBook);
    const callbacks = kb.inline_keyboard.flat().map((btn) => ("callback_data" in btn ? btn.callback_data : ""));
    expect(callbacks).toContain("book:testbook123:p");
    const labels = kb.inline_keyboard.flat().map((btn) => btn.text);
    expect(labels).toContain("📦 Parts: off");
  });

  function callbacksOf(kb: { inline_keyboard: readonly (readonly { text: string }[])[] }): string[] {
    return kb.inline_keyboard.flat().flatMap((button) => "callback_data" in button ? [String(button.callback_data)] : []);
  }

  it("offers default-off Russian translation and the order switch on the main screen", async () => {
    const kb = await buildBookMenuKeyboard({ ...sampleBook, status: "configuring" as const });
    const buttons = kb.inline_keyboard.flat();

    expect(buttons.find((button) => "callback_data" in button && button.callback_data === "book:testbook123:order")?.text)
      .toBe("🔁 Order: narrate → translate");
    expect(buttons.find((button) => "callback_data" in button && button.callback_data === "book:testbook123:tr:post")?.text)
      .toBe("🇷🇺 Translation: off");
  });

  it("shows the translator provider toggle with the model as the default for a book without translatorProvider", async () => {
    const kb = await buildBookMenuKeyboard({ ...sampleBook, status: "configuring" as const });
    const toggle = kb.inline_keyboard.flat().find((button) => "callback_data" in button && button.callback_data === "book:testbook123:trprov");
    expect(toggle?.text).toContain("Model");
    expect(callbacksOf(kb)).toContain("book:testbook123:trpick");
  });

  it("does not show the model list on the main screen when the provider is model", async () => {
    const modelManager = await import("../../src/model/manager.js");
    const spy = vi.spyOn(modelManager, "getModelSelectionLists").mockResolvedValue({
      favorites: [{ providerID: "cliproxy", modelID: "gpt-5.6" }], recent: [], available: [],
    });
    try {
      const kb = await buildBookMenuKeyboard({ ...sampleBook, translatorModel: { providerID: "cliproxy", modelID: "gpt-5.6" } });
      expect(callbacksOf(kb).some((callback) => callback.includes(":trmodel:"))).toBe(false);
      expect(callbacksOf(kb)).toContain("book:testbook123:trpick");
    } finally {
      spy.mockRestore();
    }
  });

  it("shows Google on the toggle and hides the model button when the provider is google", async () => {
    const kb = await buildBookMenuKeyboard({ ...sampleBook, translatorProvider: "google" as const });
    const toggle = kb.inline_keyboard.flat().find((button) => "callback_data" in button && button.callback_data === "book:testbook123:trprov");
    expect(toggle?.text).toContain("Google");
    expect(callbacksOf(kb)).not.toContain("book:testbook123:trpick");
    expect(callbacksOf(kb).some((callback) => callback.includes(":trmodel:"))).toBe(false);
  });

  it("labels the Google button with the free mode by default", async () => {
    const kb = await buildBookMenuKeyboard({ ...sampleBook, translatorProvider: "google" as const });
    const toggle = kb.inline_keyboard.flat().find((button) => "callback_data" in button && button.callback_data === "book:testbook123:trprov");
    expect(toggle?.text).toBe("🌐 Translator: Google (free)");
  });

  it("labels the Google button with the key mode when GOOGLE_TRANSLATE_MODE is key", async () => {
    const { config } = await import("../../src/config.js");
    const previous = config.translator.googleMode;
    config.translator.googleMode = "key";
    try {
      const kb = await buildBookMenuKeyboard({ ...sampleBook, translatorProvider: "google" as const });
      const toggle = kb.inline_keyboard.flat().find((button) => "callback_data" in button && button.callback_data === "book:testbook123:trprov");
      expect(toggle?.text).toBe("🌐 Translator: Google (key)");
    } finally {
      config.translator.googleMode = previous;
    }
  });

  it("keeps translator callback payload within Telegram's 64-byte UTF-8 limit for long model IDs", async () => {
    const longModel = { providerID: "provider-with-a-long-name", modelID: "model/with/a/very/long/identifier-that-exceeds-telegram-callback-limits" };
    const kb = await buildTranslatorModelKeyboard({ ...sampleBook, translatorModel: longModel });
    expect(callbacksOf(kb).every((callback) => Buffer.byteLength(callback, "utf8") <= 64)).toBe(true);
  });

  it("second-level screen caps translator model buttons at 15, keeps favorites first and ends with Back", async () => {
    const modelManager = await import("../../src/model/manager.js");
    const available = Array.from({ length: 97 }, (_, index) => ({ providerID: "cliproxy", modelID: `model-${index}` }));
    const favorites = [{ providerID: "cliproxy", modelID: "favorite-model" }];
    const spy = vi.spyOn(modelManager, "getModelSelectionLists").mockResolvedValue({ favorites, recent: [], available });
    try {
      const kb = await buildTranslatorModelKeyboard(sampleBook);
      const callbacks = callbacksOf(kb);
      const modelCallbacks = callbacks.filter((callback) => callback.includes(":trmodel:"));
      expect(modelCallbacks.length).toBe(15);
      expect(modelCallbacks[0]).toBe("book:testbook123:trmodel:cliproxy:favorite-model");
      expect(modelCallbacks.every((callback) => Buffer.byteLength(callback, "utf8") <= 64)).toBe(true);
      expect(callbacks[callbacks.length - 1]).toBe("book:testbook123:trback");
      expect(callbacks.filter((callback) => callback.endsWith(":trback"))).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps the selected translator model visible on the second level even past the 15-model cap", async () => {
    const modelManager = await import("../../src/model/manager.js");
    const available = Array.from({ length: 97 }, (_, index) => ({ providerID: "cliproxy", modelID: `model-${index}` }));
    const spy = vi.spyOn(modelManager, "getModelSelectionLists").mockResolvedValue({ favorites: [], recent: [], available });
    try {
      const selected = { providerID: "cliproxy", modelID: "model-96" };
      const kb = await buildTranslatorModelKeyboard({ ...sampleBook, translatorModel: selected });
      const selectedButton = kb.inline_keyboard.flat().find((button) => "callback_data" in button && button.callback_data === "book:testbook123:trmodel:cliproxy:model-96");
      expect(selectedButton?.text).toContain("✅");
    } finally {
      spy.mockRestore();
    }
  });

  it("shows the pipeline order button with narrate-first as the default for a new book", async () => {
    const kb = await buildBookMenuKeyboard({ ...sampleBook, status: "configuring" });
    const button = kb.inline_keyboard.flat().find((btn) => "callback_data" in btn && btn.callback_data === "book:testbook123:order");
    expect(button?.text).toBe("🔁 Order: narrate → translate");
  });

  it("keeps the pipeline order button during narration and hides it once the book is done", async () => {
    for (const status of ["running", "paused"] as const) {
      const kb = await buildBookMenuKeyboard({ ...sampleBook, status, nextChapterIndex: 1, translationEnabled: true });
      const button = kb.inline_keyboard.flat().find((btn) => "callback_data" in btn && btn.callback_data === "book:testbook123:order");
      expect(button?.text, status).toBe("🔁 Order: translate → narrate");
    }
    const done = await buildBookMenuKeyboard({ ...sampleBook, status: "done", nextChapterIndex: 2 });
    expect(done.inline_keyboard.flat().some((btn) => "callback_data" in btn && btn.callback_data === "book:testbook123:order")).toBe(false);
  });

  it("offers the pipeline order switch at each chapter step", () => {
    const kb = buildContinueKeyboard({ ...sampleBook, status: "paused", nextChapterIndex: 1 });
    const callbacks = kb.inline_keyboard.flat().flatMap((btn) => ("callback_data" in btn ? [btn.callback_data] : []));
    expect(callbacks).toEqual(["book:testbook123:next", "book:testbook123:stop", "book:testbook123:auto", "book:testbook123:order"]);
  });

  it("offers separate chapter and remaining-translation actions only after original synthesis completes", async () => {
    const configuring = await buildBookMenuKeyboard(sampleBook);
    expect(configuring.inline_keyboard.flat().some((button) => "callback_data" in button && button.callback_data.endsWith(":translate_remaining"))).toBe(false);
    const completed = await buildBookMenuKeyboard({
      ...sampleBook,
      status: "done",
      postVoicingTranslationEnabled: true,
      chapters: sampleBook.chapters.map((chapter) => ({ ...chapter, status: "done" as const })),
    });
    const callbacks = completed.inline_keyboard.flat().flatMap((button) => "callback_data" in button ? [button.callback_data] : []);
    expect(callbacks).toContain("book:testbook123:translate_remaining");
    expect(callbacks).toContain("book:testbook123:translate_chapter:0");
  });

  it("hides post-voicing translation actions when the feature is disabled", async () => {
    const completed = await buildBookMenuKeyboard({
      ...sampleBook,
      status: "done",
      chapters: sampleBook.chapters.map((chapter) => ({ ...chapter, status: "done" as const })),
      postVoicingTranslationEnabled: false,
    });
    const callbacks = completed.inline_keyboard.flat().flatMap((button) => "callback_data" in button ? [button.callback_data] : []);
    expect(callbacks.some((callback) => callback.includes(":translate_"))).toBe(false);
  });

  it("updates an already-sent menu after voice samples finish", async () => {
    const { startSamplesRun } = await import("../../src/book/menu.js");
    const editMessageText = vi.fn().mockResolvedValue(true);
    startSamplesRun({ editMessageText } as unknown as Parameters<typeof startSamplesRun>[0], sampleBook, "model", 50);
    await vi.waitFor(() => expect(editMessageText).toHaveBeenCalled());
    expect(editMessageText.mock.calls[0]?.[1]).toBe(50);
  });

  it("shows the parts toggle as on when intermediate parts are enabled", async () => {
    const kb = await buildBookMenuKeyboard({ ...sampleBook, sendIntermediateParts: true });
    const labels = kb.inline_keyboard.flat().map((btn) => btn.text);
    expect(labels).toContain("📦 Parts: on");
  });

  it("does not tell the user the model on the menu is for narration", () => {
    const text = buildBookMenuText(sampleBook);
    expect(text).not.toMatch(/model and voice/i);
    expect(text).toContain("translator");
  });

  it("builds menu text with different samples status", () => {
    const textChecking = buildBookMenuText(sampleBook, { samplesPending: true });
    expect(textChecking).toContain("War and Peace");

    const textBlocked = buildBookMenuText(sampleBook, { dmBlocked: true });
    expect(textBlocked).toContain("War and Peace");

    const textSent = buildBookMenuText(sampleBook, { delivered: GEMINI_TTS_VOICES.length });
    expect(textSent).toContain("War and Peace");
  });

  it("shows how many of N voices were delivered when some are missing", () => {
    const text = buildBookMenuText(sampleBook, { delivered: 4 });
    expect(text).toContain(`4/${GEMINI_TTS_VOICES.length}`);
    expect(text).toContain("sending continues");
  });

  it("does not claim all samples were sent while voices are still missing", () => {
    const text = buildBookMenuText(sampleBook, { delivered: 0 });
    expect(text).not.toContain("Voice samples sent to your private chat.");
  });

  it("shows all-sent text only when every voice was delivered", () => {
    const text = buildBookMenuText(sampleBook, { delivered: GEMINI_TTS_VOICES.length });
    expect(text).toContain("Voice samples sent to your private chat.");
  });

  beforeEach(() => {
    vi.mocked(getSamplesStatus).mockResolvedValue({
      userId: 42,
      sentVoices: [],
      missingVoices: ["Kore"],
    });
    vi.mocked(ensureVoiceSamplesSent).mockResolvedValue({
      sent: ["Kore"],
      skipped: [],
      failed: [],
      dmBlocked: false,
    });
  });

  it("runs the shared samples send and reports delivered/total counts", async () => {
    const api = {} as never;
    const res = await checkAndSendSamples(api, 42, "gemini-3.8-flash-tts");
    expect(ensureVoiceSamplesSent).toHaveBeenCalledWith(api, 42, "gemini-3.8-flash-tts");
    expect(getSamplesStatus).toHaveBeenCalledWith(42);
    expect(res).toEqual({ dmBlocked: false, delivered: 0, total: GEMINI_TTS_VOICES.length });
  });
});
