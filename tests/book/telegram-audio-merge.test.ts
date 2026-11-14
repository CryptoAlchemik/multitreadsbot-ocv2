import { afterEach, describe, expect, it, vi } from "vitest";
import { validateTelegramAudioRecords } from "../../src/book/telegram-audio-records.js";

const mocks = vi.hoisted(() => ({ merge: vi.fn() }));

vi.mock("../../src/book/telegram-audio-merge.js", () => ({
  mergeDeliveredBookAudio: mocks.merge,
}));

import { handleBookCallback } from "../../src/book/callbacks.js";
import { resetBookProgressState, saveBook } from "../../src/book/progress.js";

describe("one-file audiobook callback", () => {
  afterEach(() => {
    resetBookProgressState();
    vi.clearAllMocks();
  });

  it("does not merge records missing any chapter", () => {
    expect(validateTelegramAudioRecords([{ chapterIndex: 0, messageId: 11, fileId: "file" }], 2)).toBeNull();
  });

  it("requires the owner and the exact book topic before merging", async () => {
    saveBook({
      id: "book1", chatId: -1001, threadId: 88, userId: 7, title: "Test", format: "txt", sourcePath: "",
      voice: null, chapters: [{ index: 0, title: "One", charCount: 10, status: "done" }], nextChapterIndex: 1,
      awaitingContinue: false, updatedAt: Date.now(), status: "done", finalAlbumPhase: "completed",
      telegramChapterAudio: [{ chapterIndex: 0, messageId: 22, fileId: "audio-id" }],
    });
    const answerCallbackQuery = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      callbackQuery: { data: "book:book1:merge", message: { message_id: 22, chat: { id: -1001 }, message_thread_id: 88 } },
      from: { id: 9 }, api: { answerCallbackQuery }, answerCallbackQuery,
    };

    await handleBookCallback(ctx as never);

    expect(mocks.merge).not.toHaveBeenCalled();
    expect(answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
  });

  it("merges once in the book thread for the owner", async () => {
    saveBook({
      id: "book1", chatId: -1001, threadId: 88, userId: 7, title: "Test", format: "txt", sourcePath: "",
      voice: null, chapters: [{ index: 0, title: "One", charCount: 10, status: "done" }], nextChapterIndex: 1,
      awaitingContinue: false, updatedAt: Date.now(), status: "done", finalAlbumPhase: "completed",
      telegramChapterAudio: [{ chapterIndex: 0, messageId: 22, fileId: "audio-id" }],
    });
    mocks.merge.mockResolvedValueOnce(undefined);
    const answerCallbackQuery = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      callbackQuery: { data: "book:book1:merge", message: { message_id: 22, chat: { id: -1001 }, message_thread_id: 88 } },
      from: { id: 7 }, api: { answerCallbackQuery }, answerCallbackQuery,
    };

    await handleBookCallback(ctx as never);

    expect(mocks.merge).toHaveBeenCalledTimes(1);
    expect(mocks.merge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: "book1" }));
  });
});
