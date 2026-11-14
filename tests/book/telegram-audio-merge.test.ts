import { afterEach, describe, expect, it, vi } from "vitest";
import { validateTelegramAudioRecords } from "../../src/book/telegram-audio-records.js";

const mocks = vi.hoisted(() => ({ merge: vi.fn(), loggerError: vi.fn() }));

vi.mock("../../src/book/telegram-audio-merge.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../src/book/telegram-audio-merge.js")>(),
  mergeDeliveredBookAudio: mocks.merge,
}));

import { handleBookCallback } from "../../src/book/callbacks.js";
import { resetBookProgressState, saveBook } from "../../src/book/progress.js";
import { BookMergeError, downloadTelegramAudio } from "../../src/book/telegram-audio-merge.js";

vi.mock("../../src/utils/logger.js", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: mocks.loggerError } }));

describe("one-file audiobook callback", () => {
  afterEach(() => {
    resetBookProgressState();
    vi.clearAllMocks();
  });

  it("does not merge records missing any chapter", () => {
    expect(validateTelegramAudioRecords([{ chapterIndex: 0, messageId: 11, fileId: "file" }], undefined, 2)).toBeNull();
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

  it("does not reject when both merge and localized error notification fail", async () => {
    saveBook({
      id: "book1", chatId: -1001, threadId: 88, userId: 7, title: "Test", format: "txt", sourcePath: "",
      voice: null, chapters: [{ index: 0, title: "One", charCount: 10, status: "done" }], nextChapterIndex: 1,
      awaitingContinue: false, updatedAt: Date.now(), status: "done", finalAlbumPhase: "completed",
      telegramChapterAudio: [{ chapterIndex: 0, messageId: 22, fileId: "audio-id" }],
    });
    mocks.merge.mockRejectedValueOnce(new Error("download failed"));
    const answerCallbackQuery = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      callbackQuery: { data: "book:book1:merge", message: { message_id: 22, chat: { id: -1001 }, message_thread_id: 88 } },
      from: { id: 7 }, api: { answerCallbackQuery, sendMessage: vi.fn().mockRejectedValue(new Error("notification failed")) }, answerCallbackQuery,
    };

    await expect(handleBookCallback(ctx as never)).resolves.toBe(true);
    expect(mocks.loggerError).toHaveBeenCalledWith("[BookCallback] One-file audiobook merge failed", expect.any(Error));
  });

  it("rejects a declared oversized file before reading its body", async () => {
    const body = vi.fn();
    const api = { getFile: vi.fn().mockResolvedValue({ file_path: "audio/file.ogg" }) };
    const response = {
      statusCode: 200,
      headers: { "content-length": "52428801" },
      body: { [Symbol.asyncIterator]: body },
    };

    await expect(downloadTelegramAudio(api as never, "file", async () => response as never)).rejects.toBeInstanceOf(BookMergeError);
    expect(body).not.toHaveBeenCalled();
  });

  it("enforces a streaming byte limit when the response has no content length", async () => {
    const response = {
      statusCode: 200,
      headers: {},
      body: {
        async *[Symbol.asyncIterator]() {
          yield Buffer.alloc(16);
          yield Buffer.alloc(16);
        },
      },
    };

    await expect(downloadTelegramAudio(
      { getFile: vi.fn().mockResolvedValue({ file_path: "audio/file.ogg" }) } as never,
      "file",
      async () => response as never,
      20,
    )).rejects.toBeInstanceOf(BookMergeError);
  });

  it("refuses incomplete durable delivery state even if a stale file ID exists", () => {
    expect(validateTelegramAudioRecords(
      [{ chapterIndex: 0, messageId: 1, fileId: "stale" }],
      { 0: { complete: false } },
      1,
    )).toBeNull();
  });
});
