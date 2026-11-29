import fs from "node:fs/promises";
import path from "node:path";
import { InlineKeyboard, type Context } from "grammy";
import { BOOK_CALLBACK_PREFIX } from "./types.js";
import { buildFailureKeyboard } from "./failure-menu.js";
import {
  getBook,
  saveBook,
  getBookDataDir,
  cleanupBookFiles,
  flushBookProgressState,
  cancelScheduledBookProgressWrite,
  type StoredBookState,
} from "./progress.js";
import { BookSynthesisError } from "./synth-validate.js";
import { BookGeminiKeyCoolingError, BookGeminiKeyUnavailableError } from "./key-gate.js";
import { formatCooldownAvailability } from "./key-cooldown-time.js";
import { config } from "../config.js";
import { deliverChapter, deliverTranslatedChapterAudio, deliverTranslatedBookAlbum } from "./chapter-delivery.js";
import { formatDuration } from "./text-utils.js";
import { formatBookError } from "./error-format.js";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";
import { buildAlbumBatches, validateAlbumMetadata } from "./final-album.js";
import { mergeDeliveredBookAudio } from "./telegram-audio-merge.js";
import { validateTelegramAudioRecords } from "./telegram-audio-records.js";
import { fullChapterOggPath, isValidOggAudio } from "./chapter-audio.js";
import { sendFinalAlbumGroup } from "./chapter-send.js";

export { formatDuration };

const activeControllers = new Map<string, AbortController>();

export function reserveBookFlow(bookId: string): AbortController | undefined {
  if (activeControllers.has(bookId)) return undefined;
  const controller = new AbortController();
  activeControllers.set(bookId, controller);
  return controller;
}

export function releaseBookFlowReservation(bookId: string, reservation: AbortController): void {
  if (activeControllers.get(bookId) === reservation) activeControllers.delete(bookId);
}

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
  const controller = reserveBookFlow(bookId);
  if (!controller) return;

  try {
    await runReservedBookFlow(api, bookId, controller);
  } finally {
    releaseBookFlowReservation(bookId, controller);
  }
}

async function hasOriginalAudioFiles(book: StoredBookState): Promise<boolean> {
  const bookDir = getBookDataDir(book.id);
  for (const chapter of book.chapters) {
    try {
      const ogg = await fs.readFile(fullChapterOggPath(bookDir, chapter.index));
      if (!(await isValidOggAudio(ogg))) return false;
    } catch {
      return false;
    }
  }
  return true;
}

async function hasRecoverableChapterAudio(book: StoredBookState): Promise<boolean> {
  const records = validateTelegramAudioRecords(book.telegramChapterAudio, book.telegramChapterAudioState, book.chapters.length);
  if (!records || book.chapters.some((chapter, index) => chapter.index !== index)) return false;
  const bookDir = getBookDataDir(book.id);
  return Promise.all(book.chapters.map(async (chapter, index) => {
    if (records[index]?.fileId) return true;
    try {
      const ogg = await fs.readFile(fullChapterOggPath(bookDir, chapter.index));
      return await isValidOggAudio(ogg);
    } catch {
      return false;
    }
  })).then((available) => available.every(Boolean));
}

export async function publishBookAlbums(
  api: Context["api"],
  book: StoredBookState,
  controller: AbortController,
): Promise<void> {
  if (!book.translationEnabled) {
    const hasOriginal = await hasOriginalAudioFiles(book);
    const records = validateTelegramAudioRecords(book.telegramChapterAudio, book.telegramChapterAudioState, book.chapters.length);
    const hasCompleteFileIds = Boolean(records?.every((record) => Boolean(record.fileId)));
    const hasRecoverable = book.finalAlbumPhase !== "completion_notification_pending" &&
      (hasOriginal || await hasRecoverableChapterAudio(book));
    if (hasRecoverable && !book.finalAlbumComplete) {
      if (book.finalAlbumPhase !== "publishing_final_album") {
        book.finalAlbumPhase = "publishing_final_album";
        saveBook(book);
      }
      flushBookProgressState(true);
      const hasPriorDelivery = Boolean(book.telegramChapterAudioSentGroups?.length || book.telegramChapterAudioAmbiguousGroups?.length || book.telegramChapterAudioInFlightGroup !== undefined);
      const canMergeDelivered = Boolean(records && (hasPriorDelivery || !hasCompleteFileIds || !hasOriginal));
      let delivered: boolean;
      if (canMergeDelivered) {
        const result = await mergeDeliveredBookAudio(api, book);
        delivered = result.complete;
      } else {
        delivered = await publishFinalAlbum(api, book);
      }
      if (!delivered) return;
      book.finalAlbumComplete = true;
      book.finalAlbumPhase = "completed";
      saveBook(book);
    }
  }

  const hasTranslated =
    book.translationEnabled ||
    Object.values(book.translatedChapters ?? {}).some((chapter) => chapter.state === "complete" && chapter.audioPath);

  if (hasTranslated && !book.translatedAlbumComplete) {
    if (book.translatedAlbumPhase !== "publishing_translated_album") {
      book.translatedAlbumPhase = "publishing_translated_album";
      saveBook(book);
    }
    flushBookProgressState(true);
    await deliverTranslatedBookAlbum(api, book, controller.signal);
    book.translatedAlbumComplete = true;
    book.translatedAlbumPhase = "completed";
    saveBook(book);
  }

  await completeBook(api, book);
}

