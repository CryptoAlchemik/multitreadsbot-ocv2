import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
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
  getBookDataDir,
  cleanupBookFiles,
  type StoredBookState,
} from "../../src/book/progress.js";

describe("book progress persistence", () => {
  let tmpFile: string;

  beforeEach(() => {
    resetBookProgressState();
    tmpFile = path.join(
      os.tmpdir(),
      `book-state-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`,
    );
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

  it("defaults legacy books to translation off with separate translated chapter progress", () => {
    initBookProgressState(tmpFile);
    fs.writeFileSync(
      tmpFile,
      JSON.stringify({
        books: {
          legacy: {
            id: "legacy",
            chatId: 100,
            threadId: 200,
            userId: 42,
            title: "Legacy",
            format: "txt",
            sourcePath: "",
            voice: null,
            chapters: [{ index: 0, title: "A", charCount: 10, status: "done" }],
            nextChapterIndex: 1,
            awaitingContinue: false,
            updatedAt: Date.now(),
            chapterProgress: { chapterIndex: 1, subChunkCount: 1, sentParts: 1, fullSent: true },
            finalAlbumSentGroups: [0],
          },
        },
      }),
    );

    resetBookProgressState();
    initBookProgressState(tmpFile);
    const legacy = getBook("legacy");
    expect(legacy?.translationEnabled).toBe(false);
    expect(legacy?.translatedChapters).toEqual({});

    if (!legacy) throw new Error("legacy book missing");
    legacy.translatorModel = { providerID: "cliproxy", modelID: "gpt-5.5" };
    legacy.translatedChapters = {
      0: {
        language: "ru",
        model: legacy.translatorModel,
        sourceHash: "source-hash",
        translatedText: "Перевод",
        state: "complete",
        completedSubChunks: [0],
        audioPath: "audio-ru/ch0-full.ogg",
        sentGroups: [0],
      },
    };
    saveBook(legacy);
    flushBookProgressState(true);

    resetBookProgressState();
    initBookProgressState(tmpFile);
    const loaded = getBook("legacy");
    expect(loaded?.translatorModel).toEqual({ providerID: "cliproxy", modelID: "gpt-5.5" });
    expect(loaded?.translatedChapters?.[0]?.translatedText).toBe("Перевод");
    expect(loaded?.chapterProgress).toEqual({
      chapterIndex: 1,
      subChunkCount: 1,
      sentParts: 1,
      fullSent: true,
    });
    expect(loaded?.finalAlbumSentGroups).toEqual([0]);
  });

  it("suppresses delayed persistence while translated delivery has an in-flight fence", () => {
    initBookProgressState(tmpFile);
    const book: StoredBookState = {
      id: "translated-fence",
      chatId: 100,
      threadId: 200,
      userId: 42,
      title: "Fence",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [{ index: 0, title: "A", charCount: 10, status: "done" }],
      nextChapterIndex: 1,
      awaitingContinue: false,
      updatedAt: Date.now(),
      translatedChapters: {
        0: {
          language: "ru",
          model: { providerID: "p", modelID: "m" },
          sourceHash: "h",
          translatedText: "t",
          state: "complete",
          completedSubChunks: [0],
          inFlightGroup: 0,
        },
      },
    };

    saveBook(book);
    flushBookProgressState(true);
    const durable = JSON.parse(fs.readFileSync(tmpFile, "utf8")) as {
      books: Record<string, StoredBookState>;
    };
    expect(durable.books[book.id]?.translatedChapters?.[0]?.inFlightGroup).toBe(0);
  });

  it.each(["writeFileSync", "renameSync"] as const)(
    "preserves the last durable target when %s fails",
    (operation) => {
      initBookProgressState(tmpFile);
      const book: StoredBookState = {
        id: "durable-book",
        chatId: 100,
        threadId: 200,
        userId: 42,
        title: "Durable Book",
        format: "txt",
        sourcePath: "",
        voice: null,
        chapters: [],
        nextChapterIndex: 0,
        awaitingContinue: false,
        updatedAt: Date.now(),
      };
      saveBook(book);
      flushBookProgressState(true);
      const original = fs.readFileSync(tmpFile, "utf8");

      book.title = "Uncommitted Update";
      saveBook(book);
      const failure = new Error(`${operation} failed`);
      const spy = vi.spyOn(fs, operation).mockImplementationOnce(() => {
        throw failure;
      });
      expect(() => flushBookProgressState(true)).toThrow(failure);
      spy.mockRestore();

      expect(fs.readFileSync(tmpFile, "utf8")).toBe(original);
      expect(fs.existsSync(`${tmpFile}.tmp`)).toBe(false);
      resetBookProgressState();
      initBookProgressState(tmpFile);
      expect(getBook("durable-book")?.title).toBe("Durable Book");
    },
  );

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
      telegramChapterAudioInFlightGroup: 2,
      telegramChapterAudioAmbiguousGroups: [2],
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

  it("reinitializes a different store after a critical write failure", () => {
    const nextFile = `${tmpFile}.next`;
    initBookProgressState(tmpFile);
    saveBook({
      id: "old-book",
      chatId: 1,
      threadId: 1,
      userId: 1,
      title: "Old",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });
    const write = vi.spyOn(fs, "writeFileSync").mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    expect(() => flushBookProgressState(true)).toThrow("disk full");
    write.mockRestore();

    fs.writeFileSync(
      nextFile,
      JSON.stringify({
        books: {
          "next-book": {
            id: "next-book",
            chatId: 2,
            threadId: 2,
            userId: 2,
            title: "Next",
            format: "txt",
            sourcePath: "",
            voice: null,
            chapters: [],
            nextChapterIndex: 0,
            awaitingContinue: false,
            updatedAt: Date.now(),
          },
        },
      }),
    );
    initBookProgressState(nextFile);

    expect(getBook("old-book")).toBeUndefined();
    expect(getBook("next-book")?.title).toBe("Next");
    saveBook({
      id: "new-book",
      chatId: 3,
      threadId: 3,
      userId: 3,
      title: "New",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });
    flushBookProgressState(true);
    expect(JSON.parse(fs.readFileSync(nextFile, "utf8")).books["old-book"]).toBeUndefined();
    fs.unlinkSync(nextFile);
  });

  it("keeps a failed ambiguous checkpoint blocked across unrelated critical flushes and scheduled writes", async () => {
    vi.useFakeTimers();
    initBookProgressState(tmpFile);
    const unsafeBook: StoredBookState = {
      id: "unsafe-book",
      chatId: 1,
      threadId: 10,
      userId: 1,
      title: "Unsafe",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      telegramChapterAudioInFlightGroup: 2,
      telegramChapterAudioAmbiguousGroups: [2],
      updatedAt: Date.now(),
    };
    saveBook(unsafeBook);
    const originalRename = fs.renameSync;
    const rename = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    expect(() => flushBookProgressState(true)).toThrow("disk full");
    rename.mockRestore();

    saveBook({
      id: "unrelated-book",
      chatId: 3,
      threadId: 30,
      userId: 3,
      title: "Unrelated",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });
    flushBookProgressState(true);
    await vi.advanceTimersByTimeAsync(1_000);
    vi.useRealTimers();

    resetBookProgressState();
    initBookProgressState(tmpFile);
    expect(getBook("unsafe-book")).toMatchObject({
      telegramChapterAudioInFlightGroup: 2,
      telegramChapterAudioAmbiguousGroups: [2],
    });
  });

  it("retains a failed checkpoint when a later flush omits its markers", () => {
    initBookProgressState(tmpFile);
    const book: StoredBookState = {
      id: "unsafe-book",
      chatId: 1,
      threadId: 10,
      userId: 1,
      title: "Unsafe",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      telegramChapterAudioInFlightGroup: 2,
      telegramChapterAudioAmbiguousGroups: [2],
      updatedAt: Date.now(),
    };
    saveBook(book);
    flushBookProgressState(true);
    const failedRename = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    expect(() => flushBookProgressState(true)).toThrow("disk full");
    failedRename.mockRestore();

    delete book.telegramChapterAudioInFlightGroup;
    book.telegramChapterAudioAmbiguousGroups = [];
    saveBook(book);
    flushBookProgressState(true);

    resetBookProgressState();
    initBookProgressState(tmpFile);
    expect(getBook("unsafe-book")).toMatchObject({
      telegramChapterAudioInFlightGroup: 2,
      telegramChapterAudioAmbiguousGroups: [2],
    });
  });

  it("keeps a copied safety checkpoint durable after repeated unchanged source flushes", () => {
    initBookProgressState(tmpFile);
    const book: StoredBookState = {
      id: "unsafe-book",
      chatId: 1,
      threadId: 10,
      userId: 1,
      title: "Unsafe",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      telegramChapterAudioInFlightGroup: 2,
      telegramChapterAudioAmbiguousGroups: [2],
      updatedAt: Date.now(),
    };
    const failedRename = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    book.telegramChapterAudioInFlightGroup = 2;
    book.telegramChapterAudioAmbiguousGroups = [2];
    saveBook(book);
    expect(() => flushBookProgressState(true)).toThrow("disk full");
    failedRename.mockRestore();

    delete book.telegramChapterAudioInFlightGroup;
    book.telegramChapterAudioAmbiguousGroups = [];
    saveBook(book);
    flushBookProgressState(true);
    flushBookProgressState(true);

    resetBookProgressState();
    initBookProgressState(tmpFile);
    expect(getBook("unsafe-book")).toMatchObject({
      telegramChapterAudioInFlightGroup: 2,
      telegramChapterAudioAmbiguousGroups: [2],
    });
  });

  it("does not let a translated in-flight checkpoint clear a failed original-audio checkpoint", () => {
    initBookProgressState(tmpFile);
    const book: StoredBookState = {
      id: "overlapping-book",
      chatId: 1,
      threadId: 10,
      userId: 1,
      title: "Overlap",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      telegramChapterAudioInFlightGroup: 1,
      telegramChapterAudioAmbiguousGroups: [1],
      translatedChapters: {},
      updatedAt: Date.now(),
    };
    saveBook(book);
    const failedRename = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    expect(() => flushBookProgressState(true)).toThrow("disk full");
    failedRename.mockRestore();

    delete book.telegramChapterAudioInFlightGroup;
    book.telegramChapterAudioAmbiguousGroups = [];
    book.translatedChapters = { 2: {
      language: "ru",
      model: { providerID: "test", modelID: "test" },
      sourceHash: "source",
      translatedText: "translated",
      state: "delivery_ambiguous",
      completedSubChunks: [],
      inFlightGroup: 2,
    } };
    saveBook(book);
    flushBookProgressState(true);

    resetBookProgressState();
    initBookProgressState(tmpFile);
    expect(getBook(book.id)).toMatchObject({
      telegramChapterAudioInFlightGroup: 1,
      telegramChapterAudioAmbiguousGroups: [1],
      translatedChapters: { 2: { inFlightGroup: 2 } },
    });
  });

  it("does not let an original-audio marker clear a failed translated checkpoint", () => {
    initBookProgressState(tmpFile);
    const book: StoredBookState = {
      id: "translated-checkpoint-book",
      chatId: 1,
      threadId: 10,
      userId: 1,
      title: "Translated",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      telegramChapterAudioInFlightGroup: 2,
      telegramChapterAudioAmbiguousGroups: [2],
      translatedChapters: { 2: {
        language: "ru",
        model: { providerID: "test", modelID: "test" },
        sourceHash: "source",
        translatedText: "translated",
        state: "delivery_ambiguous",
        completedSubChunks: [],
        inFlightGroup: 2,
      } },
      updatedAt: Date.now(),
    };
    saveBook(book);
    const failedRename = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    expect(() => flushBookProgressState(true)).toThrow("disk full");
    failedRename.mockRestore();

    delete book.translatedChapters?.[2]?.inFlightGroup;
    saveBook(book);
    flushBookProgressState(true);

    resetBookProgressState();
    initBookProgressState(tmpFile);
    expect(getBook(book.id)).toMatchObject({
      telegramChapterAudioInFlightGroup: 2,
      translatedChapters: { 2: { inFlightGroup: 2 } },
    });
  });

  it("retains translated album ambiguity after both recovery writes fail and a later save succeeds", () => {
    initBookProgressState(tmpFile);
    const book: StoredBookState = {
      id: "translated-album-safety-book",
      chatId: 1,
      threadId: 10,
      userId: 1,
      title: "Translated album safety",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      translatedAudioSentGroups: [],
      translatedAudioInFlightGroup: 4,
      translatedAudioAmbiguousGroups: [4],
      translatedAudioRetryConfirmationRequired: true,
      updatedAt: Date.now(),
    };
    saveBook(book);
    flushBookProgressState(true);

    const failedRenames = vi.spyOn(fs, "renameSync").mockImplementation(() => {
      throw new Error("disk unavailable");
    });
    expect(() => flushBookProgressState(true)).toThrow("disk unavailable");
    expect(() => flushBookProgressState(true)).toThrow("disk unavailable");
    failedRenames.mockRestore();

    book.title = "Ordinary later update";
    delete book.translatedAudioInFlightGroup;
    book.translatedAudioAmbiguousGroups = undefined;
    book.translatedAudioRetryConfirmationRequired = undefined;
    book.translatedAudioInFlightGroup = 5;
    saveBook(book);
    flushBookProgressState(true);
    delete book.translatedAudioInFlightGroup;
    saveBook(book);
    flushBookProgressState(true);

    resetBookProgressState();
    initBookProgressState(tmpFile);
    expect(getBook(book.id)).toMatchObject({
      translatedAudioSafetyGroups: [4],
      translatedAudioSentGroups: [],
    });
  });

  it("loads legacy book state without translated album safety groups", () => {
    fs.writeFileSync(tmpFile, JSON.stringify({ books: {
      legacy: {
        id: "legacy",
        chatId: 1,
        threadId: 10,
        userId: 1,
        title: "Legacy",
        format: "txt",
        sourcePath: "",
        voice: null,
        chapters: [],
        nextChapterIndex: 0,
        awaitingContinue: false,
        updatedAt: Date.now(),
      },
    } }));

    initBookProgressState(tmpFile);

    expect(getBook("legacy")?.translatedAudioSafetyGroups).toBeUndefined();
  });

  it("preserves exact translated album retry confirmation while retaining the safety fence", () => {
    initBookProgressState(tmpFile);
    const book: StoredBookState = {
      id: "confirmed-translated-safety-book",
      chatId: 1,
      threadId: 10,
      userId: 1,
      title: "Confirmed translated safety",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      translatedAudioSafetyGroups: [4],
      translatedAudioInFlightGroup: 4,
      translatedAudioAmbiguousGroups: [4],
      translatedAudioRetryConfirmationRequired: true,
      updatedAt: Date.now(),
    };
    saveBook(book);
    flushBookProgressState(true);

    book.translatedAudioRetryConfirmationRequired = false;
    saveBook(book);
    flushBookProgressState(true);

    resetBookProgressState();
    initBookProgressState(tmpFile);
    expect(getBook(book.id)).toMatchObject({
      translatedAudioSafetyGroups: [4],
      translatedAudioAmbiguousGroups: [4],
      translatedAudioRetryConfirmationRequired: false,
    });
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
    expect(sentMessages[0].other.reply_markup.inline_keyboard[0][0].callback_data).toBe(
      "book:b_running:next",
    );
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

  describe("cleanupBookFiles", () => {
    it("preserves source chapter text when postVoicingTranslationEnabled is true", async () => {
      const bookId = "b_cleanup_postvoice";
      initBookProgressState(tmpFile);
      saveBook({
        id: bookId,
        chatId: 1,
        threadId: 1,
        userId: 1,
        title: "Book",
        format: "txt",
        sourcePath: "",
        voice: null,
        chapters: [],
        nextChapterIndex: 0,
        awaitingContinue: false,
        postVoicingTranslationEnabled: true,
        updatedAt: Date.now(),
      });
      const bookDir = getBookDataDir(bookId);
      fs.mkdirSync(path.join(bookDir, "chapters"), { recursive: true });
      fs.mkdirSync(path.join(bookDir, "audio"), { recursive: true });
      fs.writeFileSync(path.join(bookDir, "chapters", "chapter-0.txt"), "Source text");
      fs.writeFileSync(path.join(bookDir, "audio", "ch0-full.ogg"), "fake ogg");

      await cleanupBookFiles(bookId);

      expect(fs.existsSync(path.join(bookDir, "chapters", "chapter-0.txt"))).toBe(true);
      expect(fs.existsSync(path.join(bookDir, "audio"))).toBe(false);

      // Clean up after test
      fs.rmSync(bookDir, { recursive: true, force: true });
    });

    it("preserves source chapter text when translationEnabled is true", async () => {
      const bookId = "b_cleanup_trans_enabled";
      initBookProgressState(tmpFile);
      saveBook({
        id: bookId,
        chatId: 1,
        threadId: 1,
        userId: 1,
        title: "Book",
        format: "txt",
        sourcePath: "",
        voice: null,
        chapters: [],
        nextChapterIndex: 0,
        awaitingContinue: false,
        translationEnabled: true,
        updatedAt: Date.now(),
      });
      const bookDir = getBookDataDir(bookId);
      fs.mkdirSync(path.join(bookDir, "chapters"), { recursive: true });
      fs.mkdirSync(path.join(bookDir, "audio-ru"), { recursive: true });
      fs.writeFileSync(path.join(bookDir, "chapters", "chapter-0.txt"), "Source text");
      fs.writeFileSync(path.join(bookDir, "audio-ru", "ch0-full.ogg"), "fake ogg");

      await cleanupBookFiles(bookId);

      expect(fs.existsSync(path.join(bookDir, "chapters", "chapter-0.txt"))).toBe(true);
      expect(fs.existsSync(path.join(bookDir, "audio-ru"))).toBe(false);

      fs.rmSync(bookDir, { recursive: true, force: true });
    });

    it("preserves source chapter text by default for an existing book even when translation is not enabled", async () => {
      const bookId = "b_cleanup_standard";
      initBookProgressState(tmpFile);
      saveBook({
        id: bookId,
        chatId: 1,
        threadId: 1,
        userId: 1,
        title: "Book",
        format: "txt",
        sourcePath: "",
        voice: null,
        chapters: [],
        nextChapterIndex: 0,
        awaitingContinue: false,
        updatedAt: Date.now(),
      });
      const bookDir = getBookDataDir(bookId);
      fs.mkdirSync(path.join(bookDir, "chapters"), { recursive: true });
      fs.mkdirSync(path.join(bookDir, "audio"), { recursive: true });
      fs.writeFileSync(path.join(bookDir, "chapters", "chapter-0.txt"), "Source text");
      fs.writeFileSync(path.join(bookDir, "audio", "ch0-full.ogg"), "fake ogg");

      await cleanupBookFiles(bookId);

      expect(fs.existsSync(path.join(bookDir, "chapters", "chapter-0.txt"))).toBe(true);
      expect(fs.existsSync(path.join(bookDir, "audio"))).toBe(false);

      fs.rmSync(bookDir, { recursive: true, force: true });
    });

    it("removes all files when book does not exist in memory", async () => {
      const bookId = "b_cleanup_deleted";
      initBookProgressState(tmpFile);
      const bookDir = getBookDataDir(bookId);
      fs.mkdirSync(path.join(bookDir, "chapters"), { recursive: true });
      fs.writeFileSync(path.join(bookDir, "chapters", "chapter-0.txt"), "Source text");

      await cleanupBookFiles(bookId);

      expect(fs.existsSync(bookDir)).toBe(false);
    });

    it("removes all files when retainChapterText is explicitly false", async () => {
      const bookId = "b_cleanup_force_all";
      initBookProgressState(tmpFile);
      saveBook({
        id: bookId,
        chatId: 1,
        threadId: 1,
        userId: 1,
        title: "Book",
        format: "txt",
        sourcePath: "",
        voice: null,
        chapters: [],
        nextChapterIndex: 0,
        awaitingContinue: false,
        postVoicingTranslationEnabled: true,
        updatedAt: Date.now(),
      });
      const bookDir = getBookDataDir(bookId);
      fs.mkdirSync(path.join(bookDir, "chapters"), { recursive: true });
      fs.writeFileSync(path.join(bookDir, "chapters", "chapter-0.txt"), "Source text");

      await cleanupBookFiles(bookId, { retainChapterText: false });

      expect(fs.existsSync(bookDir)).toBe(false);
    });
  });
});
