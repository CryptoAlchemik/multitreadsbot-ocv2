import fs from "node:fs/promises";
import path from "node:path";
import { InlineKeyboard, type Context } from "grammy";
import { BOOK_CALLBACK_PREFIX } from "./types.js";
import {
  getBook,
  saveBook,
  getBookDataDir,
  cleanupBookFiles,
  type StoredBookState,
} from "./progress.js";
import { BookSynthesisError } from "./synthesize.js";
import { BookGeminiKeyCoolingError, BookGeminiKeyUnavailableError } from "./key-gate.js";
import { formatCooldownAvailability } from "./key-cooldown-time.js";
import { config } from "../config.js";
import { deliverChapter } from "./chapter-delivery.js";
import { formatDuration } from "./text-utils.js";
import { formatBookError } from "./error-format.js";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";

export { formatDuration };

const activeControllers = new Map<string, AbortController>();

export function isBookFlowRunning(bookId: string): boolean {
  return activeControllers.has(bookId);
}

export function abortBookFlow(bookId: string): boolean {
  const controller = activeControllers.get(bookId);
  if (!controller) return false;
  controller.abort();
  return true;
}

export async function runBookFlow(api: Context["api"], bookId: string): Promise<void> {
  if (isBookFlowRunning(bookId)) return;

  const controller = new AbortController();
  activeControllers.set(bookId, controller);

  try {
    while (!controller.signal.aborted) {
      const book = getBook(bookId);
      if (!book || book.nextChapterIndex >= book.chapters.length) {
        if (book) {
          book.status = "done";
          saveBook(book);
          await api.sendMessage(book.chatId, t("book.status.completed", { title: book.title }), {
            message_thread_id: book.threadId,
          });
          void cleanupBookFiles(book.id);
        }
        break;
      }

      book.status = "running";
      book.awaitingContinue = false;
      const chapter = book.chapters[book.nextChapterIndex];
      chapter.status = "running";
      saveBook(book);

      if (controller.signal.aborted) {
        throw new BookSynthesisError("Synthesis aborted", "ABORTED");
      }

      const success = await processChapter(api, book, book.nextChapterIndex, controller.signal);
      if (!success) break;

      const updated = getBook(bookId);
      if (!updated) break;
      updated.nextChapterIndex += 1;
      saveBook(updated);

      if (updated.nextChapterIndex >= updated.chapters.length) {
        updated.status = "done";
        saveBook(updated);
        await api.sendMessage(updated.chatId, t("book.status.completed", { title: updated.title }), {
          message_thread_id: updated.threadId,
        });
        void cleanupBookFiles(updated.id);
        break;
      }

      if (!updated.autoContinue) {
        updated.status = "paused";
        updated.awaitingContinue = true;
        saveBook(updated);
        await promptContinue(api, updated);
        break;
      }
    }
    if (controller.signal.aborted) {
      throw new BookSynthesisError("Synthesis aborted", "ABORTED");
    }
  } catch (err) {
    await handleFlowError(api, bookId, err);
  } finally {
    activeControllers.delete(bookId);
  }
}

async function processChapter(
  api: Context["api"],
  book: StoredBookState,
  chapterIndex: number,
  signal: AbortSignal,
): Promise<boolean> {
  const chapter = book.chapters[chapterIndex];
  if (!chapter) return false;
  const chapterPath = path.join(getBookDataDir(book.id), "chapters", `chapter-${chapter.index}.txt`);
  const fullText = await fs.readFile(chapterPath, "utf8");

  await deliverChapter(api, book, { chapterIndex, text: fullText, signal });

  chapter.status = "done";
  saveBook(book);
  return true;
}

async function promptContinue(api: Context["api"], book: StoredBookState): Promise<void> {
  const nextMeta = book.chapters[book.nextChapterIndex];
  const text = t("book.status.chapter_ready", {
    current: book.nextChapterIndex,
    total: book.chapters.length,
    title: book.chapters[book.nextChapterIndex - 1]?.title ?? "",
    nextTitle: nextMeta?.title ?? "",
  });
  const kb = new InlineKeyboard()
    .text(t("book.button.next"), `${BOOK_CALLBACK_PREFIX}${book.id}:next`)
    .text(t("book.button.stop"), `${BOOK_CALLBACK_PREFIX}${book.id}:stop`)
    .row()
    .text(t("book.button.auto"), `${BOOK_CALLBACK_PREFIX}${book.id}:auto`);
  await api.sendMessage(book.chatId, text, { message_thread_id: book.threadId, reply_markup: kb });
}

/** Shows the localized cause with its error code; rate limits also get the quota hint. */
function describeFlowError(err: unknown): string {
  if (err instanceof BookGeminiKeyUnavailableError) {
    return `${t("book.key.unavailable")}\n${t("book.error.sentence_key")}`;
  }
  if (err instanceof BookGeminiKeyCoolingError) {
    const until = formatCooldownAvailability(err.cooldown.cooldownUntil, config.timezone);
    const key =
      err.cooldown.source === "estimated" ? "book.key.cooling_error_estimated" : "book.key.cooling_error_exact";
    const note = err.durable ? "" : `\n${t("book.key.not_durable")}`;
    return `${t(key, { until })}${note}`;
  }
  const description = formatBookError(t, err);
  if (err instanceof BookSynthesisError && err.code === "RATE_LIMIT") {
    return `${description}\n${t("tts.failed.hint_quota")}`;
  }
  return description;
}

export function describeBookFlowError(err: unknown): string {
  return describeFlowError(err);
}

async function handleFlowError(api: Context["api"], bookId: string, err: unknown): Promise<void> {
  const book = getBook(bookId);
  if (!book) return;

  const isAbort =
    (err instanceof Error && (err.name === "AbortError" || err.message.includes("abort"))) ||
    activeControllers.get(bookId)?.signal.aborted;

  if (isAbort) {
    const runningChapter = book.chapters[book.nextChapterIndex];
    if (runningChapter && runningChapter.status === "running") {
      runningChapter.status = "pending";
    }
    book.status = "paused";
    book.awaitingContinue = true;
    book.autoContinue = false;
    saveBook(book);
    const resumeKb = new InlineKeyboard().text(
      t("book.button.next"),
      `${BOOK_CALLBACK_PREFIX}${book.id}:next`,
    );
    await api.sendMessage(book.chatId, t("book.status.stopped"), {
      message_thread_id: book.threadId,
      reply_markup: resumeKb,
    });
    return;
  }

  logger.error("[BookFlow] Synthesis error:", err);
  const chapter = book.chapters[book.nextChapterIndex];
  if (chapter) chapter.status = "failed";
  book.status = "paused";
  saveBook(book);

  const errorMsg = describeFlowError(err);
  const text = t("book.status.failed", {
    current: book.nextChapterIndex + 1,
    title: chapter?.title ?? "",
    error: errorMsg,
  });
  const kb = new InlineKeyboard()
    .text(t("book.button.retry"), `${BOOK_CALLBACK_PREFIX}${book.id}:retry`)
    .text(t("book.button.skip"), `${BOOK_CALLBACK_PREFIX}${book.id}:skip`)
    .row()
    .text(t("book.button.keys"), `${BOOK_CALLBACK_PREFIX}${book.id}:keys`);
  await api.sendMessage(book.chatId, text, { message_thread_id: book.threadId, reply_markup: kb });
}
