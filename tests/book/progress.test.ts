import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  initBookProgressState,
  flushBookProgressState,
  resetBookProgressState,
  saveBook,
  getBook,
  getBookByThread,
  listBooks,
  deleteBook,
  resumeRunningBooks,
  type StoredBookState,
} from "../../src/book/progress.js";

describe("book progress persistence", () => {
  let tmpFile: string;

  beforeEach(() => {
    resetBookProgressState();
    tmpFile = path.join(os.tmpdir(), `book-state-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  });

  afterEach(() => {
    resetBookProgressState();
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {}
  });

  it("saves and reloads book state from disk", () => {
    initBookProgressState(tmpFile);
    const book: StoredBookState = {
      id: "b123",
      chatId: 100,
      threadId: 200,
      userId: 42,
      title: "Test Book",
      format: "epub",
      sourcePath: "/tmp/test.epub",
      voice: { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" },
      chapters: [
        { index: 0, title: "Chapter 1", charCount: 1500, status: "pending" },
        { index: 1, title: "Chapter 2", charCount: 2000, status: "pending" },
      ],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    };

    saveBook(book);
    expect(getBook("b123")).toEqual(book);
    expect(getBookByThread(100, 200)).toEqual(book);

    flushBookProgressState();
    expect(fs.existsSync(tmpFile)).toBe(true);

    resetBookProgressState();
    expect(getBook("b123")).toBeUndefined();

    initBookProgressState(tmpFile);
    const loaded = getBook("b123");
    expect(loaded).toBeDefined();
    expect(loaded?.title).toBe("Test Book");
    expect(loaded?.chapters.length).toBe(2);
    expect(getBookByThread(100, 200)?.id).toBe("b123");
  });

  it("lists and deletes books", () => {
    initBookProgressState(tmpFile);
    saveBook({
      id: "b1",
      chatId: 1,
      threadId: 10,
      userId: 1,
      title: "Book 1",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });
    saveBook({
      id: "b2",
      chatId: 2,
      threadId: 20,
      userId: 2,
      title: "Book 2",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    expect(listBooks().length).toBe(2);
    deleteBook("b1");
    expect(listBooks().length).toBe(1);
    expect(getBook("b1")).toBeUndefined();
    expect(getBookByThread(1, 10)).toBeUndefined();
  });

  it("recovers running books on boot", async () => {
    initBookProgressState(tmpFile);
    saveBook({
      id: "b_running",
      chatId: -100123,
      threadId: 55,
      userId: 99,
      title: "Running Book",
      format: "fb2",
      sourcePath: "",
      voice: null,
      status: "running",
      chapters: [
        { index: 0, title: "Ch 1", charCount: 1000, status: "done" },
        { index: 1, title: "Ch 2", charCount: 1000, status: "running" },
      ],
      nextChapterIndex: 1,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    const sentMessages: any[] = [];
    const mockApi = {
      sendMessage: async (chatId: number, text: string, other: any) => {
        sentMessages.push({ chatId, text, other });
        return { message_id: 1234 };
      },
    };

    const count = await resumeRunningBooks(mockApi);
    expect(count).toBe(1);

    const recovered = getBook("b_running");
    expect(recovered?.status).toBe("paused");
    expect(recovered?.awaitingContinue).toBe(true);
    expect(recovered?.autoContinue).toBe(false);
    expect(recovered?.chapters[1].status).toBe("pending");

    expect(sentMessages.length).toBe(1);
    expect(sentMessages[0].chatId).toBe(-100123);
    expect(sentMessages[0].other.message_thread_id).toBe(55);
    expect(sentMessages[0].other.reply_markup.inline_keyboard[0][0].callback_data).toBe("book:b_running:next");
  });

  it("cleans up stale books untouched for >30 days", () => {
    initBookProgressState(tmpFile);
    const thirtyOneDaysAgo = Date.now() - 31 * 24 * 60 * 60 * 1000;

    saveBook({
      id: "b_stale",
      chatId: 1,
      threadId: 11,
      userId: 1,
      title: "Old Book",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: thirtyOneDaysAgo,
    });

    saveBook({
      id: "b_fresh",
      chatId: 2,
      threadId: 22,
      userId: 2,
      title: "Fresh Book",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    // Artificially reset updatedAt since saveBook sets it to Date.now()
    const stale = getBook("b_stale")!;
    stale.updatedAt = thirtyOneDaysAgo;

    expect(listBooks().length).toBe(2);

    flushBookProgressState();
    resetBookProgressState();

    // Re-init should trigger cleanupStaleBooks()
    initBookProgressState(tmpFile);

    expect(getBook("b_stale")).toBeUndefined();
    expect(getBook("b_fresh")).toBeDefined();
    expect(listBooks().length).toBe(1);
  });
});
