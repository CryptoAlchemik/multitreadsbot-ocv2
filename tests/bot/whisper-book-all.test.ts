import type { CommandContext, Context } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRuntimeLocale } from "../../src/i18n/index.js";
import { BOT_COMMAND } from "../../src/bot/commands/constants.js";
import { COMMAND_DEFINITIONS } from "../../src/bot/commands/definitions.js";
import { resetBookProgressState, saveBook, type StoredBookState } from "../../src/book/progress.js";

vi.mock("../../src/bot/commands/whisper-book.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/bot/commands/whisper-book.js")>();
  return { ...actual, isForumSupergroup: vi.fn(() => true), isGeneralTopic: vi.fn(() => true) };
});

vi.mock("../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { handleWhisperBookAllCommand } from "../../src/bot/commands/whisper-book-all.js";

function makeBook(overrides: Partial<StoredBookState>): StoredBookState {
  return {
    id: "book-x",
    chatId: -100123,
    threadId: 1,
    userId: 1,
    title: "Untitled",
    format: "txt",
    sourcePath: "",
    voice: null,
    chapters: [],
    nextChapterIndex: 0,
    awaitingContinue: false,
    status: "running",
    updatedAt: Date.now(),
    ...overrides,
  };
}

function createCtx(): CommandContext<Context> {
  return {
    chat: { id: -100123, type: "supergroup", is_forum: true },
    reply: vi.fn().mockResolvedValue({ message_id: 1 }),
  } as unknown as CommandContext<Context>;
}

describe("allwhisper_book command", () => {
  beforeEach(() => {
    setRuntimeLocale("en");
    resetBookProgressState();
  });

  afterEach(() => {
    resetBookProgressState();
  });

  it("is registered in the centralized command definitions", () => {
    const names = COMMAND_DEFINITIONS.map((item) => item.command);
    expect(names).toContain(BOT_COMMAND.ALL_WHISPER_BOOK);
    expect(BOT_COMMAND.ALL_WHISPER_BOOK).toBe(`all${BOT_COMMAND.WHISPER_BOOK}`);
  });

  it("lists every book in its own topic with delivered counts; a topic without a book is absent", async () => {
    saveBook(
      makeBook({
        id: "book-a",
        threadId: 10,
        title: "Alpha Book",
        status: "running",
        chapters: [
          { index: 0, title: "1", charCount: 10, status: "done" },
          { index: 1, title: "2", charCount: 10, status: "pending" },
        ],
        telegramChapterAudioState: { 0: { complete: true, messageId: 5 }, 1: { complete: false } },
      }),
    );
    saveBook(
      makeBook({
        id: "book-b",
        threadId: 20,
        title: "Beta Book",
        status: "done",
        chapters: [{ index: 0, title: "1", charCount: 10, status: "done" }],
        telegramChapterAudioState: { 0: { complete: true, messageId: 6 } },
      }),
    );
    const ctx = createCtx();

    await handleWhisperBookAllCommand(ctx);

    const text = vi.mocked(ctx.reply).mock.calls[0]?.[0] as string;
    const lines = text.split("\n").filter((line) => line.startsWith("•"));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("Alpha Book");
    expect(lines[0]).toContain("1/2");
    expect(lines[1]).toContain("Beta Book");
    expect(lines[1]).toContain("1/1");
  });
});
