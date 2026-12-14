/**
 * Figure and table removal for PDF books (never applied to EPUB, FB2, TXT or Markdown).
 * The numbers below are new. They were chosen from measurements on three real PDFs
 * (wiki/modules/audiobook.md, section "Таблицы и графики в PDF") and are registered as pending-user in
 * wiki/modules/numeric-limits.md (T7-T10).
 */

import type { FigureBlock } from "./types.js";

/** A run of numeric lines is a table or chart block only when it has at least this many consecutive lines. */
export const TABLE_BLOCK_MIN_LINES = 4;

/** A line is numeric when at least this share of its space-separated tokens is a number, a percentage or a year. */
export const TABLE_LINE_NUMERIC_SHARE = 0.7;

const CAPTION = /^\s*(?:таблица|рис\.|рисунок|figure|table|fig\.)\s*\d+/iu;
/** «EXHIBIT 1», «График 3. Динамика», «Chart 4: Prices»: the marker and number end the line or are followed by punctuation, so «Exhibit 3 shows …» in body text stays. */
const CHART_CAPTION = /^\s*(?:exhibit|график|диаграмма|chart|graph)\s*\d+\s*(?:[.:—–-].*)?$/iu;
const NUMERIC_TOKEN = /^[\p{Sc}(+\-–—±]?\d[\d.,:/%)\p{Sc}\-–—]*$/u;

function isCaptionLine(line: string): boolean {
  return CAPTION.test(line) || CHART_CAPTION.test(line);
}

function captionKind(caption: string): FigureBlock["kind"] {
  if (TABLE_CAPTION.test(caption)) return "table";
  return CHART_CAPTION.test(caption) ? "chart" : "figure";
}

function isNumericLine(line: string): boolean {
  const tokens = line.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  return tokens.filter((token) => NUMERIC_TOKEN.test(token)).length / tokens.length >= TABLE_LINE_NUMERIC_SHARE;
}

/** A record keeps at most this many characters of the block text. */
export const FIGURE_BLOCK_TEXT_MAX_CHARS = 2000;

/** A record keeps at most this many characters of the text before and of the text after the block. */
export const FIGURE_BLOCK_NEARBY_MAX_CHARS = 2000;

const TABLE_CAPTION = /^\s*(?:таблица|table)\s*\d+/iu;

export interface FigureBlocksResult {
  readonly pages: string[][];
  /** Every removed line, in page order. */
  readonly removed: string[];
  /** One record per removed caption or block, in page order. */
  readonly records: FigureBlock[];
}

/** Marks the lines of numeric runs that reach TABLE_BLOCK_MIN_LINES; shorter runs stay body text. */
function tableLineFlags(page: readonly string[]): boolean[] {
  const flags = page.map(() => false);
  let start = 0;
  while (start < page.length) {
    if (!isNumericLine(page[start] ?? "")) {
      start++;
      continue;
    }
    let end = start;
    while (end < page.length && isNumericLine(page[end] ?? "")) end++;
    if (end - start >= TABLE_BLOCK_MIN_LINES) flags.fill(true, start, end);
    start = end;
  }
  return flags;
}

/** Joins the kept lines of one page segment between two removed spots. */
function segmentText(lines: readonly string[], dropped: readonly boolean[], from: number, step: 1 | -1): string {
  const parts: string[] = [];
  for (let index = from; index >= 0 && index < lines.length && !dropped[index]; index += step) {
    parts.push(lines[index] ?? "");
  }
  return (step === 1 ? parts : parts.reverse()).join(" ").trim();
}

function pageRecords(page: readonly string[], dropped: readonly boolean[], table: readonly boolean[], pageNumber: number): FigureBlock[] {
  const records: FigureBlock[] = [];
  let index = 0;
  while (index < page.length) {
    if (!dropped[index]) {
      index++;
      continue;
    }
    const start = index;
    const caption = isCaptionLine(page[index] ?? "") ? (page[index] ?? "") : "";
    if (caption) index++;
    const blockStart = index;
    while (index < page.length && table[index]) index++;
    if (!caption && index === blockStart) {
      index++;
      continue;
    }
    records.push({
      id: `f${pageNumber}-${records.length + 1}`,
      page: pageNumber,
      kind: captionKind(caption),
      caption,
      text: page.slice(blockStart, index).join("\n").slice(0, FIGURE_BLOCK_TEXT_MAX_CHARS),
      nearbyText: [
        segmentText(page, dropped, start - 1, -1).slice(-FIGURE_BLOCK_NEARBY_MAX_CHARS),
        segmentText(page, dropped, index, 1).slice(0, FIGURE_BLOCK_NEARBY_MAX_CHARS),
      ].join("\n\n"),
    });
  }
  return records;
}

/**
 * Drops a line that starts with a caption marker («Таблица N», «Рис. N», «Рисунок N», «Figure N», «Table N»,
 * «Fig. N»), a chart caption line («EXHIBIT N», «График N», «Диаграмма N», «Chart N», «Graph N») and every run of at least TABLE_BLOCK_MIN_LINES consecutive numeric lines on one page.
 * Each caption, with the numeric block right after it, and each caption-less block also becomes a record.
 */
export function removeFigureBlocks(pages: readonly (readonly string[])[]): FigureBlocksResult {
  const removed: string[] = [];
  const records: FigureBlock[] = [];
  const kept = pages.map((page, pageIndex) => {
    const table = tableLineFlags(page);
    const dropped = page.map((line, index) => table[index] === true || isCaptionLine(line));
    records.push(...pageRecords(page, dropped, table, pageIndex + 1));
    return page.filter((line, index) => {
      if (dropped[index]) removed.push(line);
      return !dropped[index];
    });
  });
  return { pages: kept, removed, records };
}
