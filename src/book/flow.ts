import fs from "node:fs/promises";
import path from "node:path";
import { InlineKeyboard, InputFile, type Context } from "grammy";
import { BOOK_CALLBACK_PREFIX, BOOK_CHAPTER_MAX_CHARS } from "./types.js";
import {
  getBook,
  saveBook,
  getBookDataDir,
  cleanupBookFiles,
  type StoredBookState,
} from "./progress.js";
import { splitIntoLogicalChunks } from "./chunk.js";
import { synthesizeChapterAudio, BookSynthesisError } from "./synthesize.js";
import {
  formatDuration,
  sendAudioFileWithRetry,
  truncateCodePoints,
} from "./text-utils.js";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";

export { formatDuration };

const activeControllers = new Map<string, AbortController>();
const THROTTLE_MS = 3_000;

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
  const bookDir = getBookDataDir(book.id);
  const chapterPath = path.join(bookDir, "chapters", `chapter-${chapter.index}.txt`);
  const fullText = await fs.readFile(chapterPath, "utf8");

  const parts =
    fullText.length > BOOK_CHAPTER_MAX_CHARS ? splitIntoLogicalChunks(fullText) : [fullText];
  const stopKb = new InlineKeyboard().text(t("book.button.stop"), `${BOOK_CALLBACK_PREFIX}${book.id}:stop`);
  let statusMsgId: number | undefined;
  let lastEdit = 0;

  for (let i = 0; i < parts.length; i += 1) {
    if (signal.aborted) throw new BookSynthesisError("Synthesis aborted", "ABORTED");
    const partTitle = parts.length > 1 ? `${chapter.title} (${i + 1}/${parts.length})` : chapter.title;

    const audio = await synthesizeChapterAudio(
      parts[i],
      { model: book.voice?.model ?? "gemini-3.8-flash-tts", voice: book.voice?.voice ?? "Kore", signal },
      {
        onProgress: (done, total) => {
          const now = Date.now();
          if (now - lastEdit < THROTTLE_MS) return;
          lastEdit = now;
          const text = t("book.status.progress", {
            current: chapterIndex + 1,
            total: book.chapters.length,
            title: partTitle,
            done,
            subChunks: total,
          });
          if (!statusMsgId) {
            void api.sendMessage(book.chatId, text, { message_thread_id: book.threadId, reply_markup: stopKb })
              .then((m) => { statusMsgId = m.message_id; })
              .catch(() => {});
          } else {
            void api.editMessageText(book.chatId, statusMsgId, text, { reply_markup: stopKb }).catch(() => {});
          }
        },
      },
    );

    if (statusMsgId) {
      await api.deleteMessage(book.chatId, statusMsgId).catch(() => {});
      statusMsgId = undefined;
    }

    const rawCaption = t("book.audio_caption", {
      chapter: partTitle,
      duration: formatDuration(audio.durationSec),
      book: book.title,
    });
    const caption = truncateCodePoints(rawCaption, 1024, "…");
    await sendAudioFileWithRetry(api, book.chatId, new InputFile(audio.data, `${partTitle}.ogg`), {
      message_thread_id: book.threadId,
      title: truncateCodePoints(partTitle, 64),
      performer: truncateCodePoints(book.title, 64),
      caption,
      duration: Math.round(audio.durationSec),
    });
  }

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

  const errorMsg = err instanceof BookSynthesisError || err instanceof Error ? err.message : String(err);
  const text = t("book.status.failed", {
    current: book.nextChapterIndex + 1,
    title: chapter?.title ?? "",
    error: errorMsg,
  });
  const kb = new InlineKeyboard()
    .text(t("book.button.retry"), `${BOOK_CALLBACK_PREFIX}${book.id}:retry`)
    .text(t("book.button.skip"), `${BOOK_CALLBACK_PREFIX}${book.id}:skip`);
  await api.sendMessage(book.chatId, text, { message_thread_id: book.threadId, reply_markup: kb });
}
