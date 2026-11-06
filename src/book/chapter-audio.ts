import fs from "node:fs/promises";
import path from "node:path";
import { logger } from "../utils/logger.js";
import { parseWavInfo, type WavInfo } from "./audio-join.js";
import {
  BookSynthesisError,
  checkAudioDuration,
  countMeaningfulChars,
} from "./synth-validate.js";
import { BOOK_AUDIO_SAMPLE_RATE, BOOK_CHARS_PER_SECOND } from "./types.js";

export const CHAPTER_SANITY_MIN_CHARS = 1500;
export const CHAPTER_SANITY_RATIO = 0.6;
const BYTES_PER_SAMPLE = 2;

export interface ReconciledChapterCache {
  readonly cachedWavs: readonly Buffer[];
  readonly firstMissingIndex: number;
}

export function subChunkWavPath(bookDir: string, chapterIndex: number, subIndex: number): string {
  return path.join(bookDir, "audio", `ch${chapterIndex}-sub${subIndex}.wav`);
}

/**
 * Validates a subchunk WAV buffer against format standards and expected text duration.
 * Throws BookSynthesisError if the audio is corrupt, invalid, or truncated.
 */
export function validateSubChunkWav(wav: Buffer, text: string): WavInfo {
  let info: WavInfo;
  try {
    info = parseWavInfo(wav);
  } catch (err) {
    throw new BookSynthesisError(
      `Invalid WAV audio: ${err instanceof Error ? err.message : String(err)}`,
      "INVALID_AUDIO",
      { text },
      err,
    );
  }

  if (info.dataLength <= 0) {
    throw new BookSynthesisError("Empty audio: 0-byte PCM data", "INVALID_AUDIO", { text });
  }

  if (
    info.sampleRate !== BOOK_AUDIO_SAMPLE_RATE ||
    info.channels !== 1 ||
    info.bitsPerSample !== 16
  ) {
    throw new BookSynthesisError(
      `Unexpected WAV format: rate=${info.sampleRate}, ch=${info.channels}, bits=${info.bitsPerSample}`,
      "INVALID_AUDIO",
      { text },
    );
  }

  checkAudioDuration(info, text, BOOK_CHARS_PER_SECOND);
  return info;
}

/**
 * Returns a previously persisted sub-chunk WAV matching text, or null when missing/invalid.
 * Corrupt or invalid files are deleted from disk to force re-synthesis.
 */
export async function readCachedSubChunk(filePath: string, text: string): Promise<Buffer | null> {
  try {
    const wav = await fs.readFile(filePath);
    validateSubChunkWav(wav, text);
    return wav;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      logger.warn(`[BookAudio] Ignoring invalid cached sub-chunk ${filePath}`, err);
      await fs.rm(filePath, { force: true }).catch(() => undefined);
    }
    return null;
  }
}

/**
 * Reconciles contiguous valid cached WAV files on disk and identifies the first missing/invalid index.
 */
export async function reconcileChapterCache(
  bookDir: string,
  chapterIndex: number,
  subChunks: readonly string[],
): Promise<ReconciledChapterCache> {
  const cachedWavs: Buffer[] = [];
  let firstMissingIndex = subChunks.length;

  for (let i = 0; i < subChunks.length; i++) {
    const wavPath = subChunkWavPath(bookDir, chapterIndex, i);
    const text = subChunks[i] ?? "";
    const cached = await readCachedSubChunk(wavPath, text);

    if (cached && i === cachedWavs.length) {
      cachedWavs.push(cached);
    } else if (firstMissingIndex === subChunks.length) {
      firstMissingIndex = i;
    }
  }

  return { cachedWavs, firstMissingIndex };
}

export async function writeSubChunkWav(filePath: string, wav: Buffer): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  await fs.writeFile(tmpPath, wav);
  await fs.rename(tmpPath, filePath);
}

export function pcmDurationSec(pcm: Buffer): number {
  return pcm.length / (BOOK_AUDIO_SAMPLE_RATE * BYTES_PER_SAMPLE);
}

/**
 * Rejects a whole chapter whose audio is far shorter than its text implies, so a
 * silently truncated chapter is never marked done. Short chapters are not checked.
 */
export function assertChapterDuration(durationSec: number, text: string): void {
  const meaningful = countMeaningfulChars(text);
  if (meaningful < CHAPTER_SANITY_MIN_CHARS) return;
  const minSec = (meaningful / BOOK_CHARS_PER_SECOND) * CHAPTER_SANITY_RATIO;
  if (durationSec < minSec) {
    throw new BookSynthesisError(
      `Chapter audio too short: got ${durationSec.toFixed(1)}s, expected >= ${minSec.toFixed(1)}s`,
      "TRUNCATED",
    );
  }
}

/** Removes the persisted sub-chunk WAVs of a book so the next attempt synthesizes again. */
export async function discardChapterAudio(bookDir: string): Promise<void> {
  await fs.rm(path.join(bookDir, "audio"), { recursive: true, force: true });
}
