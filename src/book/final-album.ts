import type { BookState } from "./types.js";
import { isValidOggAudio } from "./chapter-audio.js";
import { BookSynthesisError } from "./synth-validate.js";

export interface AlbumChapter {
  readonly index: number;
  readonly status: BookState["chapters"][number]["status"];
  readonly ogg: Buffer;
}

export interface AlbumChapterMeta {
  readonly index: number;
  readonly title: string;
  readonly charCount: number;
  readonly status: BookState["chapters"][number]["status"];
}

export function validateAlbumMetadata(chapters: readonly AlbumChapterMeta[], expectedCount: number): readonly AlbumChapterMeta[] {
  if (chapters.length !== expectedCount || expectedCount === 0) {
      throw new BookSynthesisError("Whole-book chapter count mismatch", "INVALID_AUDIO");
  }
  const ordered = [...chapters].sort((left, right) => left.index - right.index);
  for (const [index, chapter] of ordered.entries()) {
    if (chapter.index !== index || chapter.status !== "done") {
      throw new BookSynthesisError("Whole-book chapter status check failed", "INVALID_AUDIO");
    }
  }
  return ordered;
}

export async function validateAlbumChapters(
  chapters: readonly AlbumChapter[],
  expectedCount: number,
): Promise<readonly AlbumChapter[]> {
  if (chapters.length !== expectedCount || expectedCount === 0) {
    throw new BookSynthesisError("Whole-book chapter count mismatch", "INVALID_AUDIO");
  }
  const ordered = [...chapters].sort((left, right) => left.index - right.index);
  for (const [index, chapter] of ordered.entries()) {
    if (
      chapter.index !== index ||
      chapter.status !== "done"
    ) {
      throw new BookSynthesisError("Whole-book audio integrity check failed", "INVALID_AUDIO");
    }
    if (!(await isValidOggAudio(chapter.ogg))) {
      throw new BookSynthesisError("Whole-book audio integrity check failed", "INVALID_AUDIO");
    }
  }
  return ordered;
}

export const ALBUM_PART_MAX_ITEMS = 10;
export const ALBUM_PART_MAX_BYTES = 45_000_000;

/** Splits a batch into contiguous sends of 2–10 items whose uploaded bytes stay under the cap; returns part lengths. */
export function splitAlbumParts(sizes: readonly number[]): number[] {
  const count = sizes.length;
  const fewestParts = Array<number>(count + 1).fill(Infinity);
  fewestParts[count] = 0;
  for (let start = count - 1; start >= 0; start--) {
    let bytes = 0;
    for (let end = start + 1; end <= Math.min(count, start + ALBUM_PART_MAX_ITEMS); end++) {
      bytes += sizes[end - 1] ?? 0;
      if (bytes > ALBUM_PART_MAX_BYTES) break;
      if (end - start >= 2) fewestParts[start] = Math.min(fewestParts[start] ?? Infinity, 1 + (fewestParts[end] ?? Infinity));
    }
  }
  if (!Number.isFinite(fewestParts[0])) throw new Error("Album group cannot be split into valid send parts");
  const lengths: number[] = [];
  for (let start = 0; start < count;) {
    let bytes = 0;
    let chosen = start;
    for (let end = start + 1; end <= Math.min(count, start + ALBUM_PART_MAX_ITEMS); end++) {
      bytes += sizes[end - 1] ?? 0;
      if (bytes > ALBUM_PART_MAX_BYTES) break;
      if (end - start >= 2 && fewestParts[end] === (fewestParts[start] ?? 0) - 1) chosen = end;
    }
    lengths.push(chosen - start);
    start = chosen;
  }
  return lengths;
}

export function buildAlbumBatches<T>(chapters: readonly T[]): readonly (readonly T[])[] {
  const batches: T[][] = [];
  for (let index = 0; index < chapters.length; index += 10) {
    const batch = chapters.slice(index, index + 10);
    if (batch.length === 1 && batches.length > 0 && batches.at(-1)?.length === 10) {
      const previous = batches.pop();
      if (previous) {
        const last = previous.at(-1);
        if (last) {
          batches.push(previous.slice(0, -1), [last, ...batch]);
        }
      }
    } else {
      batches.push([...batch]);
    }
  }
  return batches;
}
