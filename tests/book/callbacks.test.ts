import type { Context } from "grammy";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { handleBookCallback } from "../../src/book/callbacks.js";
import { saveBook, resetBookProgressState, getBook, initBookProgressState, flushBookProgressState } from "../../src/book/progress.js";
import { mergeDeliveredBookAudio } from "../../src/book/telegram-audio-merge.js";
import * as telegramAudioMerge from "../../src/book/telegram-audio-merge.js";
import { t } from "../../src/i18n/index.js";
import fsSync from "node:fs";
import { GEMINI_TTS_MODELS, GEMINI_TTS_VOICES } from "../../src/tts/selection.js";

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
}));

import { runBookFlow, abortBookFlow, reserveBookFlow, releaseBookFlowReservation, runReservedBookFlow } from "../../src/book/flow.js";

describe("book callbacks", () => {
  beforeEach(() => {
    resetBookProgressState();
    vi.mocked(reserveBookFlow).mockReturnValue(new AbortController());
    vi.mocked(runReservedBookFlow).mockResolvedValue(undefined);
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
    const statePath = `${process.env.OPENCODE_SCRATCH_DIR ?? "/var/opt/opencode-scratch"}/book-retry-callback-state-${process.pid}.json`;
    initBookProgressState(statePath);
    saveBook({
      id: "b-retry-ambiguous", chatId: 100, threadId: 200, userId: 42,
      title: "My Book", format: "txt", sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 30, status: "done" }],
      nextChapterIndex: 1, awaitingContinue: true, status: "paused", autoContinue: false,
      finalAlbumPhase: "album_delivery_ambiguous", finalAlbumSentGroups: [0], updatedAt: Date.now(),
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
    expect(getBook("b-retry-ambiguous")?.finalAlbumPhase).toBe("album_delivery_ambiguous");
    expect(getBook("b-retry-ambiguous")?.finalAlbumSentGroups).toEqual([0]);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    vi.restoreAllMocks();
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
    const statePath = `${process.env.OPENCODE_SCRATCH_DIR ?? "/var/opt/opencode-scratch"}/book-merge-recovered-${process.pid}.json`;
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
    const statePath = `${process.env.OPENCODE_SCRATCH_DIR ?? "/var/opt/opencode-scratch"}/book-merge-status-${process.pid}.json`;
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
});
