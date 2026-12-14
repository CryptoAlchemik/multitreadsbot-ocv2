import type { Context } from "grammy";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { handleBookCallback } from "../../src/book/callbacks.js";
import { saveBook, resetBookProgressState, getBook, initBookProgressState, flushBookProgressState, getBookDataDir } from "../../src/book/progress.js";
import { mergeDeliveredBookAudio } from "../../src/book/telegram-audio-merge.js";
import * as telegramAudioMerge from "../../src/book/telegram-audio-merge.js";
import * as chapterDelivery from "../../src/book/chapter-delivery.js";
import { t } from "../../src/i18n/index.js";
import { logger } from "../../src/utils/logger.js";
import fsSync from "node:fs";
import path from "node:path";
import { GEMINI_TTS_MODELS, GEMINI_TTS_VOICES } from "../../src/tts/selection.js";
import { useIsolatedScratchDir } from "../helpers/isolated-scratch.js";

vi.mock("../../src/book/samples.js", () => ({
  getSamplesStatus: vi.fn(),
  ensureVoiceSamplesSent: vi.fn(),
}));

import { ensureVoiceSamplesSent, getSamplesStatus } from "../../src/book/samples.js";

vi.mock("../../src/book/flow.js", () => ({
  runBookFlow: vi.fn(),
  abortBookFlow: vi.fn(),
  isBookFlowRunning: vi.fn().mockReturnValue(false),
  reserveBookFlow: vi.fn().mockReturnValue(new AbortController()),
  releaseBookFlowReservation: vi.fn(),
  runReservedBookFlow: vi.fn().mockResolvedValue(undefined),
  publishBookAlbums: vi.fn().mockResolvedValue(undefined),
}));

import { runBookFlow, abortBookFlow, reserveBookFlow, releaseBookFlowReservation, runReservedBookFlow, publishBookAlbums } from "../../src/book/flow.js";

