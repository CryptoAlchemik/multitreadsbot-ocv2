import { Context, type CommandContext } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { COMMAND_DEFINITIONS } from "../../../src/bot/commands/definitions.js";
import { BOT_COMMAND } from "../../../src/bot/commands/constants.js";
import { t } from "../../../src/i18n/index.js";
import { saveBook, resetBookProgressState } from "../../../src/book/progress.js";
import type { StoredBookState } from "../../../src/book/progress.js";
import { handleAllBooksCommand } from "../../../src/bot/commands/all-books.js";

const CHAT_ID = -1001;

function makeBook(id: string, threadId: number, title: string, chapters: StoredBookState["chapters"], status: StoredBookState["status"]): StoredBookState {
  return {
    id,
    chatId: CHAT_ID,
    threadId,
    userId: 1,
    title,
    format: "txt",
    sourcePath: "",
    voice: { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" },
    chapters,
    nextChapterIndex: 0,
    awaitingContinue: false,
    status,
    updatedAt: Date.now(),
  };
}

function createGeneralCtx(): CommandContext<Context> {
  const update = {
    update_id: 1,
    message: {
      message_id: 9,
      date: 0,
      text: "/allwhisper_book",
      from: { id: 1, is_bot: false, first_name: "Admin" },
      chat: { id: CHAT_ID, type: "supergroup", title: "Group", is_forum: true },
      message_thread_id: 1,
      is_topic_message: false,
    },
  };
  const ctx = new Context(update as never, {} as never, undefined as never);
  ctx.reply = vi.fn().mockResolvedValue({ message_id: 1 }) as never;
  return ctx as unknown as CommandContext<Context>;
}

function replyText(ctx: CommandContext<Context>): string {
  return String(vi.mocked(ctx.reply).mock.calls[0]?.[0] ?? "");
}

describe("/all<whisper_book> all-topics book listing", () => {
  beforeEach(() => {
    resetBookProgressState();
  });

  it("is registered in the command definitions with the all prefix on the main book command", () => {
    const commands = COMMAND_DEFINITIONS.map((definition) => definition.command);
    expect(commands).toContain(`all${BOT_COMMAND.WHISPER_BOOK}`);
  });

  it("lists every book topic with title, status and delivered/total chapters, and excludes a topic without a book", async () => {
    // Given: two book topics (threads 10 and 20); thread 30 has no book
    saveBook(makeBook("alpha001", 10, "Alpha Book", [
      { index: 0, title: "A1", charCount: 100, status: "done" },
      { index: 1, title: "A2", charCount: 100, status: "done" },
      { index: 2, title: "A3", charCount: 100, status: "pending" },
    ], "running"));
    saveBook(makeBook("beta0002", 20, "Beta Book", [
      { index: 0, title: "B1", charCount: 100, status: "done" },
      { index: 1, title: "B2", charCount: 100, status: "pending" },
    ], "done"));

    // Thread 30 is a forum topic with no book record: it has no entry and must not be listed.
    const ctx = createGeneralCtx();
    await handleAllBooksCommand(ctx);

    const text = replyText(ctx);
    expect(text).toContain("Alpha Book");
    expect(text).toContain("Beta Book");
    expect(text).toContain("2/3");
    expect(text).toContain("1/2");
    expect(text).toContain(t("book.all.status.running"));
    expect(text).toContain(t("book.all.status.done"));
    expect(text.split("\n").filter((line) => line.includes("Alpha Book"))).toHaveLength(1);
    expect(text.split("\n").filter((line) => line.includes("Beta Book"))).toHaveLength(1);
  });

  it("renders each title as an HTML link to its forum topic and sends the list with parse_mode HTML", async () => {
    saveBook(makeBook("alpha001", 10, "Alpha Book", [], "running"));
    saveBook({ ...makeBook("beta0002", 20, "Beta Book", [], "done"), chatId: -1003342910268 });

    const ctx = createGeneralCtx();
    await handleAllBooksCommand(ctx);

    const text = replyText(ctx);
    expect(text).toContain('<a href="https://t.me/c/1/10">Alpha Book</a>');
    expect(text).toContain('<a href="https://t.me/c/3342910268/20">Beta Book</a>');
    expect(vi.mocked(ctx.reply).mock.calls[0]?.[1]).toMatchObject({ parse_mode: "HTML" });
  });

  it("escapes HTML special characters in titles so the message stays valid", async () => {
    saveBook(makeBook("alpha001", 10, "A_b *c* [d] <e> & f", [], "running"));

    const ctx = createGeneralCtx();
    await handleAllBooksCommand(ctx);

    expect(replyText(ctx)).toContain(
      '<a href="https://t.me/c/1/10">A_b *c* [d] &lt;e&gt; &amp; f</a>',
    );
  });

  it("keeps the escaped plain title without a link when the chat is not a -100 supergroup", async () => {
    saveBook({ ...makeBook("alpha001", 10, "Plain <Book>", [], "running"), chatId: -12345 });

    const ctx = createGeneralCtx();
    await handleAllBooksCommand(ctx);

    const text = replyText(ctx);
    expect(text).toContain("Plain &lt;Book&gt;");
    expect(text).not.toContain("<a ");
  });

  it("splits a long list into messages within the Telegram limit without breaking links", async () => {
    for (let i = 1; i <= 120; i += 1) {
      saveBook(makeBook(`book${String(i).padStart(4, "0")}`, i + 1, `Long title number ${i} ${"x".repeat(60)}`, [], "running"));
    }

    const ctx = createGeneralCtx();
    await handleAllBooksCommand(ctx);

    const parts = vi.mocked(ctx.reply).mock.calls.map((call) => String(call[0]));
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(4096);
      expect(part.split("<a ").length).toBe(part.split("</a>").length);
    }
    expect(parts.join("\n")).toContain('<a href="https://t.me/c/1/121">');
    for (const call of vi.mocked(ctx.reply).mock.calls) {
      expect(call[1]).toMatchObject({ parse_mode: "HTML" });
    }
  });

  it("answers with the empty-state text when no book topic exists", async () => {
    const ctx = createGeneralCtx();
    await handleAllBooksCommand(ctx);
    expect(replyText(ctx)).toBe(t("book.all.empty"));
  });
});
