import { InputFile, InputMediaBuilder, type Context } from "grammy";
import { t } from "../i18n/index.js";
import { flushBookProgressState, saveBook, type StoredBookState } from "./progress.js";
import { validateTelegramAudioRecords } from "./telegram-audio-records.js";
import { buildAlbumBatches } from "./final-album.js";
import { truncateCodePoints } from "./text-utils.js";

export class BookMergeError extends Error {
  constructor(readonly kind: "invalid" | "too_large" | "ambiguous", message: string) {
    super(message);
    this.name = "BookMergeError";
  }
}

export async function mergeDeliveredBookAudio(api: Context["api"], book: StoredBookState): Promise<void> {
  const records = validateTelegramAudioRecords(book.telegramChapterAudio, book.telegramChapterAudioState, book.chapters.length);
  if (!records || book.chapters.some((chapter, index) => chapter.index !== index)) {
    throw new BookMergeError("invalid", "Chapter audio records are incomplete");
  }
  if (book.telegramChapterAudioDeliveryAmbiguous) {
    throw new BookMergeError("ambiguous", "Previous Telegram delivery outcome is unknown");
  }

  const batches = buildAlbumBatches(book.chapters);
  const sentGroups = new Set(book.telegramChapterAudioSentGroups ?? []);
  for (const [groupIndex, batch] of batches.entries()) {
    if (sentGroups.has(groupIndex)) continue;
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
    book.telegramChapterAudioDeliveryAmbiguous = true;
    saveBook(book);
    flushBookProgressState(true);
    try {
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
    } catch (error) {
      book.telegramChapterAudioDeliveryAmbiguous = true;
      saveBook(book);
      flushBookProgressState(true);
      throw new BookMergeError("ambiguous", error instanceof Error ? error.name : "Telegram upload outcome is unknown");
    }
    sentGroups.add(groupIndex);
    book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
    book.telegramChapterAudioDeliveryAmbiguous = false;
    saveBook(book);
    flushBookProgressState(true);
  }
}
