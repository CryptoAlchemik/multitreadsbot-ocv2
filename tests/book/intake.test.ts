import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import { handleBookTopicMessage } from "../../src/book/intake.js";
import { saveBook, resetBookProgressState, getBook, getBookDataDir } from "../../src/book/progress.js";
import { createScopeKeyFromParams, SCOPE_CONTEXT } from "../../src/bot/scope.js";
import { getCurrentSession, setCurrentSession } from "../../src/session/manager.js";

vi.mock("../../src/book/parse/index.js", () => ({
  parseBook: vi.fn(),
  detectBookFormat: vi.fn(),
}));

vi.mock("../../src/book/toc.js", () => ({
  formatToc: vi.fn().mockReturnValue("1. Chapter 1\n2. Chapter 2"),
  splitTocForMessages: vi.fn().mockReturnValue(["1. Chapter 1\n2. Chapter 2"]),
}));

vi.mock("../../src/book/samples.js", () => ({
  getSamplesStatus: vi.fn(),
  ensureVoiceSamplesSent: vi.fn(),
}));

vi.mock("../../src/bot/utils/telegram-download.js", () => ({
  downloadTelegramFileByUrl: vi.fn().mockResolvedValue(Buffer.from("dummy-book-bytes")),
}));

vi.mock("../../src/server/client-scope.js", () => ({
  getClientForServer: vi.fn().mockResolvedValue({
    client: {
      session: {
        update: vi.fn().mockResolvedValue(true),
      },
    },
  }),
}));

vi.mock("../../src/topic/manager.js", () => ({
  updateTopicBindingNameBySessionId: vi.fn(),
}));

import { parseBook, detectBookFormat } from "../../src/book/parse/index.js";
import { formatToc, splitTocForMessages } from "../../src/book/toc.js";
import { downloadTelegramFileByUrl } from "../../src/bot/utils/telegram-download.js";
import { getClientForServer } from "../../src/server/client-scope.js";
import { ensureVoiceSamplesSent, getSamplesStatus } from "../../src/book/samples.js";

