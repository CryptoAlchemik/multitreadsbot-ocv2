import type { CommandContext, Context } from "grammy";
import { listBooks, type StoredBookState } from "../../book/progress.js";
import { formatBookError } from "../../book/error-format.js";
import { splitTocForMessages } from "../../book/toc.js";
import { t } from "../../i18n/index.js";
import { logger } from "../../utils/logger.js";

const TELEGRAM_MESSAGE_LIMIT = 4096;

function formatBookLine(book: StoredBookState): string {
  const delivered = book.chapters.filter((chapter) => chapter.status === "done").length;
  const status = book.status ? t(`book.all.status.${book.status}`) : t("book.all.status.unknown");
  return t("book.all.line", {
    title: book.title || "Audiobook",
    status,
    delivered,
    total: book.chapters.length,
    threadId: book.threadId,
  });
}

export async function handleAllBooksCommand(ctx: CommandContext<Context>): Promise<void> {
  try {
    const books = listBooks().sort((left, right) => left.threadId - right.threadId);
    if (books.length === 0) {
      await ctx.reply(t("book.all.empty"));
      return;
    }
    const text = [t("book.all.title"), ...books.map(formatBookLine)].join("\n");
    for (const part of splitTocForMessages(text, TELEGRAM_MESSAGE_LIMIT)) {
      await ctx.reply(part);
    }
  } catch (err) {
    logger.error("[AllBooks] Error listing book topics", err);
    await ctx.reply(t("book.error_generic", { error: formatBookError(t, err) }));
  }
}