export async function runReservedBookFlow(api: Context["api"], bookId: string, controller: AbortController): Promise<void> {
  if (activeControllers.get(bookId) !== controller) return;
  try {
    while (!controller.signal.aborted) {
      const book = getBook(bookId);
      if (!book) break;
      if (
        book.finalAlbumPhase === "album_delivery_ambiguous" ||
        book.translatedAlbumPhase === "translated_album_delivery_ambiguous" ||
        book.translatedAudioRetryConfirmationRequired
      ) {
        break;
      }
      if (
        book.finalAlbumPhase === "completion_checkpoint_ambiguous" ||
        book.finalAlbumPhase === "completed_checkpoint_ambiguous" ||
        book.translatedAlbumPhase === "completion_checkpoint_ambiguous" ||
        book.translatedAlbumPhase === "completed_checkpoint_ambiguous"
      ) {
        await retryCompletionCheckpoint(api, book);
        break;
      }
      if (book.finalAlbumComplete && book.telegramChapterAudioAmbiguousGroups?.length) break;
      if (
        book.finalAlbumPhase === "completion_notification_pending" ||
        book.translatedAlbumPhase === "completion_notification_pending"
      ) {
        await notifyBookCompletion(api, book);
        break;
      }
      if (
        book.finalAlbumPhase === "publishing_final_album" ||
        book.translatedAlbumPhase === "publishing_translated_album" ||
        book.nextChapterIndex >= book.chapters.length
      ) {
        await publishBookAlbums(api, book, controller);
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
        await publishBookAlbums(api, updated, controller);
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
    const failedBook = getBook(bookId);
    if (err instanceof BookSynthesisError && (err.message.includes("Translated album") || failedBook?.translatedAudioRetryConfirmationRequired)) {
      if (failedBook) {
        failedBook.translatedAlbumPhase = "translated_album_delivery_ambiguous";
        failedBook.status = "paused";
        failedBook.awaitingContinue = true;
        failedBook.autoContinue = false;
        saveBook(failedBook);
        try { flushBookProgressState(true); } catch {}
        const prompt = await api.sendMessage(failedBook.chatId, t("book.translation.album_retry_prompt"), {
          message_thread_id: failedBook.threadId,
          reply_markup: new InlineKeyboard().text(t("book.translation.retry_button"), `${BOOK_CALLBACK_PREFIX}${failedBook.id}:translated_album_retry_confirm`),
        }).catch((error) => {
          logger.warn("[BookFlow] Could not request translated album retry", error);
          return undefined;
        });
        if (prompt) {
          failedBook.translationAlbumRetryPromptMessageId = prompt.message_id;
          saveBook(failedBook);
          try {
            flushBookProgressState(true);
          } catch (flushError) {
            logger.warn("[BookFlow] Failed to flush book progress after translated album retry prompt", flushError);
          }
        }
      }
      return;
    }
    if (err instanceof BookSynthesisError && err.code === "ALBUM_FENCE_CHECKPOINT" && failedBook) {
      await pauseAmbiguousAlbumDelivery(api, failedBook, err, "book.status.album_checkpoint_ambiguous");
      return;
    }
    if (err instanceof BookSynthesisError && (err.code === "COMPLETION_CHECKPOINT" || err.code === "COMPLETED_CHECKPOINT") && failedBook) {
      const pending = err.code === "COMPLETION_CHECKPOINT";
      failedBook.finalAlbumPhase = pending ? "completion_notification_pending" : "completed_checkpoint_ambiguous";
      await reportCompletionCheckpointFailure(api, failedBook, pending ? "book.status.completion_checkpoint_ambiguous" : "book.status.completed_checkpoint_ambiguous");
      return;
    }
    if (err instanceof BookSynthesisError && err.code === "ALBUM_CHECKPOINT" && failedBook?.finalAlbumPhase === "album_delivery_ambiguous") {
      await pauseAmbiguousAlbumDelivery(
        api,
        failedBook,
        err,
        "book.status.album_checkpoint_ambiguous",
        err.message.includes("safety checkpoint durable=true"),
      );
      return;
    }
    if (failedBook?.finalAlbumPhase === "album_delivery_ambiguous") {
      await pauseAmbiguousAlbumDelivery(api, failedBook, err);
      return;
    }
    if (failedBook?.finalAlbumPhase === "publishing_final_album" && failedBook.chapters.every((chapter) => chapter.status === "done") &&
      !(err instanceof BookSynthesisError && (err.code === "ALBUM_CHECKPOINT" || err.code === "ALBUM_FENCE_CHECKPOINT"))) {
      await pauseAmbiguousAlbumDelivery(api, failedBook, err);
      return;
    }
    await handleFlowError(api, bookId, err);
  }
}

async function pauseAmbiguousAlbumDelivery(
  api: Context["api"],
  book: StoredBookState,
  cause: unknown,
  durableMessageKey: "book.status.album_failed" | "book.status.album_checkpoint_ambiguous" = "book.status.album_failed",
  checkpointAlreadyDurable?: boolean,
): Promise<void> {
  cancelScheduledBookProgressWrite();
  logger.error("[BookFlow] Final album delivery failed after safety fence", cause);
  book.finalAlbumPhase = "album_delivery_ambiguous";
  book.status = "paused";
  book.awaitingContinue = true;
  book.autoContinue = false;
  for (const chapter of book.chapters) chapter.status = "done";
  saveBook(book);
  let durable = checkpointAlreadyDurable ?? false;
  if (!durable) {
    try {
      flushBookProgressState(true);
      durable = true;
    } catch (checkpointError) {
      logger.error("[BookFlow] Could not persist ambiguous album delivery after send failure", checkpointError);
    }
  }
  await api.sendMessage(book.chatId, t(durable ? durableMessageKey : "book.status.album_checkpoint_unpersisted"), {
    message_thread_id: book.threadId,
    ...(durable ? { reply_markup: buildFailureKeyboard(book.id) } : {}),
  });
}

async function completeBook(api: Context["api"], book: StoredBookState): Promise<void> {
  const originalDelivered = Boolean(book.finalAlbumComplete);
  const translatedDelivered = Boolean(book.translatedAlbumComplete);
  if (originalDelivered) {
    book.finalAlbumPhase = "completion_notification_pending";
    saveBook(book);
    try {
      flushBookProgressState(true);
    } catch (error) {
      book.finalAlbumPhase = "completion_notification_pending";
      saveBook(book);
      throw new BookSynthesisError("Album was delivered but completion-pending checkpoint failed", "COMPLETION_CHECKPOINT", undefined, error);
    }
  } else if (translatedDelivered) {
    book.translatedAlbumPhase = "completion_notification_pending";
    saveBook(book);
    try {
      flushBookProgressState(true);
    } catch (error) {
      book.translatedAlbumPhase = "completion_notification_pending";
      saveBook(book);
      throw new BookSynthesisError("Translated album was delivered but completion-pending checkpoint failed", "COMPLETION_CHECKPOINT", undefined, error);
    }
  }
  await notifyBookCompletion(api, book);
}

export async function notifyBookCompletion(api: Context["api"], book: StoredBookState): Promise<void> {
  const allChaptersTranslated =
    book.chapters.length > 0 &&
    book.chapters.every((chapter) => book.translatedChapters?.[chapter.index]?.state === "complete");

  const hasOriginalAudio = !book.translationEnabled && Boolean(book.finalAlbumComplete || (book.telegramChapterAudio && book.telegramChapterAudio.length > 0));

  const completionKeyboard = hasOriginalAudio
    ? new InlineKeyboard().text(
        t("book.button.resend_chapters"),
        `${BOOK_CALLBACK_PREFIX}${book.id}:merge`,
      )
    : undefined;

  let messageText: string;
  let replyMarkup: InlineKeyboard | undefined;

  if (book.translationEnabled || allChaptersTranslated || (!book.translationEnabled && !book.postVoicingTranslationEnabled)) {
    messageText = t("book.status.completed", { title: book.title });
    replyMarkup = completionKeyboard;
  } else {
    messageText = t("book.translation.remaining_prompt");
    replyMarkup = new InlineKeyboard().text(
      t("book.translation.translate_remaining"),
      `${BOOK_CALLBACK_PREFIX}${book.id}:translate_remaining`,
    );
  }

  const sent = await api.sendMessage(book.chatId, messageText, {
    message_thread_id: book.threadId,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });

  if (!book.translationEnabled && !allChaptersTranslated && book.postVoicingTranslationEnabled) {
    if (sent && typeof sent === "object" && "message_id" in sent && typeof (sent as { message_id: unknown }).message_id === "number") {
      book.translationRemainingPromptMessageId = (sent as { message_id: number }).message_id;
    }
  }

  book.status = "done";
  if (!book.translationEnabled && (book.finalAlbumComplete || (await hasOriginalAudioFiles(book)))) {
    book.finalAlbumPhase = "completed";
    book.finalAlbumComplete = true;
  }
  if (book.translationEnabled || allChaptersTranslated) {
    book.translatedAlbumComplete = true;
    book.translatedAlbumPhase = "completed";
  }
  saveBook(book);
  try {
    flushBookProgressState(true);
  } catch (error) {
    book.status = "paused";
    book.awaitingContinue = true;
    book.autoContinue = false;
    if (book.finalAlbumComplete) {
      book.finalAlbumPhase = "completed_checkpoint_ambiguous";
      book.finalAlbumComplete = false;
    }
    if (book.translatedAlbumComplete) {
      book.translatedAlbumPhase = "completed_checkpoint_ambiguous";
      book.translatedAlbumComplete = false;
    }
    saveBook(book);
    try {
      flushBookProgressState(true);
    } catch (checkpointError) {
      logger.error("[BookFlow] Could not durably record completed-checkpoint recovery", checkpointError);
    }
    throw new BookSynthesisError("Completion notification was sent but completed checkpoint failed", "COMPLETED_CHECKPOINT", undefined, error);
  }
  await cleanupBookFiles(book.id);
}

async function retryCompletionCheckpoint(api: Context["api"], book: StoredBookState): Promise<void> {
  if (book.finalAlbumPhase === "completion_checkpoint_ambiguous") {
    book.finalAlbumPhase = "completion_notification_pending";
    cancelScheduledBookProgressWrite();
    saveBook(book);
    try {
      flushBookProgressState(true);
    } catch (error) {
      book.finalAlbumPhase = "completion_checkpoint_ambiguous";
      throw new BookSynthesisError("Could not persist completion retry state", "COMPLETION_CHECKPOINT", undefined, error);
    }
  }
  if (book.translatedAlbumPhase === "completion_checkpoint_ambiguous") {
    book.translatedAlbumPhase = "completion_notification_pending";
    cancelScheduledBookProgressWrite();
    saveBook(book);
    try {
      flushBookProgressState(true);
    } catch (error) {
      book.translatedAlbumPhase = "completion_checkpoint_ambiguous";
      throw new BookSynthesisError("Could not persist completion retry state", "COMPLETION_CHECKPOINT", undefined, error);
    }
  }
  await notifyBookCompletion(api, book);
}

async function reportCompletionCheckpointFailure(
  api: Context["api"],
  book: StoredBookState,
  messageKey: "book.status.completion_checkpoint_ambiguous" | "book.status.completed_checkpoint_ambiguous",
): Promise<void> {
  book.status = "paused";
  book.awaitingContinue = true;
  book.autoContinue = false;
  cancelScheduledBookProgressWrite();
  saveBook(book);
  let durable = true;
  try {
    flushBookProgressState(true);
  } catch (error) {
    durable = false;
    logger.error("[BookFlow] Could not durably persist completion checkpoint recovery state", error);
  }
  await api.sendMessage(book.chatId, t(durable ? messageKey : "book.status.completion_checkpoint_unpersisted"), {
    message_thread_id: book.threadId,
    ...(durable ? { reply_markup: buildFailureKeyboard(book.id) } : {}),
  });
}

async function publishFinalAlbum(api: Context["api"], book: StoredBookState): Promise<boolean> {
  try {
    const ordered = validateAlbumMetadata(book.chapters, book.chapters.length);
    const batches = buildAlbumBatches(ordered);
    const sent = new Set(book.finalAlbumSentGroups ?? []);
    const expectedGroups = [...sent].filter((index) => index < 0 || index >= batches.length);
    if (expectedGroups.length > 0) {
      book.finalAlbumSentGroups = [];
      sent.clear();
    }
    for (const chapter of ordered) {
      const ogg = await fs.readFile(fullChapterOggPath(getBookDataDir(book.id), chapter.index));
      if (!(await isValidOggAudio(ogg))) {
        throw new BookSynthesisError("Whole-book audio integrity check failed", "INVALID_AUDIO");
      }
    }
    for (const [groupIndex, batch] of batches.entries()) {
      if (sent.has(groupIndex)) continue;
      for (const chapter of batch) {
        const ogg = await fs.readFile(fullChapterOggPath(getBookDataDir(book.id), chapter.index));
        if (!(await isValidOggAudio(ogg))) throw new BookSynthesisError("Whole-book audio integrity check failed", "INVALID_AUDIO");
      }
      const metadata = batch.map((chapter) => ({
        index: chapter.index,
        title: chapter.title,
        durationSec: chapter.charCount / 15,
      }));
      const previousSentGroups = book.finalAlbumSentGroups;
      book.finalAlbumPhase = "publishing_final_album";
      book.status = "running";
      book.awaitingContinue = false;
      cancelScheduledBookProgressWrite();
      saveBook(book);
      book.finalAlbumPhase = "album_delivery_ambiguous";
      book.status = "paused";
      book.awaitingContinue = true;
      book.autoContinue = false;
      cancelScheduledBookProgressWrite();
      saveBook(book);
      try {
        flushBookProgressState(true);
      } catch (error) {
        book.finalAlbumPhase = "album_delivery_ambiguous";
        book.status = "paused";
        book.awaitingContinue = true;
        book.autoContinue = false;
        book.finalAlbumSentGroups = previousSentGroups;
        for (const chapter of book.chapters) chapter.status = "done";
        cancelScheduledBookProgressWrite();
        saveBook(book);
        let durable = false;
        try {
          flushBookProgressState(true);
          durable = true;
        } catch (checkpointError) {
          logger.error("[BookFlow] Could not persist pre-send album safety state", checkpointError);
        }
        throw new BookSynthesisError(
          `Could not establish safe album delivery checkpoint; durable=${durable}`,
          "ALBUM_FENCE_CHECKPOINT",
          undefined,
          error,
        );
      }
      try {
        await sendFinalAlbumGroup(api, book, metadata, groupIndex);
      } catch (error) {
        const code = error instanceof BookSynthesisError && error.code === "TELEGRAM_SEND" ? "ALBUM_CHECKPOINT" : "ALBUM_DELIVERY_FENCE";
        throw new BookSynthesisError("Final album group delivery is ambiguous; manual retry required", code, undefined, error);
      }
      book.finalAlbumSentGroups = [...sent, groupIndex].sort((left, right) => left - right);
      book.finalAlbumPhase = "publishing_final_album";
      book.status = "running";
      book.awaitingContinue = false;
      sent.add(groupIndex);
      saveBook(book);
      try {
        flushBookProgressState(true);
      } catch (error) {
        const acknowledgedGroups = [...new Set([...(previousSentGroups ?? []), groupIndex])].sort((left, right) => left - right);
        book.finalAlbumPhase = "album_delivery_ambiguous";
        book.status = "paused";
        book.awaitingContinue = true;
        book.autoContinue = false;
        book.finalAlbumSentGroups = acknowledgedGroups;
        for (const chapter of book.chapters) chapter.status = "done";
        cancelScheduledBookProgressWrite();
        saveBook(book);
        let safetyCheckpointDurable = false;
        try {
          flushBookProgressState(true);
          safetyCheckpointDurable = true;
        } catch (safetyError) {
          logger.error("[BookFlow] Could not persist ambiguous album safety state", safetyError);
        }
        throw new BookSynthesisError(
          `Telegram accepted an audiobook album group, but progress could not be saved; safety checkpoint durable=${safetyCheckpointDurable}`,
          "ALBUM_CHECKPOINT",
          undefined,
          error,
        );
      }
    }
    return true;
  } catch (error) {
    if (error instanceof BookSynthesisError && error.code === "INVALID_AUDIO") {
      logger.warn("[BookFlow] Final audiobook album failed integrity validation", error);
      book.status = "paused";
      book.awaitingContinue = true;
      book.autoContinue = false;
      saveBook(book);
      await api.sendMessage(book.chatId, t("book.status.album_failed"), {
        message_thread_id: book.threadId,
        reply_markup: buildFailureKeyboard(book.id),
      });
    } else {
      throw error;
    }
    return false;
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

  if (book.translationEnabled) {
    await deliverTranslatedChapterAudio(api, book, { chapterIndex, text: fullText, signal });
  } else {
    await deliverChapter(api, book, { chapterIndex, text: fullText, signal });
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
  await api.sendMessage(book.chatId, text, {
    message_thread_id: book.threadId,
    reply_markup: buildFailureKeyboard(book.id),
  });
}
