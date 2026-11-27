import { InputFile, InputMediaBuilder, type Context } from "grammy";
import { GrammyError } from "grammy";
import { t } from "../i18n/index.js";
import { flushBookProgressState, saveBook, type StoredBookState } from "./progress.js";
import { validateTelegramAudioRecords } from "./telegram-audio-records.js";
import { buildAlbumBatches } from "./final-album.js";
import { truncateCodePoints } from "./text-utils.js";
import { logger } from "../utils/logger.js";

export class BookMergeError extends Error {
  constructor(readonly kind: "invalid" | "too_large" | "ambiguous" | "failed", message: string) {
    super(message);
    this.name = "BookMergeError";
  }
}

export async function mergeDeliveredBookAudio(api: Context["api"], book: StoredBookState, retryAmbiguousGroups: ReadonlySet<number> = new Set()): Promise<void> {
  const records = validateTelegramAudioRecords(book.telegramChapterAudio, book.telegramChapterAudioState, book.chapters.length);
  if (!records || book.chapters.some((chapter, index) => chapter.index !== index)) {
    throw new BookMergeError("invalid", "Chapter audio records are incomplete");
  }
  const batches = buildAlbumBatches(book.chapters);
  const sentGroups = new Set(book.telegramChapterAudioSentGroups ?? []);
  const ambiguousGroups = new Set(book.telegramChapterAudioAmbiguousGroups ?? []);
  const interruptedGroup = book.telegramChapterAudioInFlightGroup;
  const interruptedRetryConfirmed = interruptedGroup !== undefined && retryAmbiguousGroups.has(interruptedGroup);
  const interruptedWasAmbiguous = interruptedGroup !== undefined && ambiguousGroups.has(interruptedGroup);
  if (interruptedGroup !== undefined && !interruptedRetryConfirmed) ambiguousGroups.add(interruptedGroup);
  const confirmedRetryGroups = new Set(
    [...retryAmbiguousGroups].filter((groupIndex) => ambiguousGroups.has(groupIndex) || groupIndex === interruptedGroup),
  );
  const blockedInterruptedGroup = interruptedGroup !== undefined && !interruptedRetryConfirmed;
  if (blockedInterruptedGroup) {
      if (!interruptedWasAmbiguous) {
        book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
      saveBook(book);
      try {
        flushBookProgressState(true);
      } catch (error) {
        throw new BookMergeError("ambiguous", error instanceof Error ? error.message : "Could not checkpoint interrupted audio group");
      }
    }
    throw new BookMergeError("ambiguous", "Some Telegram delivery outcomes are unknown");
  }
  book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
  for (const groupIndex of confirmedRetryGroups) {
    sentGroups.delete(groupIndex);
    ambiguousGroups.add(groupIndex);
    book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
    ambiguousGroups.add(groupIndex);
    book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
    book.telegramChapterAudioInFlightGroup = groupIndex;
    saveBook(book);
    try {
      flushBookProgressState(true);
    } catch (error) {
      ambiguousGroups.add(groupIndex);
      book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
      book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
      book.telegramChapterAudioInFlightGroup = groupIndex;
      saveBook(book);
      try {
        flushBookProgressState(true);
      } catch (persistError) {
        logger.error("[BookMerge] Could not persist failed confirmed retry checkpoint", persistError);
      }
      throw new BookMergeError("ambiguous", error instanceof Error ? error.message : "Could not checkpoint confirmed audio retry");
    }
  }
  let ambiguityDuringRun = false;
  let blockedByOldAmbiguity = false;
  let failedGroup: number | undefined;
  let failedBeforeSend = false;
  for (const [groupIndex, batch] of batches.entries()) {
    if (sentGroups.has(groupIndex) && !ambiguousGroups.has(groupIndex)) continue;
    if (ambiguousGroups.has(groupIndex) && !confirmedRetryGroups.has(groupIndex) && groupIndex !== interruptedGroup) {
      blockedByOldAmbiguity = true;
      continue;
    }
    if (confirmedRetryGroups.has(groupIndex) && interruptedGroup !== groupIndex) ambiguousGroups.add(groupIndex);
    const interruptedGroupBeforeRequest = interruptedGroup;
    const media = batch.map((chapter, position) => {
      const record = records[chapter.index];
      if (!record) throw new BookMergeError("invalid", "Chapter audio record is missing");
      return {
        record,
        item: InputMediaBuilder.audio(new InputFile(record.fileId), {
          title: truncateCodePoints(chapter.title, 64),
          performer: truncateCodePoints(book.title, 64),
          ...(position === 0 ? { caption: t("book.album_caption", { title: book.title, part: groupIndex + 1 }) } : {}),
        }),
      };
    });
    if (!interruptedRetryConfirmed && !confirmedRetryGroups.has(groupIndex)) ambiguousGroups.delete(groupIndex);
    book.telegramChapterAudioAmbiguousGroups = ambiguousGroups.size > 0 ? [...ambiguousGroups].sort((left, right) => left - right) : undefined;
    book.telegramChapterAudioInFlightGroup = groupIndex;
    saveBook(book);
    try {
      flushBookProgressState(true);
    } catch (error) {
      ambiguousGroups.delete(groupIndex);
      delete book.telegramChapterAudioInFlightGroup;
      book.telegramChapterAudioAmbiguousGroups = ambiguousGroups.size > 0 ? [...ambiguousGroups].sort((left, right) => left - right) : undefined;
      saveBook(book);
      try {
        flushBookProgressState(true);
      } catch (persistError) {
        logger.error("[BookMerge] Could not persist retry checkpoint after flush failure", persistError);
      }
      if (interruptedGroupBeforeRequest !== groupIndex) {
        throw new BookMergeError("failed", error instanceof Error ? error.message : "Could not checkpoint audio group");
      }
      failedBeforeSend = true;
      break;
    }
    const sendGroup = async (): Promise<void> => {
      if (media.length === 1) {
        const chapter = batch[0];
        const item = media[0];
        if (!chapter || !item) throw new BookMergeError("invalid", "Single chapter audio is missing");
        await api.sendAudio(book.chatId, new InputFile(item.record.fileId), {
          message_thread_id: book.threadId,
          title: truncateCodePoints(chapter.title, 64),
          performer: truncateCodePoints(book.title, 64),
          caption: t("book.album_caption", { title: book.title, part: groupIndex + 1 }),
        });
      } else {
        await api.sendMediaGroup(book.chatId, media.map(({ item }) => item), { message_thread_id: book.threadId });
      }
    };
    try {
      await sendGroup();
    } catch (error) {
      if (isDefiniteTelegramRejection(error)) {
        const explicitRetry = confirmedRetryGroups.has(groupIndex);
        if (explicitRetry) {
          ambiguousGroups.delete(groupIndex);
          delete book.telegramChapterAudioInFlightGroup;
        } else {
          delete book.telegramChapterAudioInFlightGroup;
          ambiguousGroups.delete(groupIndex);
        }
        book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
        book.telegramChapterAudioAmbiguousGroups = explicitRetry
          ? [...ambiguousGroups].sort((left, right) => left - right)
          : ambiguousGroups.size > 0 ? [...ambiguousGroups].sort((left, right) => left - right) : [];
        saveBook(book);
        try {
          flushBookProgressState(true);
        } catch (persistError) {
          book.telegramChapterAudioInFlightGroup = groupIndex;
          ambiguousGroups.add(groupIndex);
          book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
          saveBook(book);
          logger.error("[BookMerge] Could not persist rejected audio recovery checkpoint", persistError);
          throw new BookMergeError("ambiguous", persistError instanceof Error ? persistError.message : "Could not checkpoint rejected audio group");
        }
        failedGroup = groupIndex;
        break;
      }
      ambiguousGroups.add(groupIndex);
      book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
      book.telegramChapterAudioInFlightGroup = groupIndex;
      book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
      saveBook(book);
      try {
        flushBookProgressState(true);
      } catch (persistError) {
        logger.error("[BookMerge] Could not persist ambiguous audio group", persistError);
      }
      ambiguityDuringRun = true;
      break;
    }
    sentGroups.add(groupIndex);
    ambiguousGroups.delete(groupIndex);
    book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
    book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
    delete book.telegramChapterAudioInFlightGroup;
    saveBook(book);
    try {
      flushBookProgressState(true);
    } catch (error) {
      // The pre-request in-flight checkpoint remains durable; recovery treats it as ambiguous.
      sentGroups.delete(groupIndex);
      book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
      book.telegramChapterAudioInFlightGroup = groupIndex;
      ambiguousGroups.add(groupIndex);
      book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
      saveBook(book);
      try {
        flushBookProgressState(true);
      } catch (persistError) {
        logger.error("[BookMerge] Could not persist ambiguous sent audio checkpoint", persistError);
      }
      throw new BookMergeError("ambiguous", error instanceof Error ? error.message : "Could not checkpoint sent audio group");
    }
  }
  if (ambiguityDuringRun || blockedByOldAmbiguity) {
    throw new BookMergeError("ambiguous", "Some Telegram delivery outcomes are unknown");
  }
  if (failedBeforeSend) throw new BookMergeError("failed", "Could not checkpoint audio group");
  if (failedGroup !== undefined) {
    throw new BookMergeError("failed", "Telegram rejected audio group");
  }
}

function isDefiniteTelegramRejection(error: unknown): boolean {
  return error instanceof GrammyError;
}
