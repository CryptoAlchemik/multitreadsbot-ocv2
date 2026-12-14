import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs/promises";
import { handleBookTopicMessage } from "../../src/book/intake.js";
import { saveBook, resetBookProgressState, getBook, getBookDataDir } from "../../src/book/progress.js";
import { createScopeKeyFromParams, SCOPE_CONTEXT } from "../../src/bot/scope.js";
import { getCurrentSession, setCurrentSession } from "../../src/session/manager.js";
import { useIsolatedScratchDir } from "../helpers/isolated-scratch.js";
import { logger } from "../../src/utils/logger.js";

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
  useIsolatedScratchDir();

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
    } as unknown as Awaited<ReturnType<typeof getClientForServer>>);
  });

  function makeContext(params: {
    chatId?: number;
    threadId?: number;
    document?: Record<string, unknown>;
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
    } as unknown as Parameters<typeof handleBookTopicMessage>[0];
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
      expect.objectContaining({ name: "🔊 hobbit" }),
    );
    expect(ctx.api.editForumTopic).toHaveBeenLastCalledWith(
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

  it("writes the artifacts file with chapter and page for a PDF with figure records", async () => {
    saveBook({
      id: bookId, chatId: -1001, threadId: 10, userId: 42, title: "", format: "txt", sourcePath: "", voice: null,
      chapters: [], nextChapterIndex: 0, awaitingContinue: false, status: "awaiting_file", updatedAt: Date.now(),
    });
    vi.mocked(detectBookFormat).mockReturnValue("pdf");
    vi.mocked(parseBook).mockResolvedValue({
      format: "pdf",
      title: "Report",
      chapters: [{ index: 0, title: "Part 1", text: "Body." }],
      hasToc: false,
      figureBlocks: [{ id: "f6-1", page: 6, kind: "chart", caption: "EXHIBIT 1", text: "1 2", nearbyText: "Body.", chapterIndex: 0 }],
    });

    await handleBookTopicMessage(makeContext({ document: { file_id: "doc_pdf", file_name: "report.pdf", file_size: 1024 } }));

    const artifacts = JSON.parse(await fs.readFile(`${getBookDataDir(bookId)}/artifacts.json`, "utf8"));
    expect(artifacts).toEqual([
      expect.objectContaining({ id: "f6-1", chapterIndex: 0, chapterTitle: "Part 1", page: 6, kind: "chart", status: "pending" }),
    ]);
  });

  it("writes no artifacts file for a book without figure records", async () => {
    saveBook({
      id: bookId, chatId: -1001, threadId: 10, userId: 42, title: "", format: "txt", sourcePath: "", voice: null,
      chapters: [], nextChapterIndex: 0, awaitingContinue: false, status: "awaiting_file", updatedAt: Date.now(),
    });
    vi.mocked(detectBookFormat).mockReturnValue("epub");
    vi.mocked(parseBook).mockResolvedValue({ format: "epub", title: "Plain", chapters: [{ index: 0, title: "One", text: "Body." }], hasToc: true });

    await handleBookTopicMessage(makeContext({ document: { file_id: "doc_plain", file_name: "plain.epub", file_size: 1024 } }));

    await expect(fs.access(`${getBookDataDir(bookId)}/artifacts.json`)).rejects.toThrow();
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

  function awaitingBook(): void {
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
  }

  it("renames the topic to the file name first, then to author - title after parsing", async () => {
    awaitingBook();
    vi.mocked(detectBookFormat).mockReturnValue("epub");
    vi.mocked(parseBook).mockResolvedValue({
      format: "epub",
      title: "Real Title",
      author: "Jane Doe",
      chapters: [{ index: 0, title: "Ch", text: "Body" }],
      hasToc: false,
    });
    const ctx = makeContext({
      document: { file_id: "doc_order", file_name: "my-book.epub", file_size: 10 },
    });

    await handleBookTopicMessage(ctx);

    const names = ctx.api.editForumTopic.mock.calls.map((call: unknown[]) =>
      (call[2] as { name: string }).name,
    );
    expect(names).toEqual(["🔊 my-book", "🔊 Jane Doe - Real Title"]);
  });

  it("uses a Cyrillic file name as the early topic name without underscores", async () => {
    awaitingBook();
    vi.mocked(detectBookFormat).mockReturnValue("txt");
    vi.mocked(parseBook).mockResolvedValue({
      format: "txt",
      title: "Книга",
      chapters: [{ index: 0, title: "Part 1", text: "Текст" }],
      hasToc: false,
    });
    const ctx = makeContext({
      document: { file_id: "doc_ru", file_name: "Книга.txt", file_size: 10 },
    });

    await handleBookTopicMessage(ctx);

    expect(ctx.api.editForumTopic.mock.calls[0]?.[2]).toEqual({ name: "🔊 Книга" });
  });

  it("renames the topic to the file name when parsing fails", async () => {
    awaitingBook();
    vi.mocked(detectBookFormat).mockReturnValue("pdf");
    vi.mocked(parseBook).mockRejectedValueOnce(
      Object.assign(new Error("Broken PDF"), { code: "PARSE_FAILED" }),
    );
    const ctx = makeContext({
      document: { file_id: "doc_pdf", file_name: "broken.pdf", file_size: 10 },
    });

    await handleBookTopicMessage(ctx);

    expect(ctx.api.editForumTopic).toHaveBeenCalledTimes(1);
    expect(ctx.api.editForumTopic.mock.calls[0]?.[2]).toEqual({ name: "🔊 broken" });
    const failureText = String(ctx.api.editMessageText.mock.calls[0]?.[2]);
    expect(failureText).toContain("Error: PARSE_FAILED");
  });

  it("ignores TOPIC_NOT_MODIFIED quietly", async () => {
    awaitingBook();
    vi.mocked(detectBookFormat).mockReturnValue("txt");
    vi.mocked(parseBook).mockResolvedValue({
      format: "txt",
      title: "Same",
      chapters: [{ index: 0, title: "Part 1", text: "Text" }],
      hasToc: false,
    });
    const ctx = makeContext({
      document: { file_id: "doc_same", file_name: "same.txt", file_size: 10 },
    });
    ctx.api.editForumTopic = vi
      .fn()
      .mockRejectedValue(new Error("400: Bad Request: TOPIC_NOT_MODIFIED"));

    await handleBookTopicMessage(ctx);

    const replies = ctx.reply.mock.calls.map((call: unknown[]) => String(call[0]));
    expect(replies.some((text) => text.includes("Could not rename the topic"))).toBe(false);
    expect(getBook(bookId)?.status).toBe("configuring");
  });

  it("sends one localized rename notice with the error code when topic edits fail", async () => {
    awaitingBook();
    vi.mocked(detectBookFormat).mockReturnValue("epub");
    vi.mocked(parseBook).mockResolvedValue({
      format: "epub",
      title: "Real Title",
      author: "Jane Doe",
      chapters: [{ index: 0, title: "Ch", text: "Body" }],
      hasToc: false,
    });
    const ctx = makeContext({
      document: { file_id: "doc_rights", file_name: "rights.epub", file_size: 10 },
    });
    ctx.api.editForumTopic = vi
      .fn()
      .mockRejectedValue(new Error("Forbidden: not enough rights to manage topics"));

    await handleBookTopicMessage(ctx);

    const notices = ctx.reply.mock.calls.filter((call: unknown[]) =>
      String(call[0]).includes("Could not rename the topic."),
    );
    expect(notices).toHaveLength(1);
    expect(String(notices[0]?.[0])).toContain("Error: TOPIC_RENAME");
    expect(String(notices[0]?.[0])).toContain("Details: Forbidden: not enough rights");
    expect(ctx.api.editForumTopic).toHaveBeenCalledTimes(2);
  });

  it("sets the OpenCode session title and in-memory title to the same topic name", async () => {
    const topicScopeKey = createScopeKeyFromParams({
      chatId: -1001,
      threadId: 10,
      context: SCOPE_CONTEXT.GROUP_TOPIC,
    });
    setCurrentSession(
      { serverId: "default", id: "ses_abc", title: "Old", directory: "/tmp" },
      topicScopeKey,
    );
    awaitingBook();
    saveBook({ ...getBook(bookId)!, sessionId: "ses_abc", serverId: "default" });
    const sessionUpdate = vi.fn().mockResolvedValue(true);
    vi.mocked(getClientForServer).mockResolvedValue({
      client: { session: { update: sessionUpdate } },
    } as unknown as Awaited<ReturnType<typeof getClientForServer>>);
    vi.mocked(detectBookFormat).mockReturnValue("epub");
    vi.mocked(parseBook).mockResolvedValue({
      format: "epub",
      title: "Если кто-то его создаст",
      author: "Элиезер Юдковский",
      chapters: [{ index: 0, title: "Ch", text: "Body" }],
      hasToc: false,
    });
    const ctx = makeContext({
      document: { file_id: "doc_ru_book", file_name: "eliezer.epub", file_size: 10 },
    });

    await handleBookTopicMessage(ctx);

    const expected = "🔊 Элиезер Юдковский - Если кто-то его создаст";
    expect(sessionUpdate).toHaveBeenLastCalledWith({ sessionID: "ses_abc", title: expected });
    expect(getCurrentSession(topicScopeKey)?.title).toBe(expected);
    expect(ctx.api.editForumTopic).toHaveBeenLastCalledWith(-1001, 10, { name: expected });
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

  it("accepts Markdown MIME and filename through download and storage", async () => {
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
    vi.mocked(detectBookFormat).mockReturnValue("markdown");
    vi.mocked(parseBook).mockResolvedValue({
      format: "markdown",
      title: "Readme",
      chapters: [{ index: 0, title: "Opening", text: "# Opening\n\nBody" }],
      hasToc: true,
    });
    const ctx = makeContext({
      document: { file_id: "doc_md", file_name: "readme.md", mime_type: "text/markdown", file_size: 16 },
    });

    const handled = await handleBookTopicMessage(ctx);

    expect(handled).toBe(true);
    expect(detectBookFormat).toHaveBeenCalledWith("readme.md", "text/markdown");
    expect(ctx.api.getFile).toHaveBeenCalledWith("doc_md");
    expect(parseBook).toHaveBeenCalledWith(Buffer.from("dummy-book-bytes"), "readme.md");
    expect(getBook(bookId)?.format).toBe("markdown");
    expect(getBook(bookId)?.sourcePath).toContain("readme.md");
    expect(ctx.reply).not.toHaveBeenCalledWith(expect.stringContaining("Unsupported format"), expect.anything());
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

  describe("configuring book without a menu message", () => {
    const deadEndId = "dead_end_book";
    function configuringBook(overrides: Partial<Parameters<typeof saveBook>[0]> = {}): void {
      saveBook({
        id: deadEndId,
        chatId: -1001,
        threadId: 10,
        userId: 42,
        title: "Dead End",
        format: "epub",
        sourcePath: "",
        voice: null,
        chapters: Array.from({ length: 21 }, (_, index) => ({
          index,
          title: `Chapter ${index + 1}`,
          charCount: 1000,
          status: "pending" as const,
        })),
        nextChapterIndex: 0,
        awaitingContinue: false,
        status: "configuring",
        updatedAt: Date.now(),
        ...overrides,
      });
    }

    it("re-sends the menu on a new message and stores its message id", async () => {
      configuringBook();
      const ctx = makeContext({ text: "hello?" });

      const handled = await handleBookTopicMessage(ctx);

      expect(handled).toBe(true);
      expect(ctx.api.sendMessage).toHaveBeenCalledWith(
        -1001,
        expect.stringContaining("Dead End"),
        expect.objectContaining({ message_thread_id: 10, reply_markup: expect.anything() }),
      );
      expect(getBook(deadEndId)?.menuMessageId).toBe(50);
      expect(ctx.reply).not.toHaveBeenCalled();
    });

    it("does not throw and logs when the menu re-send fails again", async () => {
      configuringBook();
      const ctx = makeContext({ text: "hello?" });
      ctx.api.sendMessage = vi.fn().mockRejectedValue(new Error("400: Bad Request: reply markup is too long"));
      const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});

      await expect(handleBookTopicMessage(ctx)).resolves.toBe(true);

      expect(errorSpy).toHaveBeenCalled();
      expect(ctx.reply).toHaveBeenCalledWith(
        expect.stringContaining("reply markup is too long"),
        expect.objectContaining({ message_thread_id: 10 }),
      );
      expect(getBook(deadEndId)?.menuMessageId).toBeUndefined();
      errorSpy.mockRestore();
    });

    it("does not re-send the menu when the book already has a menu message", async () => {
      configuringBook({ menuMessageId: 77 });
      const ctx = makeContext({ text: "hello?" });

      await handleBookTopicMessage(ctx);

      expect(ctx.api.sendMessage).not.toHaveBeenCalled();
      expect(getBook(deadEndId)?.menuMessageId).toBe(77);
    });

    it("does not re-send the menu for a finished book", async () => {
      configuringBook({ status: "done" });
      const ctx = makeContext({ text: "hello?" });

      await handleBookTopicMessage(ctx);

      expect(ctx.api.sendMessage).not.toHaveBeenCalled();
    });

    it("does not re-send the menu when the book has no chapters", async () => {
      configuringBook({ chapters: [] });
      const ctx = makeContext({ text: "hello?" });

      await handleBookTopicMessage(ctx);

      expect(ctx.api.sendMessage).not.toHaveBeenCalled();
    });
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
