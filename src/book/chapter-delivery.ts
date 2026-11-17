import fs from "node:fs/promises";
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
  fullChapterOggPath,
  isValidOggAudio,
  pcmDurationSec,
  reconcileChapterCache,
  subChunkWavPath,
  validateSubChunkWav,
  writeSubChunkWav,
} from "./chapter-audio.js";
import { createStatusReporter, sendFullChapter, sendPart, sendSavedFullChapter } from "./chapter-send.js";
import { normalizeTitle } from "./text-utils.js";
import { formatBookProgressLabel } from "./progress-label.js";
import { sanitizeMarkdownForTts } from "../bot/utils/tts-markdown-sanitizer.js";

const PART_SILENCE_MS = 400;

export interface ChapterDeliveryOptions {
  readonly chapterIndex: number;
  readonly text: string;
  readonly signal: AbortSignal;
}

interface ChapterContext {
  readonly book: StoredBookState;
  readonly bookDir: string;
  readonly chapterIndex: number;
}

interface SubChunkTarget {
  readonly index: number;
  readonly text: string;
}

/**
 * Synthesizes one chapter sub-chunk by sub-chunk. Reconciles existing cached WAVs upfront,
 * resumes synthesis at the first missing/invalid chunk, verifies all subchunks prior to merging,
 * and delivers the chapter parts and full audio according to settings.
 */
export async function deliverChapter(
  api: Context["api"],
  book: StoredBookState,
  options: ChapterDeliveryOptions,
): Promise<void> {
  const { chapterIndex, text, signal } = options;

  const chapter = book.chapters[chapterIndex];
  if (!chapter) {
    throw new BookSynthesisError(`Chapter ${chapterIndex} not found in book`, "INVALID_AUDIO");
  }
  const chapterTitle = normalizeTitle(chapter.title);
  const spokenText = book.format === "markdown" ? sanitizeMarkdownForTts(text) : text;
  const subChunks = splitIntoSubchunks(spokenText.trim());
  if (subChunks.length === 0) {
    throw new BookSynthesisError("No subchunks produced from text", "INVALID_AUDIO");
  }

  const bookDir = getBookDataDir(book.id);
  const progress = resolveProgress(book, chapterIndex, subChunks.length);

  // Heal legacy in-flight books where intermediate parts were sent but the flag was undefined
  if (book.sendIntermediateParts === undefined && progress.sentParts > 0) {
    book.sendIntermediateParts = true;
    saveBook(book);
  }

  const { cachedWavs, firstMissingIndex } = await reconcileChapterCache(
    bookDir,
    chapterIndex,
    subChunks,
  );

  // Sent parts must not exceed the total subchunk count
  if (progress.sentParts > subChunks.length) {
    progress.sentParts = subChunks.length;
    saveBook(book);
  }

  // Deliver any unsent valid cached parts if intermediate sending is active
  if (book.sendIntermediateParts) {
    for (let j = progress.sentParts; j < cachedWavs.length; j++) {
      const cachedWav = cachedWavs[j];
      if (cachedWav) {
        await sendPart(api, book, chapterIndex, chapterTitle, j, subChunks.length, cachedWav);
        progress.sentParts = j + 1;
        saveBook(book);
      }
    }
  }

  const status = createStatusReporter(api, book);
  const wavs: Buffer[] = [...cachedWavs];

  try {
    const chapterCtx: ChapterContext = { book, bookDir, chapterIndex };
    for (let i = firstMissingIndex; i < subChunks.length; i++) {
      if (signal.aborted) throw new BookSynthesisError("Synthesis aborted", "ABORTED");

      const subChunkText = subChunks[i] ?? "";
      const wav = await synthesizeAndSave(chapterCtx, { index: i, text: subChunkText }, signal);
      wavs.push(wav);

      if (book.sendIntermediateParts && i >= progress.sentParts) {
        await sendPart(api, book, chapterIndex, chapterTitle, i, subChunks.length, wav);
        progress.sentParts = i + 1;
        saveBook(book);
      }

      await status.update(
        formatBookProgressLabel({
          current: chapterIndex + 1,
          total: book.chapters.length,
          title: chapter.title,
          done: i + 1,
          subChunks: subChunks.length,
        }),
      );
    }

    // Pre-merge integrity validation: verify every single subchunk is present and valid
    if (wavs.length !== subChunks.length) {
      throw new BookSynthesisError(
        `Incomplete subchunks for chapter ${chapterIndex}: got ${wavs.length}, expected ${subChunks.length}`,
        "INVALID_AUDIO",
      );
    }
    for (let i = 0; i < subChunks.length; i++) {
      const w = wavs[i];
      const txt = subChunks[i];
      if (!w || !txt) {
        throw new BookSynthesisError(
          `Missing subchunk ${i} for chapter ${chapterIndex}`,
          "INVALID_AUDIO",
        );
      }
      validateSubChunkWav(w, txt);
    }

    const pcm = concatWavToPcm(wavs, PART_SILENCE_MS);
    assertChapterDuration(pcmDurationSec(pcm), spokenText);

    const fullOggPath = fullChapterOggPath(bookDir, chapterIndex);
    const saved = await readValidFullOgg(fullOggPath);
    if (saved) {
      if (!progress.fullSent) {
        await sendSavedFullChapter(api, book, chapterIndex, chapterTitle, saved, pcmDurationSec(pcm));
        progress.fullSent = true;
        saveBook(book);
      }
    } else {
      await sendFullChapter(api, book, chapterIndex, chapterTitle, pcm, fullOggPath);
      progress.fullSent = true;
      saveBook(book);
    }
  } catch (err) {
    // Only wipe WAVs if the overall merged audio is truncated; valid individual pieces stay
    if (err instanceof BookSynthesisError && err.code === "TRUNCATED") {
      await discardChapterAudio(bookDir);
    }
    throw err;
  } finally {
    await status.clear();
  }

  if (book.finalAlbumComplete) await discardChapterAudio(bookDir);
  delete book.chapterProgress;
  saveBook(book);
}


async function readValidFullOgg(fullOggPath: string): Promise<Buffer | null> {
  try {
    const ogg = await fs.readFile(fullOggPath);
    return await isValidOggAudio(ogg) ? ogg : null;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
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

async function synthesizeAndSave(
  ctx: ChapterContext,
  target: SubChunkTarget,
  signal: AbortSignal,
): Promise<Buffer> {
  const result = await synthesizeSubChunk(target.text, {
    model: ctx.book.voice?.model ?? "gemini-3.8-flash-tts",
    voice: ctx.book.voice?.voice ?? "Kore",
    signal,
    keyId: ctx.book.geminiKeyId,
  });
  const wavPath = subChunkWavPath(ctx.bookDir, ctx.chapterIndex, target.index);
  await writeSubChunkWav(wavPath, result.wav);
  return result.wav;
}
