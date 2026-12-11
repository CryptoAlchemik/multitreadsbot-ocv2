import type { CommandContext, Context } from "grammy";
import { listBooks, type BookFlowStatus, type StoredBookState } from "../../book/progress.js";
import { formatBookError } from "../../book/error-format.js";
import { splitTextIntoChunks } from "../../devops/model-research-actions.js";
import type { I18nKey } from "../../i18n/en.js";
import { t } from "../../i18n/index.js";
import { logger } from "../../utils/logger.js";
import { isForumSupergroup, isGeneralTopic } from "./whisper-book.js";

const STATUS_LABEL_KEY: Record<BookFlowStatus, I18nKey> = {
  awaiting_file: "book.all.status.awaiting_file",
  configuring: "book.all.status.configuring",
  running: "book.all.status.running",
  paused: "book.all.status.paused",
  done: "book.all.status.done",
};

function deliveredChapterCount(book: StoredBookState): number {
  return Object.values(book.telegramChapterAudioState ?? {}).filter((state) => state.complete).length;
}

function formatBookLine(book: StoredBookState): string {
  return t("book.all.line", {
    title: book.title,
    status: t(STATUS_LABEL_KEY[book.status ?? "awaiting_file"]),
    delivered: deliveredChapterCount(book),
    total: book.chapters.length,
  });
}

export async function handleWhisperBookAllCommand(ctx: CommandContext<Context>): Promise<void> {
  if (!ctx.chat || !isForumSupergroup(ctx) || !isGeneralTopic(ctx)) {
    await ctx.reply(t("book.wrong_place"));
    return;
  }
  const chatId = ctx.chat.id;

  try {
    const narratedBooks = listBooks()
      .filter((book) => book.chatId === chatId && deliveredChapterCount(book) > 0)
      .sort((left, right) => left.threadId - right.threadId);
    if (narratedBooks.length === 0) {
      await ctx.reply(t("book.all.empty"));
      return;
    }
    const text = [t("book.all.header"), ...narratedBooks.map(formatBookLine)].join("\n");
    for (const chunk of splitTextIntoChunks(text)) {
      await ctx.reply(chunk);
    }
    logger.info(`[WhisperBookAll] Listed ${narratedBooks.length} narrated book topics`);
  } catch (err) {
    logger.error("[WhisperBookAll] Error in /allwhisper_book command", err);
    await ctx.reply(t("book.error_generic", { error: formatBookError(t, err) }));
  }
}