describe("book callbacks", () => {
  const scratchDir = useIsolatedScratchDir();

  beforeEach(() => {
    resetBookProgressState();
    vi.mocked(reserveBookFlow).mockReturnValue(new AbortController());
    vi.mocked(runReservedBookFlow).mockResolvedValue(undefined);
    vi.mocked(publishBookAlbums).mockResolvedValue(undefined);
    vi.mocked(getSamplesStatus).mockResolvedValue({ userId: 42, sentVoices: [], missingVoices: [] });
    vi.mocked(ensureVoiceSamplesSent).mockResolvedValue({
      sent: ["Kore"],
      skipped: [],
      failed: [],
      dmBlocked: false,
    });
  });

  function makeContext(data?: string, fromId = 42, messageThreadId = 200, messageId = 10, chatId = 100) {
    return {
      callbackQuery: data ? { data, message: { message_id: messageId, chat: { id: chatId }, message_thread_id: messageThreadId } } : undefined,
      from: { id: fromId },
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
      api: {
        editMessageText: vi.fn().mockResolvedValue(true),
        editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
      },
    } as unknown as Context;
  }

  it("skips chapters with a completed translation when translating remaining chapters", async () => {
    const book = {
      id: "translated-skip", chatId: 100, threadId: 200, ownerId: 42, title: "Book", status: "done",
      chapters: [{ index: 0, title: "One", status: "done" }], nextChapterIndex: 1, awaitingContinue: false,
      menuMessageId: 10, postVoicingTranslationEnabled: true,
      translatedChapters: { 0: { language: "ru", model: { providerID: "p", modelID: "m" }, sourceHash: "hash", translatedText: "text", state: "complete", completedSubChunks: [0], sentGroups: [] } }, updatedAt: Date.now(),
    };
    saveBook(book);
    const ctx = makeContext(`book:${book.id}:translate_remaining`);
    await handleBookCallback(ctx);
    expect(reserveBookFlow).not.toHaveBeenCalled();
  });

  it("ignores non-book callbacks", async () => {
    const ctx = makeContext("tr:fix:abc");
    const handled = await handleBookCallback(ctx);
    expect(handled).toBe(false);
  });

  it("rejects foreign users with alert", async () => {
    saveBook({
      id: "b1",
      chatId: 100,
      threadId: 200,
      userId: 42,
      title: "My Book",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    const ctx = makeContext("book:b1:start", 999); // foreign user 999 != 42
    const handled = await handleBookCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledTimes(1);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true }),
    );
    expect(runBookFlow).not.toHaveBeenCalled();
  });

  it("persists the Russian narration toggle and translator model independently from TTS", async () => {
    const modelManager = await import("../../src/model/manager.js");
    vi.spyOn(modelManager, "getModelSelectionLists").mockResolvedValue({ favorites: [{ providerID: "cliproxy", modelID: "gpt-5.6" }], recent: [], available: [] });
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-translation", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: { provider: "gemini" as const, model: "gemini-3.8-flash-tts", voice: "Kore" },
      chapters: [], nextChapterIndex: 0, awaitingContinue: false, status: "configuring", menuMessageId: 10, updatedAt: Date.now(),
    };
    saveBook(book);

    await handleBookCallback(makeContext("book:b-translation:tr"));
    expect(getBook(book.id)?.translationEnabled).toBe(true);
    await handleBookCallback(makeContext("book:b-translation:trmodel:cliproxy:gpt-5.6"));

    expect(getBook(book.id)?.translatorModel).toEqual({ providerID: "cliproxy", modelID: "gpt-5.6" });
    expect(getBook(book.id)?.voice).toEqual(book.voice);
  });

  it("rejects translated post-voicing actions from a message other than the book menu", async () => {
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-post-voice", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 10, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done" as const,
      finalAlbumPhase: "completed" as const, menuMessageId: 10, updatedAt: Date.now(),
    };
    saveBook(book);
    const ctx = makeContext("book:b-post-voice:translate_chapter:0", 42, 201);
    Object.assign(ctx.api, { sendMessage: vi.fn().mockResolvedValue({ message_id: 20 }) });

    await handleBookCallback(ctx);

    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    expect(ctx.api.sendMessage).not.toHaveBeenCalled();
    expect(getBook(book.id)?.translatedChapters).toBeUndefined();
  });

  it("rejects post-voicing translation callbacks while the feature is disabled", async () => {
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-post-voice-disabled", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 10, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done" as const,
      finalAlbumPhase: "completed" as const, menuMessageId: 10, postVoicingTranslationEnabled: false, updatedAt: Date.now(),
    };
    saveBook(book);
    const ctx = makeContext("book:b-post-voice-disabled:translate_chapter:0");
    Object.assign(ctx.api, { sendMessage: vi.fn().mockResolvedValue({ message_id: 20 }) });

    await handleBookCallback(ctx);

    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    expect(ctx.api.sendMessage).not.toHaveBeenCalled();
    expect(getBook(book.id)?.translatedChapters).toBeUndefined();
  });

  it("accepts translate_chapter callback from the exact chapter audio message when post-voicing is enabled", async () => {
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-chapter-audio-msg", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 10, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done" as const,
      menuMessageId: 10, postVoicingTranslationEnabled: true,
      chapterAudioMessageIds: { 0: 555 },
      telegramChapterAudioState: { 0: { complete: true, messageId: 555, fileId: "file-555" } },
      updatedAt: Date.now(),
    };
    saveBook(book);
    // Callback sent from message_id 555 (matching chapter 0's audio message)
    const ctx = makeContext("book:b-chapter-audio-msg:translate_chapter:0", 42, 200, 555, 100);
    Object.assign(ctx.api, { sendMessage: vi.fn().mockResolvedValue({ message_id: 20 }) });

    await handleBookCallback(ctx);

    // Should not reject with action unavailable alert
    expect(ctx.answerCallbackQuery).not.toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    expect(reserveBookFlow).toHaveBeenCalledWith(book.id);
  });

  it("accepts translate_chapter callback from the exact chapter audio message without pre-toggling post-voicing", async () => {
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-chapter-audio-no-pretoggle", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 10, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done" as const,
      menuMessageId: 10,
      postVoicingTranslationEnabled: false, // NOT pre-toggled
      chapterAudioMessageIds: { 0: 555 },
      telegramChapterAudioState: { 0: { complete: true, messageId: 555, fileId: "file-555" } },
      updatedAt: Date.now(),
    };
    saveBook(book);
    const ctx = makeContext("book:b-chapter-audio-no-pretoggle:translate_chapter:0", 42, 200, 555, 100);
    Object.assign(ctx.api, { sendMessage: vi.fn().mockResolvedValue({ message_id: 20 }) });

    await handleBookCallback(ctx);

    // Should NOT reject with action_unavailable
    expect(ctx.answerCallbackQuery).not.toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    expect(reserveBookFlow).toHaveBeenCalledWith(book.id);
    // Setting should now be explicitly enabled
    expect(getBook(book.id)?.postVoicingTranslationEnabled).toBe(true);
  });

  it("accepts translate_remaining callback from translationRemainingPromptMessageId", async () => {
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-remaining-prompt-valid", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 10, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done" as const,
      menuMessageId: 10,
      translationRemainingPromptMessageId: 777,
      postVoicingTranslationEnabled: true,
      updatedAt: Date.now(),
    };
    saveBook(book);
    const ctx = makeContext("book:b-remaining-prompt-valid:translate_remaining", 42, 200, 777, 100);
    Object.assign(ctx.api, { sendMessage: vi.fn().mockResolvedValue({ message_id: 20 }) });

    await handleBookCallback(ctx);

    expect(ctx.answerCallbackQuery).not.toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    expect(reserveBookFlow).toHaveBeenCalledWith(book.id);
  });

  it("rejects translate_remaining callback from an unauthorized message ID", async () => {
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-remaining-prompt-invalid", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 10, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done" as const,
      menuMessageId: 10,
      translationRemainingPromptMessageId: 777,
      postVoicingTranslationEnabled: true,
      updatedAt: Date.now(),
    };
    saveBook(book);
    // Callback from wrong message 888 (neither menuMessageId 10 nor prompt 777)
    const ctx = makeContext("book:b-remaining-prompt-invalid:translate_remaining", 42, 200, 888, 100);

    await handleBookCallback(ctx);

    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    expect(reserveBookFlow).not.toHaveBeenCalled();
  });

  it("rejects translate_chapter callback when message_id does not match the chapter audio message", async () => {
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-chapter-audio-mismatch", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null,
      chapters: [
        { index: 0, title: "Chapter 1", charCount: 10, status: "done" as const },
        { index: 1, title: "Chapter 2", charCount: 10, status: "done" as const },
      ],
      nextChapterIndex: 2, awaitingContinue: false, status: "done" as const,
      menuMessageId: 10, postVoicingTranslationEnabled: true,
      chapterAudioMessageIds: { 0: 555, 1: 556 },
      updatedAt: Date.now(),
    };
    saveBook(book);
    // Button on chapter 1's audio message (556) but requesting translate_chapter:0
    const ctx = makeContext("book:b-chapter-audio-mismatch:translate_chapter:0", 42, 200, 556, 100);
    await handleBookCallback(ctx);

    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    expect(reserveBookFlow).not.toHaveBeenCalled();
  });

  it("rejects translate_chapter callback when book status is running", async () => {
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-chapter-audio-running", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 10, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "running" as const,
      menuMessageId: 10, postVoicingTranslationEnabled: true,
      chapterAudioMessageIds: { 0: 555 },
      updatedAt: Date.now(),
    };
    saveBook(book);
    const ctx = makeContext("book:b-chapter-audio-running:translate_chapter:0", 42, 200, 555, 100);
    await handleBookCallback(ctx);

    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    expect(reserveBookFlow).not.toHaveBeenCalled();
  });

  it("rejects translate_chapter callback when translationEnabled is true", async () => {
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-chapter-audio-fulltrans", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 10, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done" as const,
      menuMessageId: 10, translationEnabled: true, postVoicingTranslationEnabled: true,
      chapterAudioMessageIds: { 0: 555 },
      updatedAt: Date.now(),
    };
    saveBook(book);
    const ctx = makeContext("book:b-chapter-audio-fulltrans:translate_chapter:0", 42, 200, 555, 100);
    await handleBookCallback(ctx);

    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    expect(reserveBookFlow).not.toHaveBeenCalled();
  });

  it("rejects translate_chapter callback from a non-owner user", async () => {
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-chapter-audio-nonowner", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 10, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done" as const,
      menuMessageId: 10, postVoicingTranslationEnabled: true,
      chapterAudioMessageIds: { 0: 555 },
      updatedAt: Date.now(),
    };
    saveBook(book);
    const ctx = makeContext("book:b-chapter-audio-nonowner:translate_chapter:0", 999, 200, 555, 100);
    await handleBookCallback(ctx);

    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    expect(reserveBookFlow).not.toHaveBeenCalled();
  });

  describe("translate_chapter while the book is paused", () => {
    function chapterBook(id: string, overrides: Partial<import("../../src/book/progress.js").StoredBookState> = {}): import("../../src/book/progress.js").StoredBookState {
      return {
        id, chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
        sourcePath: "", voice: null,
        chapters: [
          { index: 0, title: "Chapter 1", charCount: 10, status: "done" as const },
          { index: 1, title: "Chapter 2", charCount: 10, status: "pending" as const },
        ],
        nextChapterIndex: 1, awaitingContinue: true, status: "paused" as const,
        menuMessageId: 10, postVoicingTranslationEnabled: true,
        chapterAudioMessageIds: { 0: 555 },
        telegramChapterAudioState: { 0: { complete: true, messageId: 555, fileId: "file-555" } },
        updatedAt: Date.now(),
        ...overrides,
      };
    }

    async function pressOnChapterAudio(book: import("../../src/book/progress.js").StoredBookState, messageId = 555) {
      saveBook(book);
      const ctx = makeContext(`book:${book.id}:translate_chapter:0`, 42, 200, messageId, 100);
      Object.assign(ctx.api, { sendMessage: vi.fn().mockResolvedValue({ message_id: 20 }) });
      await handleBookCallback(ctx);
      return ctx;
    }

    it("accepts a finished chapter of a paused book", async () => {
      const ctx = await pressOnChapterAudio(chapterBook("b-paused-accept"));

      expect(ctx.answerCallbackQuery).not.toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
      expect(reserveBookFlow).toHaveBeenCalledWith("b-paused-accept");
    });

    it("keeps the book paused and the narration position untouched by the accepted action", async () => {
      await pressOnChapterAudio(chapterBook("b-paused-untouched"));

      const stored = getBook("b-paused-untouched");
      expect(stored?.status).toBe("paused");
      expect(stored?.awaitingContinue).toBe(true);
      expect(stored?.nextChapterIndex).toBe(1);
      expect(stored?.chapters[1]?.status).toBe("pending");
    });

    it.each(["configuring", "awaiting_file"] as const)("refuses a %s book", async (status) => {
      const ctx = await pressOnChapterAudio(chapterBook(`b-status-${status}`, { status, awaitingContinue: false }));

      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
      expect(reserveBookFlow).not.toHaveBeenCalled();
    });

    it("still accepts a done book", async () => {
      const ctx = await pressOnChapterAudio(chapterBook("b-done-accept", { status: "done", awaitingContinue: false }));

      expect(ctx.answerCallbackQuery).not.toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
      expect(reserveBookFlow).toHaveBeenCalledWith("b-done-accept");
    });

    it("refuses a paused book whose chapter has no delivered audio", async () => {
      const book = chapterBook("b-paused-no-audio", { chapterAudioMessageIds: {}, telegramChapterAudioState: {} });
      saveBook(book);
      const ctx = makeContext("book:b-paused-no-audio:translate_chapter:0", 42, 200, 10, 100);
      Object.assign(ctx.api, { sendMessage: vi.fn().mockResolvedValue({ message_id: 20 }) });

      await handleBookCallback(ctx);

      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
      expect(reserveBookFlow).not.toHaveBeenCalled();
    });

    it("refuses a paused book whose chapter audio is marked incomplete", async () => {
      const book = chapterBook("b-paused-incomplete", { chapterAudioMessageIds: {}, telegramChapterAudioState: { 0: { complete: false } } });
      saveBook(book);
      const ctx = makeContext("book:b-paused-incomplete:translate_chapter:0", 42, 200, 10, 100);

      await handleBookCallback(ctx);

      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
      expect(reserveBookFlow).not.toHaveBeenCalled();
    });

    it("refuses a paused book that already translates the whole book", async () => {
      const ctx = await pressOnChapterAudio(chapterBook("b-paused-fulltrans", { translationEnabled: true }));

      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
      expect(reserveBookFlow).not.toHaveBeenCalled();
    });

    it("refuses a paused book when the chapter itself is not finished", async () => {
      const book = chapterBook("b-paused-chapter-pending", {
        chapters: [{ index: 0, title: "Chapter 1", charCount: 10, status: "pending" as const }],
      });
      const ctx = await pressOnChapterAudio(book);

      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    });
  });

  it("switches the pipeline order of a narrating book for the next chapter only", async () => {
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-order", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null, nextChapterIndex: 1, awaitingContinue: true, status: "paused", menuMessageId: 10,
      chapters: [
        { index: 0, title: "One", charCount: 10, status: "done" },
        { index: 1, title: "Two", charCount: 10, status: "pending" },
      ],
      updatedAt: Date.now(),
    };
    saveBook(book);
    const ctx = makeContext("book:b-order:order", 42, 200, 77);

    await handleBookCallback(ctx);

    const updated = getBook(book.id);
    expect(updated?.translationEnabled).toBe(true);
    expect(updated?.nextChapterIndex).toBe(1);
    expect(updated?.chapters.map((chapter) => chapter.status)).toEqual(["done", "pending"]);
    expect(runBookFlow).not.toHaveBeenCalled();
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("book.order.changed") });

    await handleBookCallback(makeContext("book:b-order:order", 42, 200, 77));
    expect(getBook(book.id)?.translationEnabled).toBe(false);
  });

  it("refuses the pipeline order switch when no chapter is left to narrate", async () => {
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-order-done", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null, nextChapterIndex: 1, awaitingContinue: false, status: "done", menuMessageId: 10,
      chapters: [{ index: 0, title: "One", charCount: 10, status: "done" }],
      updatedAt: Date.now(),
    };
    saveBook(book);
    const ctx = makeContext("book:b-order-done:order");

    await handleBookCallback(ctx);

    expect(getBook(book.id)?.translationEnabled).toBeUndefined();
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
  });

  it("rejects the translation toggle from a foreign topic or message", async () => {
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-scope-toggle", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null, chapters: [], nextChapterIndex: 0, awaitingContinue: false,
      status: "done", menuMessageId: 10, updatedAt: Date.now(),
    };
    saveBook(book);
    const ctx = makeContext("book:b-scope-toggle:tr", 42, 201);
    await handleBookCallback(ctx);
    expect(getBook(book.id)?.postVoicingTranslationEnabled).toBeUndefined();
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
  });

  describe("translator provider switch", () => {
    function configuringBook(id: string, extra: Partial<import("../../src/book/progress.js").StoredBookState> = {}): import("../../src/book/progress.js").StoredBookState {
      return {
        id, chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
        sourcePath: "", voice: { provider: "gemini" as const, model: "gemini-3.8-flash-tts", voice: "Kore" },
        chapters: [], nextChapterIndex: 0, awaitingContinue: false, status: "configuring", menuMessageId: 10, updatedAt: Date.now(),
        ...extra,
      };
    }

    it("trprov toggles model -> google -> model and persists it", async () => {
      saveBook(configuringBook("b-trprov"));

      await handleBookCallback(makeContext("book:b-trprov:trprov"));
      expect(getBook("b-trprov")?.translatorProvider).toBe("google");
      await handleBookCallback(makeContext("book:b-trprov:trprov"));
      expect(getBook("b-trprov")?.translatorProvider).toBe("model");
    });

    it("trprov re-renders the book menu", async () => {
      saveBook(configuringBook("b-trprov-render"));
      const ctx = makeContext("book:b-trprov-render:trprov");
      await handleBookCallback(ctx);
      expect(ctx.api.editMessageText).toHaveBeenCalled();
    });

    it("refuses trprov once narration or translation has started", async () => {
      saveBook(configuringBook("b-trprov-running", { status: "running", translationEnabled: true }));
      const running = makeContext("book:b-trprov-running:trprov");
      await handleBookCallback(running);
      expect(getBook("b-trprov-running")?.translatorProvider).toBeUndefined();
      expect(running.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));

      saveBook(configuringBook("b-trprov-translated", {
        status: "done",
        translatedChapters: { 0: { language: "ru", model: { providerID: "p", modelID: "m" }, sourceHash: "h", translatedText: "t", state: "running", completedSubChunks: [] } },
      }));
      const translated = makeContext("book:b-trprov-translated:trprov");
      await handleBookCallback(translated);
      expect(getBook("b-trprov-translated")?.translatorProvider).toBeUndefined();
      expect(translated.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    });

    it("trpick opens the model screen and trback returns to the main menu", async () => {
      saveBook(configuringBook("b-trpick"));

      const pick = makeContext("book:b-trpick:trpick");
      await handleBookCallback(pick);
      expect(pick.api.editMessageReplyMarkup).toHaveBeenCalledTimes(1);
      const pickMarkup = vi.mocked(pick.api.editMessageReplyMarkup).mock.calls[0]?.[2] as { reply_markup: { inline_keyboard: { callback_data?: string }[][] } };
      const pickCallbacks = pickMarkup.reply_markup.inline_keyboard.flat().map((button) => button.callback_data);
      expect(pickCallbacks).toContain("book:b-trpick:trback");
      expect(pickCallbacks).not.toContain("book:b-trpick:trprov");

      const back = makeContext("book:b-trpick:trback");
      await handleBookCallback(back);
      expect(back.api.editMessageText).toHaveBeenCalledTimes(1);
      const backMarkup = vi.mocked(back.api.editMessageText).mock.calls[0]?.[3] as { reply_markup: { inline_keyboard: { callback_data?: string }[][] } };
      const backCallbacks = backMarkup.reply_markup.inline_keyboard.flat().map((button) => button.callback_data);
      expect(backCallbacks).toContain("book:b-trpick:trprov");
      expect(backCallbacks).toContain("book:b-trpick:trpick");
    });

    it("does not open the model screen when the provider is google", async () => {
      saveBook(configuringBook("b-trpick-google", { translatorProvider: "google" }));
      const ctx = makeContext("book:b-trpick-google:trpick");
      await handleBookCallback(ctx);
      expect(ctx.api.editMessageReplyMarkup).not.toHaveBeenCalled();
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    });

    it("rejects translator navigation from a message other than the book menu", async () => {
      saveBook(configuringBook("b-trpick-foreign"));
      const ctx = makeContext("book:b-trpick-foreign:trpick", 42, 200, 99);
      await handleBookCallback(ctx);
      expect(ctx.api.editMessageReplyMarkup).not.toHaveBeenCalled();
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    });

    it("trmodel from the second level stays on the model screen and keeps the provider", async () => {
      const modelManager = await import("../../src/model/manager.js");
      vi.spyOn(modelManager, "getModelSelectionLists").mockResolvedValue({ favorites: [{ providerID: "cliproxy", modelID: "gpt-5.6" }], recent: [], available: [] });
      saveBook(configuringBook("b-trmodel-l2"));
      const ctx = makeContext("book:b-trmodel-l2:trmodel:cliproxy:gpt-5.6");
      await handleBookCallback(ctx);
      expect(getBook("b-trmodel-l2")?.translatorModel).toEqual({ providerID: "cliproxy", modelID: "gpt-5.6" });
      expect(getBook("b-trmodel-l2")?.translatorProvider).toBeUndefined();
      expect(ctx.api.editMessageReplyMarkup).toHaveBeenCalledTimes(1);
    });

    it("ignores a stale trmodel press while the provider is google", async () => {
      const modelManager = await import("../../src/model/manager.js");
      vi.spyOn(modelManager, "getModelSelectionLists").mockResolvedValue({ favorites: [{ providerID: "cliproxy", modelID: "gpt-5.6" }], recent: [], available: [] });
      saveBook(configuringBook("b-trmodel-google", { translatorProvider: "google" }));
      const ctx = makeContext("book:b-trmodel-google:trmodel:cliproxy:gpt-5.6");
      await handleBookCallback(ctx);
      expect(getBook("b-trmodel-google")?.translatorModel).toBeUndefined();
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    });
  });

  it("rejects a translator model change after translation state exists", async () => {
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-translated-model", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null, chapters: [{ index: 0, title: "Chapter", charCount: 10, status: "done" }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done", menuMessageId: 10,
      translatorModel: { providerID: "provider-a", modelID: "model-a" },
      translatedChapters: { 0: { language: "ru", model: { providerID: "provider-a", modelID: "model-a" }, sourceHash: "hash", translatedText: "sent", state: "complete", audioPath: "/kept.ogg", sentGroups: [0] } },
      updatedAt: Date.now(),
    };
    saveBook(book);
    await handleBookCallback(makeContext("book:b-translated-model:trmodel:provider-b:model-b"));
    expect(getBook(book.id)?.translatorModel).toEqual({ providerID: "provider-a", modelID: "model-a" });
    expect(getBook(book.id)?.translatedChapters?.[0]?.sentGroups).toEqual([0]);
  });

  it("locks translator model changes after a translated chapter enters running state", async () => {
    const modelManager = await import("../../src/model/manager.js");
    vi.spyOn(modelManager, "getModelSelectionLists").mockResolvedValue({ favorites: [{ providerID: "provider-b", modelID: "model-b" }], recent: [], available: [] });
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-running-translator-model", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null, chapters: [{ index: 0, title: "Chapter", charCount: 10, status: "done" }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done", menuMessageId: 10,
      translatorModel: { providerID: "provider-a", modelID: "model-a" },
      translatedChapters: { 0: { language: "ru", model: { providerID: "provider-a", modelID: "model-a" }, sourceHash: "hash", translatedText: "partial", state: "running", completedSubChunks: [] } },
      updatedAt: Date.now(),
    };
    saveBook(book);

    await handleBookCallback(makeContext("book:b-running-translator-model:trmodel:provider-b:model-b"));

    expect(getBook(book.id)?.translatorModel).toEqual({ providerID: "provider-a", modelID: "model-a" });
  });

  it("freezes translation settings and model once narration starts", async () => {
    const modelManager = await import("../../src/model/manager.js");
    vi.spyOn(modelManager, "getModelSelectionLists").mockResolvedValue({ favorites: [{ providerID: "provider-b", modelID: "model-b" }], recent: [], available: [] });
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-narration-running", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null, chapters: [{ index: 0, title: "Chapter", charCount: 10, status: "running" }],
      nextChapterIndex: 0, awaitingContinue: false, status: "running", menuMessageId: 10,
      translationEnabled: true,
      translatorModel: { providerID: "provider-a", modelID: "model-a" },
      updatedAt: Date.now(),
    };
    saveBook(book);

    const trCtx = makeContext("book:b-narration-running:tr");
    await handleBookCallback(trCtx);
    expect(getBook(book.id)?.translationEnabled).toBe(true);
    expect(getBook(book.id)?.postVoicingTranslationEnabled).toBeUndefined();
    expect(trCtx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));

    const trModelCtx = makeContext("book:b-narration-running:trmodel:provider-b:model-b");
    await handleBookCallback(trModelCtx);
    expect(getBook(book.id)?.translatorModel).toEqual({ providerID: "provider-a", modelID: "model-a" });
    expect(trModelCtx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
  });

  it("freezes TTS voice settings after translated narration begins", async () => {
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-voice-locked", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" },
      chapters: [{ index: 0, title: "Chapter", charCount: 10, status: "done" }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done", menuMessageId: 10,
      postVoicingTranslationEnabled: true,
      translatedChapters: { 0: { language: "ru", model: { providerID: "provider-a", modelID: "model-a" }, sourceHash: "hash", translatedText: "started", state: "running", completedSubChunks: [] } },
      updatedAt: Date.now(),
    };
    saveBook(book);
    const modelCallback = makeContext("book:b-voice-locked:m:1");
    await handleBookCallback(modelCallback);
    const voiceCallback = makeContext("book:b-voice-locked:v:2");
    await handleBookCallback(voiceCallback);
    expect(getBook(book.id)?.voice).toEqual(book.voice);
  });

  it("answers and releases its reservation when translation file reading fails", async () => {
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-read-failure", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null, chapters: [{ index: 0, title: "Chapter", charCount: 10, status: "done" }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done", menuMessageId: 10, postVoicingTranslationEnabled: true, updatedAt: Date.now(),
    };
    saveBook(book);
    const ctx = makeContext("book:b-read-failure:translate_chapter:0");
    Object.assign(ctx.api, { sendMessage: vi.fn().mockResolvedValue({ message_id: 11 }) });
    await expect(handleBookCallback(ctx)).resolves.toBe(true);
    expect(reserveBookFlow).toHaveBeenCalledWith(book.id);
    expect(releaseBookFlowReservation).toHaveBeenCalledWith(book.id, expect.any(AbortController));
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith();
    expect(ctx.api.sendMessage).toHaveBeenCalledWith(book.chatId, expect.any(String), { message_thread_id: book.threadId });
  });

  it("releases the translation reservation when answering the callback fails", async () => {
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-answer-failure", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null, chapters: [{ index: 0, title: "Chapter", charCount: 10, status: "done" }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done", menuMessageId: 10, postVoicingTranslationEnabled: true, updatedAt: Date.now(),
    };
    saveBook(book);
    const ctx = makeContext("book:b-answer-failure:translate_chapter:0");
    Object.assign(ctx, { answerCallbackQuery: vi.fn().mockRejectedValue(new Error("query expired")) });
    Object.assign(ctx.api, { sendMessage: vi.fn().mockResolvedValue({ message_id: 11 }) });
    await expect(handleBookCallback(ctx)).resolves.toBe(true);
    expect(reserveBookFlow).toHaveBeenCalledWith(book.id);
    expect(releaseBookFlowReservation).toHaveBeenCalledWith(book.id, expect.any(AbortController));
  });

  it("persists distinct start-dialog translation setting and post-voicing setting", async () => {
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-separate-translation", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null, chapters: [], nextChapterIndex: 0, awaitingContinue: false,
      status: "configuring" as const, menuMessageId: 10, finalAlbumPhase: "completed", updatedAt: Date.now(),
    };
    saveBook(book);
    await handleBookCallback(makeContext("book:b-separate-translation:tr"));
    expect(getBook(book.id)?.translationEnabled).toBe(true);
    expect(getBook(book.id)?.postVoicingTranslationEnabled).toBeUndefined();

    const doneBook = { ...book, status: "done" as const };
    saveBook(doneBook);
    await handleBookCallback(makeContext("book:b-separate-translation:tr"));
    expect(getBook(book.id)?.translationEnabled).toBe(true);
    expect(getBook(book.id)?.postVoicingTranslationEnabled).toBe(true);
  });

  it("allows toggling post-voicing translation before start in configuring status", async () => {
    const book: import("../../src/book/progress.js").StoredBookState = {
      id: "b-toggle-before-start", chatId: 100, threadId: 200, userId: 42, title: "Book", format: "txt",
      sourcePath: "", voice: null, chapters: [], nextChapterIndex: 0, awaitingContinue: false,
      status: "configuring" as const, menuMessageId: 10, updatedAt: Date.now(),
    };
    saveBook(book);
    await handleBookCallback(makeContext("book:b-toggle-before-start:tr:post"));
    expect(getBook(book.id)?.postVoicingTranslationEnabled).toBe(true);
    expect(getBook(book.id)?.translationEnabled).toBeFalsy();

    await handleBookCallback(makeContext("book:b-toggle-before-start:tr:post"));
    expect(getBook(book.id)?.postVoicingTranslationEnabled).toBe(false);
  });

  it("rejects stale / non-existent books with alert exactly once", async () => {
    const ctx = makeContext("book:non_existent:start", 42);
    const handled = await handleBookCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledTimes(1);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true }),
    );
    expect(runBookFlow).not.toHaveBeenCalled();
  });

  it("answers plain callback exactly once for valid user", async () => {
    saveBook({
      id: "b1",
      chatId: 100,
      threadId: 200,
      userId: 42,
      title: "My Book",
      format: "txt",
      sourcePath: "",
      voice: null,
      menuMessageId: 10,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    const ctx = makeContext("book:b1:start", 42);
    const handled = await handleBookCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledTimes(1);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith();
    expect(runBookFlow).toHaveBeenCalled();
  });

  it("rejects skip while final album groups are being published", async () => {
    saveBook({
      id: "b-album",
      chatId: 100,
      threadId: 200,
      userId: 42,
      title: "My Book",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: Array.from({ length: 11 }, (_, index) => ({
        index,
        title: `Chapter ${index + 1}`,
        charCount: 30,
        status: index < 9 ? "done" as const : "pending" as const,
      })),
      nextChapterIndex: 9,
      awaitingContinue: true,
      finalAlbumPhase: "publishing_final_album",
      finalAlbumSentGroups: [0],
      updatedAt: Date.now(),
    });

    await handleBookCallback(makeContext("book:b-album:skip", 42));

    expect(getBook("b-album")?.nextChapterIndex).toBe(9);
    expect(getBook("b-album")?.finalAlbumSentGroups).toEqual([0]);
    expect(runBookFlow).not.toHaveBeenCalled();
  });

  it("does not run a manual album retry unless its explicit request is durably recorded", async () => {
    const statePath = `${scratchDir()}/book-retry-callback-state-${process.pid}.json`;
    initBookProgressState(statePath);
    saveBook({
      id: "b-retry-ambiguous", chatId: 100, threadId: 200, userId: 42,
      title: "My Book", format: "txt", sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 30, status: "done" }],
      nextChapterIndex: 1, awaitingContinue: true, status: "paused", autoContinue: false,
      finalAlbumPhase: "album_group_rejected", finalAlbumSentGroups: [0], finalAlbumRejectedGroup: 1, updatedAt: Date.now(),
    });
    flushBookProgressState();
    const renameSync = fsSync.renameSync;
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (String(oldPath).endsWith(".tmp") && String(newPath) === statePath) throw new Error("disk full");
      return renameSync(oldPath, newPath);
    });

    const ctx = makeContext("book:b-retry-ambiguous:retry");
    await handleBookCallback(ctx);

    expect(runReservedBookFlow).not.toHaveBeenCalled();
    expect(runBookFlow).not.toHaveBeenCalled();
    expect(getBook("b-retry-ambiguous")?.finalAlbumPhase).toBe("album_group_rejected");
    expect(getBook("b-retry-ambiguous")?.finalAlbumSentGroups).toEqual([0]);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    vi.restoreAllMocks();
  });

  it("logs the start and accepted outcome of a final album retry", async () => {
    const statePath = `${scratchDir()}/book-retry-log-state-${process.pid}.json`;
    initBookProgressState(statePath);
    saveBook({
      id: "b-retry-log", chatId: 100, threadId: 200, userId: 42,
      title: "My Book", format: "txt", sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 30, status: "done" }],
      nextChapterIndex: 1, awaitingContinue: true, status: "paused", autoContinue: false,
      finalAlbumPhase: "album_group_rejected", finalAlbumSentGroups: [0], finalAlbumRejectedGroup: 1, updatedAt: Date.now(),
    });
    flushBookProgressState(true);
    const info = vi.spyOn(logger, "info").mockImplementation(() => {});

    await handleBookCallback(makeContext("book:b-retry-log:retry"));

    expect(info).toHaveBeenCalledWith(expect.stringContaining("action=retry start bookId=b-retry-log threadId=200 finalAlbumPhase=album_group_rejected"));
    expect(info).toHaveBeenCalledWith(expect.stringContaining("action=retry outcome=accepted bookId=b-retry-log"));
    info.mockRestore();
  });

  it("logs the refusal reason when auto is pressed on an ambiguous final album", async () => {
    const statePath = `${scratchDir()}/book-auto-log-state-${process.pid}.json`;
    initBookProgressState(statePath);
    saveBook({
      id: "b-auto-log", chatId: 100, threadId: 200, userId: 42,
      title: "My Book", format: "txt", sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 30, status: "done" }],
      nextChapterIndex: 1, awaitingContinue: true, status: "paused", autoContinue: false,
      finalAlbumPhase: "album_needs_operator_check", finalAlbumSentGroups: [0], finalAlbumUnknownGroup: 1, updatedAt: Date.now(),
    });
    flushBookProgressState(true);
    const info = vi.spyOn(logger, "info").mockImplementation(() => {});

    await handleBookCallback(makeContext("book:b-auto-log:auto"));

    expect(info).toHaveBeenCalledWith(expect.stringContaining("action=auto start bookId=b-auto-log threadId=200 finalAlbumPhase=album_needs_operator_check"));
    expect(info).toHaveBeenCalledWith(expect.stringContaining("action=auto outcome=refused reason=album_needs_operator_check bookId=b-auto-log"));
    info.mockRestore();
  });

  it("asks for confirmation before retrying an ambiguous chapter group", async () => {
    const book = {
      id: "merge-recovery", chatId: 100, threadId: 200, userId: 42,
      title: "My Book", format: "txt" as const, sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 30, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done" as const,
      finalAlbumPhase: "completed" as const, telegramChapterAudioAmbiguousGroups: [0],
      updatedAt: Date.now(),
    };
    book.telegramChapterAudioAmbiguousGroups = [0];
    saveBook(book);
    const ctx = makeContext("book:merge-recovery:merge");
    Object.assign(ctx.callbackQuery, { message: { message_id: 10, chat: { id: 100 }, message_thread_id: 200 } });
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 30 });
    Object.assign(ctx.api, { sendMessage });

    await handleBookCallback(ctx);

    expect(sendMessage).toHaveBeenCalledWith(book.chatId, expect.any(String), expect.objectContaining({
      message_thread_id: book.threadId,
      reply_markup: expect.anything(),
    }));
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it("offers explicit confirmation for an in-flight-only checkpoint after state reload", async () => {
    const statePath = `${scratchDir()}/book-merge-recovered-${process.pid}.json`;
    initBookProgressState(statePath);
    const book = {
      id: "merge-reloaded", chatId: 100, threadId: 200, userId: 42,
      title: "My Book", format: "txt", sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 30, status: "done" }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done",
      finalAlbumPhase: "completed", telegramChapterAudioInFlightGroup: 0,
      telegramChapterAudio: [{ chapterIndex: 0, messageId: 15, fileId: "audio-file" }],
      updatedAt: Date.now(),
    };
    saveBook(book);
    flushBookProgressState(true);
    await expect(mergeDeliveredBookAudio({} as never, book)).rejects.toMatchObject({ kind: "ambiguous" });
    expect(book.telegramChapterAudioInFlightGroup).toBe(0);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    const canonical = JSON.parse(fsSync.readFileSync(statePath, "utf8")) as { books: Record<string, typeof book> };
    expect(canonical.books[book.id]?.telegramChapterAudioInFlightGroup).toBe(0);
    expect(canonical.books[book.id]?.telegramChapterAudioAmbiguousGroups).toEqual([0]);

    resetBookProgressState();
    initBookProgressState(statePath);
    const recoveredBook = getBook("merge-reloaded");
    expect(recoveredBook?.telegramChapterAudioInFlightGroup).toBe(0);
    expect(recoveredBook?.telegramChapterAudioAmbiguousGroups).toEqual([0]);

    const ctx = makeContext("book:merge-reloaded:merge");
    Object.assign(ctx.callbackQuery, { message: { message_id: 10, chat: { id: 100 }, message_thread_id: 200 } });
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 30 });
    const sendAudio = vi.fn();
    Object.assign(ctx.api, { sendMessage, sendAudio });

    await handleBookCallback(ctx);

    expect(sendMessage).toHaveBeenCalledWith(100, expect.any(String), expect.objectContaining({
      message_thread_id: 200,
      reply_markup: expect.anything(),
    }));
    expect(sendMessage.mock.calls[0]?.[2]).toEqual(expect.objectContaining({
      reply_markup: expect.objectContaining({
        inline_keyboard: expect.arrayContaining([
          expect.arrayContaining([expect.objectContaining({ callback_data: "book:merge-reloaded:merge_confirm:all_ambiguous" })]),
        ]),
      }),
    }));
    expect(sendAudio).not.toHaveBeenCalled();
    expect(runReservedBookFlow).not.toHaveBeenCalled();
  });

  it("rejects chapter merge callbacks when the Telegram message has no thread id", async () => {
    saveBook({
      id: "merge-wrong-thread", chatId: 100, threadId: 200, userId: 42,
      title: "My Book", format: "txt", sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 30, status: "done" }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done",
      finalAlbumPhase: "completed", telegramChapterAudioAmbiguousGroups: [0], updatedAt: Date.now(),
    });
    const ctx = makeContext("book:merge-wrong-thread:merge");
    Object.assign(ctx.callbackQuery, { message: { message_id: 10, chat: { id: 100 } } });
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 30 });
    Object.assign(ctx.api, { sendMessage });

    await handleBookCallback(ctx);

    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("does not report a successful chapter merge as failed when its status message fails", async () => {
    const statePath = `${scratchDir()}/book-merge-status-${process.pid}.json`;
    initBookProgressState(statePath);
    const book = {
      id: "merge-status-failure", chatId: 100, threadId: 200, userId: 42,
      title: "My Book", format: "txt" as const, sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 30, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done" as const,
      finalAlbumPhase: "completed" as const,
      telegramChapterAudio: [{ chapterIndex: 0, messageId: 15, fileId: "audio-file" }],
      updatedAt: Date.now(),
    };
    saveBook(book);
    const ctx = makeContext("book:merge-status-failure:merge");
    Object.assign(ctx.callbackQuery, { message: { message_id: 10, chat: { id: 100 }, message_thread_id: 200 } });
    const sendAudio = vi.fn().mockResolvedValue({ message_id: 20 });
    const sendMessage = vi.fn().mockRejectedValue(new Error("Telegram unavailable"));
    Object.assign(ctx.api, { sendAudio, sendMessage });

    await handleBookCallback(ctx);

    expect(sendAudio).toHaveBeenCalledTimes(1);
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith();
  });

  it("does not report success when the chapter merge rejects with undefined", async () => {
    const book = {
      id: "merge-undefined-error", chatId: 100, threadId: 200, userId: 42,
      title: "My Book", format: "txt" as const, sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 30, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done" as const,
      finalAlbumPhase: "completed" as const,
      telegramChapterAudio: [{ chapterIndex: 0, messageId: 15, fileId: "audio-file" }],
      updatedAt: Date.now(),
    };
    saveBook(book);
    vi.spyOn(telegramAudioMerge, "mergeDeliveredBookAudio").mockRejectedValueOnce(undefined);
    const ctx = makeContext("book:merge-undefined-error:merge");
    Object.assign(ctx.callbackQuery, { message: { message_id: 10, chat: { id: 100 }, message_thread_id: 200 } });
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 30 });
    Object.assign(ctx.api, { sendMessage });

    await handleBookCallback(ctx);

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).not.toHaveBeenCalledWith(book.chatId, t("book.merge.sent"), expect.anything());
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith();
  });

  it("answers the callback with an alert when the chapter recovery warning cannot be sent", async () => {
    const book = {
      id: "merge-warning-failure", chatId: 100, threadId: 200, userId: 42,
      title: "My Book", format: "txt" as const, sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 30, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done" as const,
      finalAlbumPhase: "completed" as const, telegramChapterAudioAmbiguousGroups: [0], updatedAt: Date.now(),
    };
    saveBook(book);
    const ctx = makeContext("book:merge-warning-failure:merge");
    Object.assign(ctx.callbackQuery, { message: { message_id: 10, chat: { id: 100 }, message_thread_id: 200 } });
    Object.assign(ctx.api, { sendMessage: vi.fn().mockRejectedValue(new Error("Telegram unavailable")) });

    await handleBookCallback(ctx);

    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
  });

  it("samples button sends only missing voices and does not force resend", async () => {
    vi.mocked(getSamplesStatus).mockResolvedValue({
      userId: 42,
      sentVoices: ["Kore"],
      missingVoices: ["Puck"],
    });
    saveBook({
      id: "b2",
      chatId: 100,
      threadId: 200,
      userId: 42,
      title: "My Book",
      format: "txt",
      sourcePath: "",
      voice: { provider: "gemini", model: GEMINI_TTS_MODELS[0], voice: "Kore" },
      menuMessageId: 10,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    await handleBookCallback(makeContext("book:b2:s", 42));

    // Exactly three arguments: no `force` option, so delivered voices are never resent.
    expect(ensureVoiceSamplesSent).toHaveBeenCalledWith(expect.anything(), 42, GEMINI_TTS_MODELS[0]);
  });

  it("updates model when m:<idx> is pressed", async () => {
    saveBook({
      id: "b1",
      chatId: 100,
      threadId: 200,
      userId: 42,
      title: "My Book",
      format: "txt",
      sourcePath: "",
      voice: null,
      menuMessageId: 10,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    const ctx = makeContext("book:b1:m:1", 42);
    const handled = await handleBookCallback(ctx);
    expect(handled).toBe(true);

    const updated = getBook("b1");
    expect(updated?.voice?.model).toBe(GEMINI_TTS_MODELS[1]);
  });

  it("updates voice when v:<idx> is pressed", async () => {
    saveBook({
      id: "b1",
      chatId: 100,
      threadId: 200,
      userId: 42,
      title: "My Book",
      format: "txt",
      sourcePath: "",
      voice: null,
      menuMessageId: 10,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    const ctx = makeContext("book:b1:v:2", 42);
    const handled = await handleBookCallback(ctx);
    expect(handled).toBe(true);

    const updated = getBook("b1");
    expect(updated?.voice?.voice).toBe(GEMINI_TTS_VOICES[2]);
  });

  it("toggles intermediate-part sending and persists it", async () => {
    saveBook({
      id: "b1",
      chatId: 100,
      threadId: 200,
      userId: 42,
      title: "My Book",
      format: "txt",
      sourcePath: "",
      voice: null,
      menuMessageId: 10,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    await handleBookCallback(makeContext("book:b1:p", 42));
    expect(getBook("b1")?.sendIntermediateParts).toBe(true);

    await handleBookCallback(makeContext("book:b1:p", 42));
    expect(getBook("b1")?.sendIntermediateParts).toBe(false);
  });

  it("handles start, next, stop, auto, skip actions", async () => {
    saveBook({
      id: "b1",
      chatId: 100,
      threadId: 200,
      userId: 42,
      title: "My Book",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [
        { index: 0, title: "Ch 1", charCount: 100, status: "pending" },
        { index: 1, title: "Ch 2", charCount: 100, status: "pending" },
      ],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    // Start
    await handleBookCallback(makeContext("book:b1:start", 42));
    expect(runBookFlow).toHaveBeenCalledWith(expect.anything(), "b1");

    // Stop
    await handleBookCallback(makeContext("book:b1:stop", 42));
    expect(abortBookFlow).toHaveBeenCalledWith("b1");

    // Next
    await handleBookCallback(makeContext("book:b1:next", 42));
    expect(runBookFlow).toHaveBeenCalledTimes(2);

    // Auto
    await handleBookCallback(makeContext("book:b1:auto", 42));
    expect(getBook("b1")?.autoContinue).toBe(true);

    // Skip
    await handleBookCallback(makeContext("book:b1:skip", 42));
    expect(getBook("b1")?.nextChapterIndex).toBe(1);
  });

  it("persists translated chapter retry prompt message_id across store reload, accepts exact prompt id, and rejects wrong id/thread/user", async () => {
    const statePath = `${scratchDir()}/book-tr-retry-${process.pid}.json`;
    initBookProgressState(statePath);
    const book = {
      id: "b-tr-retry", chatId: 100, threadId: 200, userId: 42,
      title: "My Book", format: "txt" as const, sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 30, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done" as const,
      postVoicingTranslationEnabled: true,
      menuMessageId: 10,
      translatedChapters: {
        0: {
          language: "ru",
          model: { providerID: "p", modelID: "m" },
          sourceHash: "hash",
          state: "delivery_ambiguous" as const,
          retryConfirmationRequired: true,
          inFlightGroup: 0,
          ambiguousGroups: [0],
        },
      },
      updatedAt: Date.now(),
    };
    saveBook(book);
    flushBookProgressState(true);

    const dir = getBookDataDir(book.id);
    fsSync.mkdirSync(path.join(dir, "chapters"), { recursive: true });
    fsSync.writeFileSync(path.join(dir, "chapters", "chapter-0.txt"), "Chapter 1 text content", "utf8");

    try {
      // 1. Trigger retry prompt via translate_chapter:0
      const promptCtx = makeContext("book:b-tr-retry:translate_chapter:0");
      Object.assign(promptCtx.callbackQuery, { message: { message_id: 10, chat: { id: 100 }, message_thread_id: 200 } });
      const sendMessage = vi.fn().mockResolvedValue({ message_id: 8881 });
      Object.assign(promptCtx.api, { sendMessage });

      await handleBookCallback(promptCtx);

      expect(sendMessage).toHaveBeenCalledWith(100, expect.stringContaining("Chapter 1"), expect.objectContaining({
        message_thread_id: 200,
        reply_markup: expect.anything(),
      }));

      // Reload store from disk to verify prompt message_id was durably written together with ambiguous sentinel
      resetBookProgressState();
      initBookProgressState(statePath);
      const reloaded = getBook("b-tr-retry");
      expect(reloaded?.translationRetryPromptMessageIds?.[0]).toBe(8881);
      expect(reloaded?.translatedChapters?.[0]?.retryConfirmationRequired).toBe(true);

      // 2. Reject wrong user (999)
      const wrongUserCtx = makeContext("book:b-tr-retry:translated_retry_confirm:0", 999, 200, 8881, 100);
      await handleBookCallback(wrongUserCtx);
      expect(wrongUserCtx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ text: t("book.not_your_book"), show_alert: true }));

      // 3. Reject wrong thread (999)
      const wrongThreadCtx = makeContext("book:b-tr-retry:translated_retry_confirm:0", 42, 999, 8881, 100);
      await handleBookCallback(wrongThreadCtx);
      expect(wrongThreadCtx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ text: t("book.translation.action_unavailable"), show_alert: true }));

      // 4. Reject wrong message id (9999)
      const wrongMsgCtx = makeContext("book:b-tr-retry:translated_retry_confirm:0", 42, 200, 9999, 100);
      await handleBookCallback(wrongMsgCtx);
      expect(wrongMsgCtx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ text: t("book.translation.action_unavailable"), show_alert: true }));

      // 5. Accept exact prompt id (8881)
      const deliverSpy = vi.spyOn(chapterDelivery, "deliverTranslatedChapterAudio").mockResolvedValueOnce(undefined);
      const exactCtx = makeContext("book:b-tr-retry:translated_retry_confirm:0", 42, 200, 8881, 100);
      const exactSend = vi.fn().mockResolvedValue({ message_id: 9001 });
      Object.assign(exactCtx.api, { sendMessage: exactSend });

      await handleBookCallback(exactCtx);

      expect(exactCtx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ text: t("book.translation.retry_confirmed") }));
      expect(deliverSpy).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ chapterIndex: 0, confirmedRetry: true }));
      deliverSpy.mockRestore();
    } finally {
      fsSync.rmSync(dir, { recursive: true, force: true });
      try { fsSync.unlinkSync(statePath); } catch {}
    }
  });

  it("stores prompt message_id in catch path when translation action encounters ambiguous send failure", async () => {
    const statePath = `${scratchDir()}/book-catch-retry-${process.pid}.json`;
    initBookProgressState(statePath);
    const book = {
      id: "b-catch-retry", chatId: 100, threadId: 200, userId: 42,
      title: "My Book", format: "txt" as const, sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 30, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done" as const,
      postVoicingTranslationEnabled: true,
      menuMessageId: 10,
      translatedChapters: {
        0: {
          language: "ru",
          model: { providerID: "p", modelID: "m" },
          sourceHash: "hash",
          state: "complete" as const,
          retryConfirmationRequired: false,
        },
      },
      updatedAt: Date.now(),
    };
    saveBook(book);
    flushBookProgressState(true);

    const dir = getBookDataDir(book.id);
    fsSync.mkdirSync(path.join(dir, "chapters"), { recursive: true });
    fsSync.writeFileSync(path.join(dir, "chapters", "chapter-0.txt"), "Chapter text content", "utf8");

    try {
      // deliverTranslatedChapterAudio fails and sets retryConfirmationRequired: true in book state
      const deliverSpy = vi.spyOn(chapterDelivery, "deliverTranslatedChapterAudio").mockImplementation(async (_api, b) => {
        b.translatedChapters = {
          ...(b.translatedChapters ?? {}),
          0: {
            language: "ru",
            model: { providerID: "p", modelID: "m" },
            sourceHash: "hash",
            state: "delivery_ambiguous" as const,
            retryConfirmationRequired: true,
            inFlightGroup: 0,
            ambiguousGroups: [0],
          },
        };
        saveBook(b);
        throw new Error("Telegram timeout");
      });

      const ctx = makeContext("book:b-catch-retry:translate_chapter:0");
      Object.assign(ctx.callbackQuery, { message: { message_id: 10, chat: { id: 100 }, message_thread_id: 200 } });
      const sendMessage = vi.fn().mockResolvedValue({ message_id: 8882 });
      Object.assign(ctx.api, { sendMessage });

      await handleBookCallback(ctx);

      expect(sendMessage).toHaveBeenCalledWith(100, expect.stringContaining("Chapter 1"), expect.objectContaining({
        message_thread_id: 200,
        reply_markup: expect.anything(),
      }));

      // Reload store from disk
      resetBookProgressState();
      initBookProgressState(statePath);
      const reloaded = getBook("b-catch-retry");
      expect(reloaded?.translationRetryPromptMessageIds?.[0]).toBe(8882);
      expect(reloaded?.translatedChapters?.[0]?.retryConfirmationRequired).toBe(true);
      deliverSpy.mockRestore();
    } finally {
      fsSync.rmSync(dir, { recursive: true, force: true });
      try { fsSync.unlinkSync(statePath); } catch {}
    }
  });

  it("preserves in-memory prompt message_id and ambiguous markers if persistence flush fails", async () => {
    const statePath = `${scratchDir()}/book-flush-fail-${process.pid}.json`;
    initBookProgressState(statePath);
    const book = {
      id: "b-flush-fail", chatId: 100, threadId: 200, userId: 42,
      title: "My Book", format: "txt" as const, sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 30, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done" as const,
      postVoicingTranslationEnabled: true,
      menuMessageId: 10,
      translatedChapters: {
        0: {
          language: "ru",
          model: { providerID: "p", modelID: "m" },
          sourceHash: "hash",
          state: "delivery_ambiguous" as const,
          retryConfirmationRequired: true,
          inFlightGroup: 0,
          ambiguousGroups: [0],
        },
      },
      updatedAt: Date.now(),
    };
    saveBook(book);
    flushBookProgressState(true);

    const renameSync = fsSync.renameSync;
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (String(oldPath).endsWith(".tmp") && String(newPath) === statePath) throw new Error("disk full");
      return renameSync(oldPath, newPath);
    });

    const ctx = makeContext("book:b-flush-fail:translate_chapter:0");
    Object.assign(ctx.callbackQuery, { message: { message_id: 10, chat: { id: 100 }, message_thread_id: 200 } });
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 8883 });
    Object.assign(ctx.api, { sendMessage });

    await handleBookCallback(ctx);

    const inMemoryBook = getBook("b-flush-fail");
    // Prompt message ID should still be stored in memory
    expect(inMemoryBook?.translationRetryPromptMessageIds?.[0]).toBe(8883);
    // Ambiguous markers must NOT be cleared
    expect(inMemoryBook?.translatedChapters?.[0]?.retryConfirmationRequired).toBe(true);
    expect(inMemoryBook?.translatedChapters?.[0]?.state).toBe("delivery_ambiguous");
    expect(inMemoryBook?.translatedChapters?.[0]?.inFlightGroup).toBe(0);
    expect(inMemoryBook?.translatedChapters?.[0]?.ambiguousGroups).toEqual([0]);

    vi.restoreAllMocks();
    try { fsSync.unlinkSync(statePath); } catch {}
  });

  it("allows full-book translationEnabled=true to confirm retry for failed/paused chapter without rejecting due to postVoicingTranslationEnabled", async () => {
    const statePath = `${scratchDir()}/book-full-retry-${process.pid}.json`;
    initBookProgressState(statePath);
    const book = {
      id: "b-full-retry", chatId: 100, threadId: 200, userId: 42,
      title: "Full Translation Book", format: "txt" as const, sourcePath: "", voice: null,
      chapters: [
        { index: 0, title: "Chapter 1", charCount: 30, status: "failed" as const },
        { index: 1, title: "Chapter 2", charCount: 30, status: "pending" as const },
      ],
      nextChapterIndex: 0, awaitingContinue: true, status: "paused" as const,
      translationEnabled: true,
      postVoicingTranslationEnabled: false,
      translationRetryPromptMessageIds: { 0: 7771 },
      translatedChapters: {
        0: {
          language: "ru",
          model: { providerID: "p", modelID: "m" },
          sourceHash: "hash",
          state: "delivery_ambiguous" as const,
          retryConfirmationRequired: true,
          inFlightGroup: 0,
          ambiguousGroups: [0],
        },
      },
      updatedAt: Date.now(),
    };
    saveBook(book);
    flushBookProgressState(true);

    const dir = getBookDataDir(book.id);
    fsSync.mkdirSync(path.join(dir, "chapters"), { recursive: true });
    fsSync.writeFileSync(path.join(dir, "chapters", "chapter-0.txt"), "Full translation chapter 1", "utf8");

    try {
      const deliverSpy = vi.spyOn(chapterDelivery, "deliverTranslatedChapterAudio").mockResolvedValueOnce(undefined);
      const exactCtx = makeContext("book:b-full-retry:translated_retry_confirm:0", 42, 200, 7771, 100);
      const exactSend = vi.fn().mockResolvedValue({ message_id: 9002 });
      Object.assign(exactCtx.api, { sendMessage: exactSend });

      await handleBookCallback(exactCtx);

      expect(exactCtx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ text: t("book.translation.retry_confirmed") }));
      expect(deliverSpy).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ chapterIndex: 0, confirmedRetry: true }));

      const updated = getBook("b-full-retry");
      expect(updated?.chapters[0]?.status).toBe("done");
      expect(updated?.nextChapterIndex).toBe(1);
      deliverSpy.mockRestore();
    } finally {
      fsSync.rmSync(dir, { recursive: true, force: true });
      try { fsSync.unlinkSync(statePath); } catch {}
    }
  });

  it("persists translated album retry prompt message_id across reload and preserves ambiguity fields", async () => {
    const statePath = `${scratchDir()}/book-album-retry-${process.pid}.json`;
    initBookProgressState(statePath);
    const book = {
      id: "b-album-retry", chatId: 100, threadId: 200, userId: 42,
      title: "My Album Book", format: "txt" as const, sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 30, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done" as const,
      postVoicingTranslationEnabled: true,
      translationEnabled: false,
      menuMessageId: 10,
      translatedAlbumPhase: "translated_album_delivery_ambiguous" as const,
      translatedAudioRetryConfirmationRequired: true,
      translatedAudioInFlightGroup: 0,
      translatedAudioAmbiguousGroups: [0],
      translatedChapters: {
        0: {
          language: "ru",
          model: { providerID: "p", modelID: "m" },
          sourceHash: "hash",
          state: "complete" as const,
          audioPath: "/fake/path.ogg",
        },
      },
      updatedAt: Date.now(),
    };
    saveBook(book);
    flushBookProgressState(true);

    const ctx = makeContext("book:b-album-retry:translate_remaining");
    Object.assign(ctx.callbackQuery, { message: { message_id: 10, chat: { id: 100 }, message_thread_id: 200 } });
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 8884 });
    Object.assign(ctx.api, { sendMessage });

    await handleBookCallback(ctx);

    expect(sendMessage).toHaveBeenCalledWith(100, t("book.translation.album_retry_prompt"), expect.objectContaining({
      message_thread_id: 200,
      reply_markup: expect.anything(),
    }));

    // Reload store from disk
    resetBookProgressState();
    initBookProgressState(statePath);
    const reloaded = getBook("b-album-retry");
    expect(reloaded?.translationAlbumRetryPromptMessageId).toBe(8884);
    expect(reloaded?.translatedAudioInFlightGroup).toBe(0);
    expect(reloaded?.translatedAudioAmbiguousGroups).toEqual([0]);

    // Confirm album retry from exact message_id 8884
    const confirmCtx = makeContext("book:b-album-retry:translated_album_retry_confirm", 42, 200, 8884, 100);
    await handleBookCallback(confirmCtx);
    expect(confirmCtx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ text: t("book.translation.retry_confirmed") }));

    try { fsSync.unlinkSync(statePath); } catch {}
  });

  it("finalizes the translated album when the post-delivery notification fails", async () => {
    const book = {
      id: "b-notification-failure", chatId: 100, threadId: 200, userId: 42,
      title: "Notification Book", format: "txt" as const, sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 30, status: "done" as const }],
      nextChapterIndex: 0, awaitingContinue: false, status: "done" as const,
      translationEnabled: true, menuMessageId: 10, translationRetryPromptMessageIds: { 0: 999 },
      translatedChapters: { 0: { language: "ru", model: { providerID: "p", modelID: "m" }, sourceHash: "hash", state: "delivery_ambiguous", retryConfirmationRequired: true } },
      updatedAt: Date.now(),
    };
    saveBook(book);
    const dir = getBookDataDir(book.id);
    fsSync.mkdirSync(path.join(dir, "chapters"), { recursive: true });
    fsSync.writeFileSync(path.join(dir, "chapters", "chapter-0.txt"), "Chapter text", "utf8");
    const delivered = vi.spyOn(chapterDelivery, "deliverTranslatedChapterAudio").mockImplementation(async (_api, currentBook) => {
      currentBook.translatedChapters = { 0: { language: "ru", model: { providerID: "p", modelID: "m" }, sourceHash: "hash", state: "complete", audioPath: "/audio.ogg" } };
    });
    const ctx = makeContext(`book:${book.id}:translated_retry_confirm:0`, 42, 200, 999, 100);
    const sendMessage = vi.fn().mockRejectedValue(new Error("Telegram notification failed"));
    Object.assign(ctx.api, { sendMessage });

    try {
      await handleBookCallback(ctx);
      expect(delivered).toHaveBeenCalledOnce();
      expect(publishBookAlbums).toHaveBeenCalledOnce();
      expect(getBook(book.id)?.translatedChapters?.[0]?.state).toBe("complete");
    } finally {
      delivered.mockRestore();
      fsSync.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("restores a stable book status after a confirmed translated retry fails", async () => {
    const book = {
      id: "b-retry-failure", chatId: 100, threadId: 200, userId: 42,
      title: "Retry Book", format: "txt" as const, sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 20, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done" as const,
      postVoicingTranslationEnabled: true,
      menuMessageId: 10,
      translationRetryPromptMessageIds: { 0: 777 },
      translatedChapters: { 0: { language: "ru" as const, model: { providerID: "p", modelID: "m" }, sourceHash: "hash", state: "delivery_ambiguous" as const, retryConfirmationRequired: true, inFlightGroup: 0, ambiguousGroups: [0] } },
      updatedAt: Date.now(),
    };
    saveBook(book);
    const dir = getBookDataDir(book.id);
    fsSync.mkdirSync(path.join(dir, "chapters"), { recursive: true });
    fsSync.writeFileSync(path.join(dir, "chapters", "chapter-0.txt"), "Chapter 1 text", "utf8");
    vi.spyOn(chapterDelivery, "deliverTranslatedChapterAudio").mockRejectedValueOnce(new Error("Telegram rejected"));
    const confirm = makeContext(`book:${book.id}:translated_retry_confirm:0`, 42, 200, 777, 100);
    const retryPromptSend = vi.fn().mockResolvedValue({ message_id: 778 });
    Object.assign(confirm.api, { sendMessage: retryPromptSend });

    await handleBookCallback(confirm);

    expect(getBook(book.id)?.status).toBe("done");
    expect(getBook(book.id)?.translatedChapters?.[0]?.retryConfirmationRequired).toBe(true);
    expect(getBook(book.id)?.translationRetryPromptMessageIds?.[0]).toBe(778);

    const next = makeContext(`book:${book.id}:translated_retry_confirm:0`, 42, 200, 778, 100);
    Object.assign(next.api, { sendMessage: vi.fn().mockResolvedValue({ message_id: 779 }) });
    await handleBookCallback(next);
    expect(chapterDelivery.deliverTranslatedChapterAudio).toHaveBeenCalledTimes(2);
    expect(next.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ text: t("book.translation.retry_confirmed") }));
  });

  it("restores stable status when a confirmed translated album retry fails", async () => {
    const book = {
      id: "b-album-retry-failure", chatId: 100, threadId: 200, userId: 42,
      title: "Album Retry", format: "txt" as const, sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 20, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done" as const,
      menuMessageId: 10, translationAlbumRetryPromptMessageId: 777,
      translatedAlbumPhase: "translated_album_delivery_ambiguous" as const,
      translatedAudioRetryConfirmationRequired: true,
      translatedAudioInFlightGroup: 0,
      translatedAudioAmbiguousGroups: [0],
      translatedChapters: { 0: { language: "ru" as const, model: { providerID: "p", modelID: "m" }, sourceHash: "hash", state: "complete" as const, audioPath: "/fake.ogg" } },
      updatedAt: Date.now(),
    };
    saveBook(book);
    vi.mocked(publishBookAlbums).mockRejectedValueOnce(new Error("album rejection"));
    const ctx = makeContext(`book:${book.id}:translated_album_retry_confirm`, 42, 200, 777, 100);

    await handleBookCallback(ctx);
    await new Promise((resolve) => setImmediate(resolve));

    expect(getBook(book.id)?.translatedAudioRetryConfirmationRequired).toBe(true);
    expect(getBook(book.id)?.translatedAudioInFlightGroup).toBe(0);
    expect(getBook(book.id)?.translatedAudioAmbiguousGroups).toEqual([0]);
  });

  it("does not dispatch a confirmed translated album retry when confirmation persistence fails", async () => {
    const book = {
      id: "b-album-confirm-flush-failure", chatId: 100, threadId: 200, userId: 42,
      title: "Album Retry", format: "txt" as const, sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 20, status: "done" as const }],
      nextChapterIndex: 1, awaitingContinue: false, status: "done" as const,
      menuMessageId: 10, translationAlbumRetryPromptMessageId: 777,
      translatedAlbumPhase: "translated_album_delivery_ambiguous" as const,
      translatedAudioRetryConfirmationRequired: true,
      translatedAudioInFlightGroup: 0,
      translatedAudioAmbiguousGroups: [0],
      translatedAudioSafetyGroups: [0],
      updatedAt: Date.now(),
    };
    saveBook(book);
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation(() => {
      throw new Error("disk full");
    });
    const ctx = makeContext(`book:${book.id}:translated_album_retry_confirm`, 42, 200, 777, 100);

    try {
      await handleBookCallback(ctx);

      expect(publishBookAlbums).not.toHaveBeenCalled();
      expect(getBook(book.id)).toMatchObject({
        translatedAudioRetryConfirmationRequired: true,
        translatedAudioSafetyGroups: [0],
        status: "done",
      });
    } finally {
      rename.mockRestore();
    }
  });

  it("does not resend a chapter after delivery metadata persistence fails", async () => {
    const book = {
      id: "b-metadata-persistence", chatId: 100, threadId: 200, userId: 42,
      title: "Metadata Book", format: "txt" as const, sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 30, status: "done" as const }],
      nextChapterIndex: 0, awaitingContinue: false, status: "done" as const,
      postVoicingTranslationEnabled: true, chapterAudioMessageIds: { 0: 1001 }, menuMessageId: 10, updatedAt: Date.now(),
    };
    saveBook(book);
    const dir = getBookDataDir(book.id);
    fsSync.mkdirSync(path.join(dir, "chapters"), { recursive: true });
    fsSync.writeFileSync(path.join(dir, "chapters", "chapter-0.txt"), "Chapter text", "utf8");
    const delivered = vi.spyOn(chapterDelivery, "deliverTranslatedChapterAudio").mockImplementation(async (_api, currentBook) => {
      currentBook.translatedChapters = { 0: { language: "ru", model: { providerID: "p", modelID: "m" }, sourceHash: "hash", state: "complete", audioPath: "/audio.ogg" } };
    });
    const ctx = makeContext(`book:${book.id}:translate_chapter:0`, 42, 200, 1001, 100);
    const renameSync = fsSync.renameSync;
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (String(oldPath).endsWith(".tmp")) throw new Error("disk full");
      return renameSync(oldPath, newPath);
    });
    const sendMessage = vi.fn().mockRejectedValue(new Error("Telegram notification failed"));
    Object.assign(ctx.api, { sendMessage });

    try {
      await handleBookCallback(ctx);
      expect(delivered).toHaveBeenCalledOnce();
      expect(publishBookAlbums).not.toHaveBeenCalled();
      expect(getBook(book.id)?.chapters[0]?.status).toBe("done");
    } finally {
      delivered.mockRestore();
      vi.restoreAllMocks();
      fsSync.rmSync(dir, { recursive: true, force: true });
    }
  });
});
