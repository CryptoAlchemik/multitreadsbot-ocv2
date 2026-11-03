import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import { runBookFlow, abortBookFlow, isBookFlowRunning, formatDuration } from "../../src/book/flow.js";
import { saveBook, resetBookProgressState, getBook, getBookDataDir } from "../../src/book/progress.js";
import { BOOK_CHAPTER_MAX_CHARS } from "../../src/book/types.js";

vi.mock("../../src/book/synthesize.js", () => {
  class BookSynthesisError extends Error {
    constructor(message: string) {
      super(message);
      this.name = "BookSynthesisError";
    }
  }
  return {
    synthesizeChapterAudio: vi.fn(),
    BookSynthesisError,
  };
});

vi.mock("../../src/book/chunk.js", () => ({
  splitIntoLogicalChunks: vi.fn((text: string) => [
    text.slice(0, Math.floor(text.length / 2)),
    text.slice(Math.floor(text.length / 2)),
  ]),
}));

import { synthesizeChapterAudio, BookSynthesisError } from "../../src/book/synthesize.js";
import { splitIntoLogicalChunks } from "../../src/book/chunk.js";

describe("book flow", () => {
  const bookId = "flow_test_book";
  let bookDir: string;

  beforeEach(async () => {
    resetBookProgressState();
    vi.clearAllMocks();

    bookDir = getBookDataDir(bookId);
    await fs.mkdir(path.join(bookDir, "chapters"), { recursive: true });
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-0.txt"), "Short chapter text", "utf8");
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-1.txt"), "Second chapter text", "utf8");

    vi.mocked(synthesizeChapterAudio).mockResolvedValue({
      data: Buffer.from("audio-ogg-content"),
      format: "ogg",
      durationSec: 125,
      subChunks: 1,
      retries: 0,
      fallbackUsed: false,
    });
  });

  afterEach(async () => {
    try {
      await fs.rm(bookDir, { recursive: true, force: true });
    } catch {}
  });

  function makeApi() {
    return {
      sendMessage: vi.fn().mockResolvedValue({ message_id: 100 }),
      sendAudio: vi.fn().mockResolvedValue({ message_id: 200 }),
      editMessageText: vi.fn().mockResolvedValue(true),
      deleteMessage: vi.fn().mockResolvedValue(true),
    } as any;
  }

  it("formats duration correctly", () => {
    expect(formatDuration(45)).toBe("0:45");
    expect(formatDuration(125)).toBe("2:05");
    expect(formatDuration(3665)).toBe("1:01:05");
  });

  it("synthesizes chapter, sends audio and pauses for continue confirmation", async () => {
    saveBook({
      id: bookId,
      chatId: -100,
      threadId: 50,
      userId: 1,
      title: "Flow Book",
      format: "epub",
      sourcePath: "",
      voice: { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" },
      chapters: [
        { index: 0, title: "Chapter 1", charCount: 18, status: "pending" },
        { index: 1, title: "Chapter 2", charCount: 19, status: "pending" },
      ],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(synthesizeChapterAudio).toHaveBeenCalledTimes(1);
    expect(api.sendAudio).toHaveBeenCalledWith(
      -100,
      expect.anything(),
      expect.objectContaining({
        title: "Chapter 1",
        performer: "Flow Book",
        duration: 125,
      }),
    );

    const updated = getBook(bookId);
    expect(updated?.nextChapterIndex).toBe(1);
    expect(updated?.chapters[0].status).toBe("done");
    expect(updated?.awaitingContinue).toBe(true);
    expect(api.sendMessage).toHaveBeenCalledWith(
      -100,
      expect.stringContaining("Chapter 1"),
      expect.objectContaining({
        reply_markup: expect.anything(),
      }),
    );
  });

  it("splits chapter if char count exceeds BOOK_CHAPTER_MAX_CHARS", async () => {
    const longText = "A".repeat(BOOK_CHAPTER_MAX_CHARS + 500);
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-0.txt"), longText, "utf8");

    saveBook({
      id: bookId,
      chatId: -100,
      threadId: 50,
      userId: 1,
      title: "Long Book",
      format: "txt",
      sourcePath: "",
      voice: { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" },
      chapters: [
        { index: 0, title: "Big Chapter", charCount: longText.length, status: "pending" },
      ],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(splitIntoLogicalChunks).toHaveBeenCalledWith(longText);
    expect(synthesizeChapterAudio).toHaveBeenCalledTimes(2);
    expect(api.sendAudio).toHaveBeenCalledTimes(2);
  });

  it("prevents concurrent duplicate runs (idempotent)", async () => {
    saveBook({
      id: bookId,
      chatId: -100,
      threadId: 50,
      userId: 1,
      title: "Idempotent Book",
      format: "txt",
      sourcePath: "",
      voice: { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" },
      chapters: [
        { index: 0, title: "Ch 1", charCount: 10, status: "pending" },
      ],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    const api = makeApi();
    // Simulate long synthesis
    vi.mocked(synthesizeChapterAudio).mockImplementation(async () => {
      expect(isBookFlowRunning(bookId)).toBe(true);
      return {
        data: Buffer.from("audio"),
        format: "ogg",
        durationSec: 10,
        subChunks: 1,
        retries: 0,
        fallbackUsed: false,
      };
    });

    const promise1 = runBookFlow(api, bookId);
    const promise2 = runBookFlow(api, bookId); // Should be ignored
    await Promise.all([promise1, promise2]);

    expect(synthesizeChapterAudio).toHaveBeenCalledTimes(1);
  });

  it("handles BookSynthesisError and prompts retry / skip", async () => {
    saveBook({
      id: bookId,
      chatId: -100,
      threadId: 50,
      userId: 1,
      title: "Failing Book",
      format: "txt",
      sourcePath: "",
      voice: { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" },
      chapters: [
        { index: 0, title: "Failed Chapter", charCount: 10, status: "pending" },
      ],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    vi.mocked(synthesizeChapterAudio).mockRejectedValueOnce(
      new BookSynthesisError("Gemini quota exceeded"),
    );

    const api = makeApi();
    await runBookFlow(api, bookId);

    const updated = getBook(bookId);
    expect(updated?.status).toBe("paused");
    expect(updated?.chapters[0].status).toBe("failed");
    expect(api.sendMessage).toHaveBeenCalledWith(
      -100,
      expect.stringContaining("Gemini quota exceeded"),
      expect.objectContaining({
        reply_markup: expect.anything(),
      }),
    );
  });

  it("handles renumbered/skipped chapter indices correctly", async () => {
    // Non-contiguous chapter index (e.g. 5)
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-5.txt"), "Renumbered text", "utf8");

    saveBook({
      id: bookId,
      chatId: -100,
      threadId: 50,
      userId: 1,
      title: "Renumbered Book",
      format: "epub",
      sourcePath: "",
      voice: { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" },
      chapters: [
        { index: 5, title: "Chapter Five", charCount: 15, status: "pending" },
      ],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    const api = makeApi();
    await runBookFlow(api, bookId);

    const updated = getBook(bookId);
    expect(updated?.nextChapterIndex).toBe(1);
    expect(updated?.chapters[0].status).toBe("done");
    expect(synthesizeChapterAudio).toHaveBeenCalledWith(
      "Renumbered text",
      expect.anything(),
      expect.anything(),
    );
  });

  it("resets running chapter and sets awaitingContinue=true on user Stop", async () => {
    saveBook({
      id: bookId,
      chatId: -100,
      threadId: 50,
      userId: 1,
      title: "Abort Book",
      format: "epub",
      sourcePath: "",
      voice: { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" },
      chapters: [
        { index: 0, title: "Ch 1", charCount: 10, status: "pending" },
      ],
      nextChapterIndex: 0,
      awaitingContinue: false,
      autoContinue: true,
      updatedAt: Date.now(),
    });

    const api = makeApi();
    vi.mocked(synthesizeChapterAudio).mockImplementation(async (_text, opts) => {
      // Trigger abort while running
      abortBookFlow(bookId);
      const err = new Error("AbortError");
      err.name = "AbortError";
      throw err;
    });

    await runBookFlow(api, bookId);

    const updated = getBook(bookId);
    expect(updated?.status).toBe("paused");
    expect(updated?.chapters[0].status).toBe("pending"); // Reset to pending
    expect(updated?.awaitingContinue).toBe(true);
    expect(updated?.autoContinue).toBe(false); // Reset to false
    expect(api.sendMessage).toHaveBeenCalledWith(
      -100,
      expect.stringContaining("Audiobook synthesis stopped"),
      expect.objectContaining({
        reply_markup: expect.objectContaining({
          inline_keyboard: expect.arrayContaining([
            expect.arrayContaining([
              expect.objectContaining({ callback_data: `book:${bookId}:next` }),
            ]),
          ]),
        }),
      }),
    );
  });

  it("truncates caption to <=1024 code points and titles to <=64 chars", async () => {
    const longTitle = "T".repeat(100);
    const longBookTitle = "B".repeat(2000);

    saveBook({
      id: bookId,
      chatId: -100,
      threadId: 50,
      userId: 1,
      title: longBookTitle,
      format: "txt",
      sourcePath: "",
      voice: { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" },
      chapters: [
        { index: 0, title: longTitle, charCount: 10, status: "pending" },
      ],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(api.sendAudio).toHaveBeenCalledTimes(1);
    const callArgs = api.sendAudio.mock.calls[0][2];
    expect(Array.from(callArgs.caption).length).toBeLessThanOrEqual(1024);
    expect(callArgs.caption.endsWith("…")).toBe(true);
    expect(Array.from(callArgs.title).length).toBeLessThanOrEqual(64);
    expect(Array.from(callArgs.performer).length).toBeLessThanOrEqual(64);
  });
});
