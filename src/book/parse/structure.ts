import type { BookChapter } from "../types.js";
import { BOOK_CHAPTER_MAX_CHARS } from "../types.js";
import { cleanBookText, splitIntoLogicalChunks } from "../chunk.js";
import { normalizeTitle } from "../text-utils.js";

/** Chapters shorter than this (front matter, epigraph, "Contents") are merged into a neighbour. */
export const MIN_STANDALONE_CHAPTER_CHARS = 1_500;

export interface RawChapter {
  title: string;
  text: string;
}

/**
 * Joins a parent title with a child title ("Part I" + "Chapter 1" -> "Part I. Chapter 1").
 * Each part is normalized to one line first, so a multi-line <title> never leaks newlines.
 * Empty parts are dropped so the result never starts with a dangling separator.
 */
export function joinTitles(parent: string, child: string): string {
  return [parent, child].map((s) => normalizeTitle(s)).filter(Boolean).join(". ");
}

/**
 * Turns the raw chapters of a structural split into the final chapter list:
 * - a short chapter is merged into the next one (prepended), or into the previous
 *   one when it is the last, so front matter is voiced in order and never alone;
 * - a chapter over BOOK_CHAPTER_MAX_CHARS is split into balanced "(part i/n)" pieces;
 * - an untitled chapter gets `untitledLabel(position)` (never "Chapter N" that is
 *   off by one because front matter was merged away).
 */
export function finalizeChapters(
  raw: RawChapter[],
  untitledLabel: (position: number) => string,
): BookChapter[] {
  const merged = mergeShortChapters(raw);

  const chapters: BookChapter[] = [];
  for (const ch of merged) {
    const title = ch.title || untitledLabel(chapters.length + 1);
    if (ch.text.length <= BOOK_CHAPTER_MAX_CHARS) {
      chapters.push({ index: chapters.length, title, text: ch.text });
      continue;
    }
    const pieces = splitIntoLogicalChunks(ch.text);
    pieces.forEach((piece, i) => {
      const partTitle = pieces.length > 1 ? `${title} (part ${i + 1}/${pieces.length})` : title;
      chapters.push({ index: chapters.length, title: partTitle, text: piece });
    });
  }
  return chapters;
}

/**
 * Only UNTITLED short pieces (front matter, dedication, stray text) are merged.
 * A titled chapter keeps its identity even when it is short, so real short
 * chapters are never folded into their neighbours.
 */
function mergeShortChapters(input: RawChapter[]): RawChapter[] {
  const nonEmpty = input.filter((c) => c.text.trim().length > 0);
  const out: RawChapter[] = [];
  let prefix = "";

  for (let i = 0; i < nonEmpty.length; i++) {
    const ch = nonEmpty[i];
    const isLast = i === nonEmpty.length - 1;
    const body = prefix ? `${prefix}\n\n${ch.text}` : ch.text;
    const isFragment = !ch.title && body.length < MIN_STANDALONE_CHAPTER_CHARS;
    if (isFragment && !isLast) {
      prefix = body;
      continue;
    }
    prefix = "";
    out.push({ title: ch.title, text: body });
  }

  if (prefix) {
    const last = out[out.length - 1];
    if (last) {
      last.text = `${last.text}\n\n${prefix}`;
    } else {
      out.push({ title: "", text: prefix });
    }
  }

  return out.map((c) => ({ title: c.title, text: cleanBookText(c.text) }));
}
