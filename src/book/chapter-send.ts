import { InlineKeyboard, InputFile, type Context } from "grammy";
import { BOOK_CALLBACK_PREFIX, BOOK_AUDIO_SAMPLE_RATE } from "./types.js";
import type { StoredBookState } from "./progress.js";
import { BookSynthesisError } from "./synth-validate.js";
import { AudioTooLargeError, concatWavToPcm, encodePcmToOgg } from "./audio-join.js";
import { pcmDurationSec } from "./chapter-audio.js";
import {
  formatDuration,
  formatChapterAudioFileName,
  sendAudioFileWithRetry,
  truncateCodePoints,
} from "./text-utils.js";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";

const STATUS_THROTTLE_MS = 3_000;

export async function sendPart(
  api: Context["api"],
  book: StoredBookState,
  chapterIndex: number,
  chapterTitle: string,
  partIndex: number,
  partTotal: number,
  wav: Buffer,
): Promise<void> {
  const pcm = concatWavToPcm([wav], 0);
  const durationSec = pcmDurationSec(pcm);
  const ogg = await encodePcmToOgg(pcm, BOOK_AUDIO_SAMPLE_RATE);
  const caption = t("book.part_caption", {
    chapter: chapterTitle,
    part: partIndex + 1,
    total: partTotal,
    duration: formatDuration(durationSec),
  });
  const name = `${chapterTitle} (${partIndex + 1}/${partTotal})`;
  await sendChapterAudio(api, book, {
    name,
    fileName: formatChapterAudioFileName({
      chapterNumber: chapterIndex + 1,
      chapterTitle,
      bookTitle: book.title,
      part: { label: t("book.part_file_label"), number: partIndex + 1 },
    }),
    ogg,
    durationSec,
    rawCaption: caption,
  });
}

export async function sendFullChapter(
  api: Context["api"],
  book: StoredBookState,
  chapterIndex: number,
  chapterTitle: string,
  pcm: Buffer,
): Promise<void> {
  const durationSec = pcmDurationSec(pcm);
  let ogg: Buffer;
  try {
    ogg = await encodePcmToOgg(pcm, BOOK_AUDIO_SAMPLE_RATE);
  } catch (err) {
    if (!(err instanceof AudioTooLargeError)) throw err;
    logger.warn(`[BookDelivery] Full chapter "${chapterTitle}" exceeds 50 MB; parts were sent instead`);
    await api.sendMessage(book.chatId, t("book.status.full_too_large", { title: chapterTitle }), {
      message_thread_id: book.threadId,
    });
    return;
  }
  const caption = t("book.full_caption", {
    chapter: chapterTitle,
    duration: formatDuration(durationSec),
  });
  await sendChapterAudio(api, book, {
    name: `${chapterTitle} (full)`,
    fileName: formatChapterAudioFileName({ chapterNumber: chapterIndex + 1, chapterTitle, bookTitle: book.title }),
    ogg,
    durationSec,
    rawCaption: caption,
  });
}

type ChapterAudio = {
  readonly name: string;
  readonly fileName: string;
  readonly ogg: Buffer;
  readonly durationSec: number;
  readonly rawCaption: string;
};

async function sendChapterAudio(
  api: Context["api"],
  book: StoredBookState,
  audio: ChapterAudio,
): Promise<void> {
  try {
    await sendAudioFileWithRetry(api, book.chatId, new InputFile(audio.ogg, audio.fileName), {
      message_thread_id: book.threadId,
      title: truncateCodePoints(audio.name, 64),
      performer: truncateCodePoints(book.title, 64),
      caption: truncateCodePoints(audio.rawCaption, 1024, "…"),
      duration: Math.round(audio.durationSec),
    });
  } catch (err) {
    logger.error(`[BookDelivery] Failed to send "${audio.name}"`, err);
    throw new BookSynthesisError(`Telegram send failed for "${audio.name}"`, "TELEGRAM_SEND", undefined, err);
  }
}

export function createStatusReporter(api: Context["api"], book: StoredBookState) {
  const stopKb = new InlineKeyboard().text(t("book.button.stop"), `${BOOK_CALLBACK_PREFIX}${book.id}:stop`);
  let messageId: number | undefined;
  let lastEdit = 0;

  return {
    async update(text: string): Promise<void> {
      const now = Date.now();
      if (now - lastEdit < STATUS_THROTTLE_MS) return;
      lastEdit = now;
      if (messageId === undefined) {
        const sent = await api
          .sendMessage(book.chatId, text, { message_thread_id: book.threadId, reply_markup: stopKb })
          .catch(() => undefined);
        messageId = sent?.message_id;
        return;
      }
      await api
        .editMessageText(book.chatId, messageId, text, { reply_markup: stopKb })
        .catch((err: unknown) => logger.debug("[BookDelivery] Status edit skipped", err));
    },
    async clear(): Promise<void> {
      if (messageId === undefined) return;
      await api.deleteMessage(book.chatId, messageId).catch(() => {});
      messageId = undefined;
    },
  };
}
