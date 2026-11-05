import { InlineKeyboard, InputFile, type Context } from "grammy";
import { BOOK_CALLBACK_PREFIX, BOOK_AUDIO_SAMPLE_RATE, type BookChapterProgress } from "./types.js";
import { getBookDataDir, saveBook, type StoredBookState } from "./progress.js";
import { splitIntoSubchunks } from "./chunk.js";
import { synthesizeSubChunk } from "./synthesize.js";
import { BookSynthesisError } from "./synth-validate.js";
import { AudioTooLargeError, concatWavToPcm, encodePcmToOgg } from "./audio-join.js";
import {
  assertChapterDuration,
  discardChapterAudio,
  pcmDurationSec,
  readCachedSubChunk,
  subChunkWavPath,
  writeSubChunkWav,
} from "./chapter-audio.js";
import {
  formatDuration,
  formatChapterAudioFileName,
  normalizeTitle,
  sendAudioFileWithRetry,
  truncateCodePoints,
} from "./text-utils.js";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";

const STATUS_THROTTLE_MS = 3_000;
const PART_SILENCE_MS = 400;

/**
 * Synthesizes one chapter sub-chunk by sub-chunk. Each WAV is persisted so a
 * restart resumes where it stopped, every part is sent once as it completes, and
 * the whole chapter is sent once at the end. Throws if the chapter audio is too
 * short for its text, so the flow can mark the chapter failed.
 */
export async function deliverChapter(
  api: Context["api"],
  book: StoredBookState,
  chapterIndex: number,
  text: string,
  signal: AbortSignal,
): Promise<void> {
  const chapter = book.chapters[chapterIndex];
  const chapterTitle = normalizeTitle(chapter.title);
  const subChunks = splitIntoSubchunks(text.trim());
  if (subChunks.length === 0) {
    throw new BookSynthesisError("No subchunks produced from text", "INVALID_AUDIO");
  }

  const bookDir = getBookDataDir(book.id);
  const progress = resolveProgress(book, chapterIndex, subChunks.length);
  const status = createStatusReporter(api, book);
  const wavs: Buffer[] = [];

  try {
    for (let i = 0; i < subChunks.length; i++) {
      if (signal.aborted) throw new BookSynthesisError("Synthesis aborted", "ABORTED");

      const wav = await loadOrSynthesize(book, bookDir, chapterIndex, i, subChunks[i], signal);
      wavs.push(wav);

      if (book.sendIntermediateParts && i >= progress.sentParts) {
        await sendPart(api, book, chapterIndex, chapterTitle, i, subChunks.length, wav);
        progress.sentParts = i + 1;
        saveBook(book);
      }

      await status.update(
        t("book.status.progress", {
          current: chapterIndex + 1,
          total: book.chapters.length,
          title: chapter.title,
          done: i + 1,
          subChunks: subChunks.length,
        }),
      );
    }

    const pcm = concatWavToPcm(wavs, PART_SILENCE_MS);
    assertChapterDuration(pcmDurationSec(pcm), text);

    if (!progress.fullSent) {
      await sendFullChapter(api, book, chapterIndex, chapterTitle, pcm);
      progress.fullSent = true;
      saveBook(book);
    }
  } catch (err) {
    // Sent parts stay recorded so a retry skips them; only the WAVs are re-synthesized.
    if (err instanceof BookSynthesisError && err.code === "TRUNCATED") {
      await discardChapterAudio(bookDir);
    }
    throw err;
  } finally {
    await status.clear();
  }

  await discardChapterAudio(bookDir);
  delete book.chapterProgress;
  saveBook(book);
}

/** Keeps progress only for the same chapter and split; otherwise starts over. */
function resolveProgress(
  book: StoredBookState,
  chapterIndex: number,
  subChunkCount: number,
): BookChapterProgress {
  const existing = book.chapterProgress;
  if (existing && existing.chapterIndex === chapterIndex && existing.subChunkCount === subChunkCount) {
    return existing;
  }
  const fresh: BookChapterProgress = { chapterIndex, subChunkCount, sentParts: 0, fullSent: false };
  book.chapterProgress = fresh;
  return fresh;
}

async function loadOrSynthesize(
  book: StoredBookState,
  bookDir: string,
  chapterIndex: number,
  subIndex: number,
  text: string,
  signal: AbortSignal,
): Promise<Buffer> {
  const wavPath = subChunkWavPath(bookDir, chapterIndex, subIndex);
  const cached = await readCachedSubChunk(wavPath);
  if (cached) return cached;

  const result = await synthesizeSubChunk(text, {
    model: book.voice?.model ?? "gemini-3.8-flash-tts",
    voice: book.voice?.voice ?? "Kore",
    signal,
    keyId: book.geminiKeyId,
  });
  await writeSubChunkWav(wavPath, result.wav);
  return result.wav;
}

async function sendPart(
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

async function sendFullChapter(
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

function createStatusReporter(api: Context["api"], book: StoredBookState) {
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
