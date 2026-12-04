import { GrammyError, InlineKeyboard, InputFile, InputMediaBuilder, type Context } from "grammy";
import fs from "node:fs/promises";
import path from "node:path";
import { BOOK_CALLBACK_PREFIX, BOOK_AUDIO_SAMPLE_RATE } from "./types.js";
import { type StoredBookState } from "./progress.js";
import { BookSynthesisError } from "./synth-validate.js";
import { AudioTooLargeError, concatWavToPcm, encodePcmToOgg } from "./audio-join.js";
import { isValidOggAudio, pcmDurationSec } from "./chapter-audio.js";
import { BookMergeError, getChapterAlbumMedia } from "./telegram-audio-merge.js";
import type { TelegramAudioRecord } from "./telegram-audio-records.js";
import {
  formatChapterAudioFileName,
  normalizeTitle,
  sendAudioFileWithRetry,
  truncateCodePoints,
} from "./text-utils.js";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";
import { formatDuration } from "./text-utils.js";
import { flushBookProgressState, saveBook } from "./progress.js";
import type { TelegramChapterAudioState } from "./types.js";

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
  await sendChapterAudio(api, book, chapterIndex, {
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
    isFullChapter: false,
  });
}

export async function sendSavedFullChapter(
  api: Context["api"],
  book: StoredBookState,
  chapterIndex: number,
  chapterTitle: string,
  ogg: Buffer,
  durationSec: number,
): Promise<void> {
  await sendChapterAudio(api, book, chapterIndex, {
    name: `${chapterTitle} (full)`,
    fileName: formatChapterAudioFileName({ chapterNumber: chapterIndex + 1, chapterTitle, bookTitle: book.title }),
    ogg,
    durationSec,
    rawCaption: t("book.full_caption", { chapter: chapterTitle, duration: formatDuration(durationSec) }),
    isFullChapter: true,
  });
}

export async function sendFullChapter(
  api: Context["api"],
  book: StoredBookState,
  chapterIndex: number,
  chapterTitle: string,
  pcm: Buffer,
  savedPath?: string,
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
  if (savedPath) {
    if (!(await isValidOggAudio(ogg))) throw new BookSynthesisError("Encoded chapter OGG is invalid", "INVALID_AUDIO");
    await fs.mkdir(path.dirname(savedPath), { recursive: true });
    const tempPath = `${savedPath}.${process.pid}.tmp`;
    await fs.writeFile(tempPath, ogg);
    await fs.rename(tempPath, savedPath);
  }
  const caption = t("book.full_caption", {
    chapter: chapterTitle,
    duration: formatDuration(durationSec),
  });
  await sendChapterAudio(api, book, chapterIndex, {
    name: `${chapterTitle} (full)`,
    fileName: formatChapterAudioFileName({ chapterNumber: chapterIndex + 1, chapterTitle, bookTitle: book.title }),
    ogg,
    durationSec,
    rawCaption: caption,
    isFullChapter: true,
  });
}

/** Telegram HTTP statuses that mean the request was not accepted (400/413 invalid, 429 rate limited). */
const TELEGRAM_NOT_ACCEPTED_STATUSES = new Set([400, 413, 429]);

function toFinalAlbumSendError(err: unknown): BookSynthesisError {
  if (err instanceof GrammyError && TELEGRAM_NOT_ACCEPTED_STATUSES.has(err.error_code)) {
    return new BookSynthesisError("Telegram rejected final album group", "ALBUM_GROUP_REJECTED", undefined, err);
  }
  return new BookSynthesisError("Telegram final album send failed", "TELEGRAM_SEND", undefined, err);
}

async function resolveFinalAlbumMedia(
  book: StoredBookState,
  chapter: { readonly index: number; readonly title: string },
  records: ReadonlyMap<number, TelegramAudioRecord>,
): Promise<string | InputFile> {
  try {
    return await getChapterAlbumMedia(book, chapter, records.get(chapter.index));
  } catch (error) {
    if (error instanceof BookMergeError && error.kind === "invalid") {
      throw new BookSynthesisError(error.message, "INVALID_AUDIO", undefined, error);
    }
    throw error;
  }
}

