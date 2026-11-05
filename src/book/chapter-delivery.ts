import type { Context } from "grammy";
import type { BookChapterProgress } from "./types.js";
import { getBookDataDir, saveBook, type StoredBookState } from "./progress.js";
import { splitIntoSubchunks } from "./chunk.js";
import { synthesizeSubChunk } from "./synthesize.js";
import { BookSynthesisError } from "./synth-validate.js";
import { concatWavToPcm } from "./audio-join.js";
import {
  assertChapterDuration,
  discardChapterAudio,
  pcmDurationSec,
  readCachedSubChunk,
  subChunkWavPath,
  writeSubChunkWav,
} from "./chapter-audio.js";
import { createStatusReporter, sendFullChapter, sendPart } from "./chapter-send.js";
import { normalizeTitle } from "./text-utils.js";
import { t } from "../i18n/index.js";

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
