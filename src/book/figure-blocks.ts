/**
 * Figure and table removal for PDF books (never applied to EPUB, FB2, TXT or Markdown).
 * The two numbers below are new. They were chosen from measurements on three real PDFs
 * (wiki/modules/audiobook.md, section "Таблицы и графики в PDF") and are registered as pending-user in
 * wiki/modules/numeric-limits.md (T7, T8).
 */

/** A run of numeric lines is a table or chart block only when it has at least this many consecutive lines. */
export const TABLE_BLOCK_MIN_LINES = 4;

/** A line is numeric when at least this share of its space-separated tokens is a number, a percentage or a year. */
export const TABLE_LINE_NUMERIC_SHARE = 0.7;

const CAPTION = /^\s*(?:таблица|рис\.|рисунок|figure|table|fig\.)\s*\d+/iu;
const NUMERIC_TOKEN = /^[\p{Sc}(+\-–—±]?\d[\d.,:/%)\p{Sc}\-–—]*$/u;

function isCaptionLine(line: string): boolean {
  return CAPTION.test(line);
}

function isNumericLine(line: string): boolean {
  const tokens = line.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  return tokens.filter((token) => NUMERIC_TOKEN.test(token)).length / tokens.length >= TABLE_LINE_NUMERIC_SHARE;
}

export interface FigureBlocksResult {
  readonly pages: string[][];
  /** Every removed line, in page order. */
  readonly removed: string[];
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

/**
 * Drops a line that starts with a caption marker («Таблица N», «Рис. N», «Рисунок N», «Figure N», «Table N»,
 * «Fig. N») and every run of at least TABLE_BLOCK_MIN_LINES consecutive numeric lines on one page.
 */
export function removeFigureBlocks(pages: readonly (readonly string[])[]): FigureBlocksResult {
  const removed: string[] = [];
  const kept = pages.map((page) => {
    const table = tableLineFlags(page);
    return page.filter((line, index) => {
      const drop = table[index] || isCaptionLine(line);
      if (drop) removed.push(line);
      return !drop;
    });
  });
  return { pages: kept, removed };
}