export async function sendFinalAlbumGroup(
  api: Context["api"],
  book: StoredBookState,
  chapters: readonly { readonly index: number; readonly title: string; readonly durationSec: number }[],
  groupIndex: number,
): Promise<void> {
  const records = new Map((book.telegramChapterAudio ?? []).map((record) => [record.chapterIndex, record]));
  if (chapters.length === 1) {
    const [chapter] = chapters;
    if (!chapter) throw new BookSynthesisError("Final album chapter missing", "INVALID_AUDIO");
    const media = await resolveFinalAlbumMedia(book, chapter, records);
    try {
      await sendAudioFileWithRetry(api, book.chatId, media, {
        message_thread_id: book.threadId,
        title: truncateCodePoints(normalizeTitle(chapter.title), 64),
        performer: truncateCodePoints(book.title, 64),
        caption: t("book.album_caption", { title: book.title, part: groupIndex + 1 }),
        duration: Math.round(chapter.durationSec),
      });
    } catch (err) {
      logger.error("[BookDelivery] Failed to send final audiobook album group", err);
      throw toFinalAlbumSendError(err);
    }
    return;
  }
  if (chapters.length > 10 || chapters.length < 2) {
    throw new BookSynthesisError("Final album group size is invalid", "INVALID_AUDIO");
  }
  const media = [];
  for (const [position, chapter] of chapters.entries()) {
    media.push(InputMediaBuilder.audio(await resolveFinalAlbumMedia(book, chapter, records), {
      title: truncateCodePoints(normalizeTitle(chapter.title), 64),
      performer: truncateCodePoints(book.title, 64),
      ...(position === 0 ? { caption: t("book.album_caption", { title: book.title, part: groupIndex + 1 }) } : {}),
      duration: Math.round(chapter.durationSec),
    }));
  }
  try {
    await api.sendMediaGroup(book.chatId, media, { message_thread_id: book.threadId });
  } catch (err) {
    logger.error("[BookDelivery] Failed to send final audiobook album group", err);
    throw toFinalAlbumSendError(err);
  }
}

export async function sendTranslatedAlbumGroup(
  api: Context["api"],
  book: StoredBookState,
  chapterIndexes: readonly number[],
  groupIndex: number,
): Promise<void> {
  if (chapterIndexes.length === 0 || chapterIndexes.length > 10) throw new BookSynthesisError("Translated album group size is invalid", "INVALID_AUDIO");
  const chapters = chapterIndexes.map((index) => book.chapters[index]);
  if (chapters.some((chapter) => !chapter)) throw new BookSynthesisError("Translated album chapter missing", "INVALID_AUDIO");
  const entries = await Promise.all(chapters.map(async (chapter) => {
    const translated = book.translatedChapters?.[chapter.index];
    if (!translated?.audioPath) throw new BookSynthesisError("Translated chapter audio missing", "INVALID_AUDIO");
    const ogg = await fs.readFile(translated.audioPath);
    if (!(await isValidOggAudio(ogg))) throw new BookSynthesisError("Saved translated chapter OGG is invalid", "INVALID_AUDIO");
    return { chapter, translated, ogg };
  }));
  const sendGroup = async (): Promise<void> => {
  if (entries.length === 1) {
    const entry = entries[0];
    if (!entry) throw new BookSynthesisError("Translated album chapter missing", "INVALID_AUDIO");
    await sendAudioFileWithRetry(api, book.chatId, new InputFile(entry.ogg, formatChapterAudioFileName({
      chapterNumber: entry.chapter.index + 1,
      chapterTitle: entry.chapter.title,
      bookTitle: book.title,
    })), {
      message_thread_id: book.threadId,
      title: truncateCodePoints(`${entry.chapter.title} (Russian)`, 64),
      performer: truncateCodePoints(book.title, 64),
      caption: t("book.translation.album_caption", { title: book.title, part: groupIndex + 1 }),
      duration: Math.round(entry.translated.durationSec ?? 0),
    });
    return;
  }
  const media = entries.map(({ chapter, translated, ogg }, index) => InputMediaBuilder.audio(
    new InputFile(ogg, formatChapterAudioFileName({ chapterNumber: chapter.index + 1, chapterTitle: chapter.title, bookTitle: book.title })),
    {
      title: truncateCodePoints(`${chapter.title} (Russian)`, 64),
      performer: truncateCodePoints(book.title, 64),
      duration: Math.round(translated.durationSec ?? 0),
      ...(index === 0 ? { caption: t("book.translation.album_caption", { title: book.title, part: groupIndex + 1 }) } : {}),
    },
  ));
  await api.sendMediaGroup(book.chatId, media, { message_thread_id: book.threadId });
  };
  await sendGroup();
}

