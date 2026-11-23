import { InputFile, InputMediaBuilder, type Context } from "grammy";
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
  if (book.telegramChapterAudioInFlightGroup !== undefined) {
    const interruptedGroup = book.telegramChapterAudioInFlightGroup;
    ambiguousGroups.add(interruptedGroup);
    book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
    saveBook(book);
    try {
      flushBookProgressState(true);
    } catch (error) {
      throw new BookMergeError("ambiguous", error instanceof Error ? error.message : "Could not checkpoint interrupted audio group");
    }
    delete book.telegramChapterAudioInFlightGroup;
    saveBook(book);
  }
  const confirmedRetryGroups = new Set(
    [...retryAmbiguousGroups].filter((groupIndex) => ambiguousGroups.has(groupIndex)),
  );
  for (const groupIndex of confirmedRetryGroups) {
    sentGroups.delete(groupIndex);
    book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
    ambiguousGroups.delete(groupIndex);
    book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
    saveBook(book);
    try {
      flushBookProgressState(true);
    } catch (error) {
      sentGroups.add(groupIndex);
      ambiguousGroups.add(groupIndex);
      book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
      book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
      saveBook(book);
      throw new BookMergeError("ambiguous", error instanceof Error ? error.message : "Could not checkpoint confirmed audio retry");
    }
  }
  let ambiguityEncountered = ambiguousGroups.size > 0;
  let ambiguityDuringRun = false;
  for (const [groupIndex, batch] of batches.entries()) {
    if (sentGroups.has(groupIndex)) continue;
    if (ambiguousGroups.has(groupIndex) && !retryAmbiguousGroups.has(groupIndex)) {
      ambiguityEncountered = true;
      continue;
    }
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
    ambiguousGroups.delete(groupIndex);
    book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
    book.telegramChapterAudioInFlightGroup = groupIndex;
    saveBook(book);
    try {
      flushBookProgressState(true);
    } catch (error) {
      delete book.telegramChapterAudioInFlightGroup;
      ambiguousGroups.delete(groupIndex);
      book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
      saveBook(book);
      throw new BookMergeError("failed", error instanceof Error ? error.message : "Could not checkpoint audio group");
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
        delete book.telegramChapterAudioInFlightGroup;
        ambiguousGroups.delete(groupIndex);
        book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
        saveBook(book);
        try {
          flushBookProgressState(true);
        } catch (persistError) {
          book.telegramChapterAudioInFlightGroup = groupIndex;
          ambiguousGroups.add(groupIndex);
          book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
          saveBook(book);
          throw new BookMergeError("ambiguous", persistError instanceof Error ? persistError.message : "Could not checkpoint rejected audio group");
        }
        throw new BookMergeError("failed", error instanceof Error ? error.message : "Telegram rejected audio group");
      }
      ambiguousGroups.add(groupIndex);
      book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
      delete book.telegramChapterAudioInFlightGroup;
      book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
      saveBook(book);
      try {
        flushBookProgressState(true);
      } catch (persistError) {
        logger.error("[BookMerge] Could not persist ambiguous audio group", persistError);
      }
      ambiguityEncountered = true;
      ambiguityDuringRun = true;
      continue;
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
      book.telegramChapterAudioInFlightGroup = groupIndex;
      ambiguousGroups.add(groupIndex);
      book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
      saveBook(book);
      throw new BookMergeError("ambiguous", error instanceof Error ? error.message : "Could not checkpoint sent audio group");
    }
  }
  if (ambiguityDuringRun || (ambiguityEncountered && batches.every((_, groupIndex) => sentGroups.has(groupIndex) || ambiguousGroups.has(groupIndex)))) {
    throw new BookMergeError("ambiguous", "Some Telegram delivery outcomes are unknown");
  }
}

function isDefiniteTelegramRejection(error: unknown): boolean {
  return error instanceof Error && "error_code" in error && typeof error.error_code === "number" && error.error_code >= 400;
}