describe("book intake", () => {
  const bookId = "intake_test_book";

  beforeEach(() => {
    vi.mocked(getSamplesStatus).mockResolvedValue({ userId: 42, sentVoices: [], missingVoices: [] });
    vi.mocked(ensureVoiceSamplesSent).mockResolvedValue({
      sent: [],
      skipped: [],
      failed: [],
      dmBlocked: false,
    });
    resetBookProgressState();
    vi.clearAllMocks();
    vi.mocked(downloadTelegramFileByUrl).mockResolvedValue(Buffer.from("dummy-book-bytes"));
    vi.mocked(formatToc).mockReturnValue("1. Chapter 1");
    vi.mocked(splitTocForMessages).mockReturnValue(["1. Chapter 1"]);
    vi.mocked(getClientForServer).mockResolvedValue({
      client: {
        session: {
          update: vi.fn().mockResolvedValue(true),
        },
      },
    } as any);
  });

  afterEach(async () => {
    try {
      await fs.rm(getBookDataDir(bookId), { recursive: true, force: true });
    } catch {}
  });

  function makeContext(params: {
    chatId?: number;
    threadId?: number;
    document?: any;
    text?: string;
  }) {
    return {
      chat: { id: params.chatId ?? -1001 },
      from: { id: 42 },
      message: {
        message_thread_id: params.threadId ?? 10,
        document: params.document,
        text: params.text,
      },
      api: {
        getFile: vi.fn().mockResolvedValue({ file_path: "documents/book.epub" }),
        sendMessage: vi.fn().mockResolvedValue({ message_id: 50 }),
        editMessageText: vi.fn().mockResolvedValue(true),
        editForumTopic: vi.fn().mockResolvedValue(true),
        deleteMessage: vi.fn().mockResolvedValue(true),
      },
      reply: vi.fn().mockResolvedValue({ message_id: 11 }),
    } as any;
  }

  it("returns false for non-book topics", async () => {
    const ctx = makeContext({ chatId: -999, threadId: 999 });
    const handled = await handleBookTopicMessage(ctx);
    expect(handled).toBe(false);
  });

  it("rejects non-document messages when awaiting_file", async () => {
    saveBook({
      id: bookId,
      chatId: -1001,
      threadId: 10,
      userId: 42,
      title: "",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      status: "awaiting_file",
      updatedAt: Date.now(),
    });

    const ctx = makeContext({ text: "Hello bot" });
    const handled = await handleBookTopicMessage(ctx);
    expect(handled).toBe(true);
    expect(ctx.reply).toHaveBeenCalledWith(
      expect.stringContaining("Please send a book document"),
      expect.anything(),
    );
  });

  it("rejects files larger than 20MB", async () => {
    saveBook({
      id: bookId,
      chatId: -1001,
      threadId: 10,
      userId: 42,
      title: "",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      status: "awaiting_file",
      updatedAt: Date.now(),
    });

    const ctx = makeContext({
      document: {
        file_id: "doc_huge",
        file_name: "huge.epub",
        file_size: 25 * 1024 * 1024, // 25MB
      },
    });

    const handled = await handleBookTopicMessage(ctx);
    expect(handled).toBe(true);
    expect(ctx.reply).toHaveBeenCalledWith(
      expect.stringContaining("File is too large"),
      expect.anything(),
    );
  });

  it("downloads, parses book, updates titles and sends menu on success", async () => {
    saveBook({
      id: bookId,
      chatId: -1001,
      threadId: 10,
      userId: 42,
      title: "",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      status: "awaiting_file",
      sessionId: "ses_abc",
      serverId: "default",
      updatedAt: Date.now(),
    });

    vi.mocked(detectBookFormat).mockReturnValue("epub");
    vi.mocked(parseBook).mockResolvedValue({
      format: "epub",
      title: "The Hobbit",
      chapters: [
        { index: 0, title: "An Unexpected Party", text: "In a hole in the ground there lived a hobbit." },
      ],
      hasToc: true,
    });

    const ctx = makeContext({
      document: {
        file_id: "doc_valid",
        file_name: "hobbit.epub",
        file_size: 1024 * 1024,
      },
    });

    const handled = await handleBookTopicMessage(ctx);
    expect(handled).toBe(true);

    expect(ctx.api.editForumTopic).toHaveBeenCalledWith(
      -1001,
      10,
      expect.objectContaining({ name: "🔊 The Hobbit" }),
    );

    const updated = getBook(bookId);
    expect(updated?.title).toBe("The Hobbit");
    expect(updated?.status).toBe("configuring");
    expect(updated?.chapters.length).toBe(1);

    // Verify files were saved to disk
    const chapter0 = await fs.readFile(`${getBookDataDir(bookId)}/chapters/chapter-0.txt`, "utf8");
    expect(chapter0).toContain("In a hole in the ground");

    // Verify menu was sent
    expect(ctx.api.sendMessage).toHaveBeenCalledWith(
      -1001,
      expect.stringContaining("The Hobbit"),
      expect.objectContaining({
        reply_markup: expect.anything(),
      }),
    );
  });

  it("updates in-memory session title in session manager on rename", async () => {
    const topicScopeKey = createScopeKeyFromParams({
      chatId: -1001,
      threadId: 10,
      context: SCOPE_CONTEXT.GROUP_TOPIC,
    });
    setCurrentSession(
      { serverId: "default", id: "ses_abc", title: "Old Title", directory: "/tmp" },
      topicScopeKey,
    );

    saveBook({
      id: bookId,
      chatId: -1001,
      threadId: 10,
      userId: 42,
      title: "",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      status: "awaiting_file",
      sessionId: "ses_abc",
      serverId: "default",
      updatedAt: Date.now(),
    });

    vi.mocked(detectBookFormat).mockReturnValue("txt");
    vi.mocked(parseBook).mockResolvedValue({
      format: "txt",
      title: "My Great Book",
      chapters: [{ index: 0, title: "Part 1", text: "Text content" }],
      hasToc: false,
    });

    const ctx = makeContext({
      document: { file_id: "doc_txt", file_name: "test.txt", file_size: 100 },
    });

    await handleBookTopicMessage(ctx);

    const updatedSession = getCurrentSession(topicScopeKey);
    expect(updatedSession?.title).toBe("🔊 My Great Book");
  });

  it("sanitizes malicious filename to prevent path traversal", async () => {
    saveBook({
      id: bookId,
      chatId: -1001,
      threadId: 10,
      userId: 42,
      title: "",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      status: "awaiting_file",
      updatedAt: Date.now(),
    });

    vi.mocked(detectBookFormat).mockReturnValue("txt");
    vi.mocked(parseBook).mockResolvedValue({
      format: "txt",
      title: "Safe Book",
      chapters: [{ index: 0, title: "Ch 1", text: "Safe text" }],
      hasToc: false,
    });

    const ctx = makeContext({
      document: {
        file_id: "doc_evil",
        file_name: "../../../etc/passwd",
        file_size: 50,
      },
    });

    await handleBookTopicMessage(ctx);

    const updated = getBook(bookId);
    expect(updated?.sourcePath).toBeDefined();
    // Must be inside the book data dir
    const dir = getBookDataDir(bookId);
    expect(updated?.sourcePath.startsWith(dir)).toBe(true);
    expect(updated?.sourcePath).not.toContain("..");
  });

  it("shows the error code for a failed download and a failed parse", async () => {
    const awaitingBook = {
      id: bookId,
      chatId: -1001,
      threadId: 10,
      userId: 42,
      title: "",
      format: "txt" as const,
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      status: "awaiting_file" as const,
      updatedAt: Date.now(),
    };
    saveBook(awaitingBook);

    vi.mocked(detectBookFormat).mockReturnValue("txt");
    vi.mocked(downloadTelegramFileByUrl).mockRejectedValueOnce(
      new Error("Telegram file download failed with HTTP 500"),
    );
    const downloadCtx = makeContext({
      document: { file_id: "doc_dl", file_name: "book.txt", file_size: 10 },
    });
    await handleBookTopicMessage(downloadCtx);
    const downloadText = String(downloadCtx.api.editMessageText.mock.calls[0]?.[2]);
    expect(downloadText).toContain("Error: DOWNLOAD_FAILED");
    expect(downloadText).toContain("Details: Telegram file download failed with HTTP 500");

    saveBook({ ...awaitingBook, status: "awaiting_file" });
    vi.mocked(detectBookFormat).mockReturnValue("txt");
    vi.mocked(parseBook).mockRejectedValueOnce(
      Object.assign(new Error("Missing FictionBook root element"), { code: "PARSE_FAILED" }),
    );
    const parseCtx = makeContext({
      document: { file_id: "doc_bad", file_name: "bad.txt", file_size: 10 },
    });
    await handleBookTopicMessage(parseCtx);
    const parseText = String(parseCtx.api.editMessageText.mock.calls[0]?.[2]);
    expect(parseText).toContain("Error: PARSE_FAILED");
    expect(parseText).toContain("Details: Missing FictionBook root element");
    expect(parseText).not.toContain("    at ");
  });

  it("sends busy hint when not awaiting_file and throttles repeated hints", async () => {
    saveBook({
      id: bookId,
      chatId: -1001,
      threadId: 10,
      userId: 42,
      title: "Running Book",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      status: "running",
      updatedAt: Date.now(),
    });

    const ctx = makeContext({ text: "What is going on?" });

    // 1st message: should reply with busy hint
    const handled1 = await handleBookTopicMessage(ctx);
    expect(handled1).toBe(true);
    expect(ctx.reply).toHaveBeenCalledTimes(1);
    expect(ctx.reply).toHaveBeenCalledWith(
      expect.stringContaining("Audiobook in progress"),
      expect.anything(),
    );

    // 2nd immediate message: should consume but NOT send another hint (throttled)
    ctx.reply.mockClear();
    const handled2 = await handleBookTopicMessage(ctx);
    expect(handled2).toBe(true);
    expect(ctx.reply).not.toHaveBeenCalled();
  });
});