type ChapterAudio = {
  readonly name: string;
  readonly fileName: string;
  readonly ogg: Buffer;
  readonly durationSec: number;
  readonly rawCaption: string;
  readonly isFullChapter: boolean;
};

function markChapterAudioIncomplete(book: StoredBookState, chapterIndex: number): void {
  const registry: Record<number, TelegramChapterAudioState> = { ...(book.telegramChapterAudioState ?? {}) };
  registry[chapterIndex] = { complete: false };
  book.telegramChapterAudioState = registry;
  book.telegramChapterAudio = (book.telegramChapterAudio ?? []).filter((record) => record.chapterIndex !== chapterIndex);
  saveBook(book);
  flushBookProgressState();
}

async function sendChapterAudio(
  api: Context["api"],
  book: StoredBookState,
  chapterIndex: number,
  audio: ChapterAudio,
): Promise<void> {
  try {
    const replyMarkup = audio.isFullChapter
      ? new InlineKeyboard().text(
          t("book.translation.translate_chapter", { chapter: chapterIndex + 1 }),
          `${BOOK_CALLBACK_PREFIX}${book.id}:translate_chapter:${chapterIndex}`,
        )
      : undefined;
    const sent = await sendAudioFileWithRetry(api, book.chatId, new InputFile(audio.ogg, audio.fileName), {
      message_thread_id: book.threadId,
      title: truncateCodePoints(audio.name, 64),
      performer: truncateCodePoints(book.title, 64),
      caption: truncateCodePoints(audio.rawCaption, 1024, "…"),
      duration: Math.round(audio.durationSec),
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
    if (!Number.isSafeInteger(sent.message_id) || typeof sent.audio?.file_id !== "string") {
      logger.warn(`[BookDelivery] Telegram response omitted audio metadata for "${audio.name}"`);
    }
    if (!audio.isFullChapter) {
      if (book.telegramChapterAudioState?.[chapterIndex]?.complete) return;
      markChapterAudioIncomplete(book, chapterIndex);
      return;
    }
    book.chapterAudioMessageIds = {
      ...(book.chapterAudioMessageIds ?? {}),
      [chapterIndex]: sent.message_id,
    };
    book.telegramChapterAudio = [
      ...(book.telegramChapterAudio ?? []).filter((item) => item.chapterIndex !== chapterIndex),
      { chapterIndex, messageId: sent.message_id, ...(typeof sent.audio?.file_id === "string" ? { fileId: sent.audio.file_id } : {}) },
    ].sort((left, right) => left.chapterIndex - right.chapterIndex);
    const registry: Record<number, TelegramChapterAudioState> = { ...(book.telegramChapterAudioState ?? {}) };
    registry[chapterIndex] = { complete: true, messageId: sent.message_id, ...(typeof sent.audio?.file_id === "string" ? { fileId: sent.audio.file_id } : {}) };
    book.telegramChapterAudioState = registry;
    try {
      saveBook(book);
      flushBookProgressState(true);
    } catch (persistError) {
      logger.error("[BookDelivery] Chapter audio was sent but delivery metadata could not be persisted; keeping success state in memory to avoid same-process resend", persistError);
      return;
    }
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
