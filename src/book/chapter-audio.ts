import fs from "node:fs/promises";
import path from "node:path";
import { logger } from "../utils/logger.js";
import { parseWavInfo } from "./audio-join.js";
import { BookSynthesisError, countMeaningfulChars } from "./synth-validate.js";
import { BOOK_AUDIO_SAMPLE_RATE, BOOK_CHARS_PER_SECOND } from "./types.js";

export const CHAPTER_SANITY_MIN_CHARS = 1500;
export const CHAPTER_SANITY_RATIO = 0.6;
const BYTES_PER_SAMPLE = 2;

export function subChunkWavPath(bookDir: string, chapterIndex: number, subIndex: number): string {
  return path.join(bookDir, "audio", `ch${chapterIndex}-sub${subIndex}.wav`);
}

/** Returns a previously persisted sub-chunk WAV, or null when it is missing or unreadable. */
export async function readCachedSubChunk(filePath: string): Promise<Buffer | null> {
  try {
    const wav = await fs.readFile(filePath);
    parseWavInfo(wav);
    return wav;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      logger.warn(`[BookAudio] Ignoring unreadable cached sub-chunk ${filePath}`, err);
    }
    return null;
  }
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
