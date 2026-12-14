/**
 * Running header and footer removal for PDF books (never applied to EPUB, FB2, TXT or Markdown).
 * The three numbers below are new. They were chosen from measurements on three real PDFs
 * (wiki/modules/audiobook.md, section "Колонтитулы в PDF") and are registered as pending-user in
 * wiki/modules/numeric-limits.md (T4, T5, T6).
 */

/** A line is a running line when its normalised form is on at least this share of the pages. */
export const RUNNING_LINE_PAGE_FRACTION = 0.15;

/** Books with fewer pages are left untouched: a share of a short book is too coarse to tell headers from repeats. */
export const RUNNING_LINE_MIN_PAGES = 40;

/** Only this many lines at the top and at the bottom of a page are candidates; chart numbers in the middle stay. */
export const RUNNING_LINE_EDGE_LINES = 2;

const ROMAN = /^(?=[ivxlcdm])m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/i;
const PAGE_LABEL =
  /^(?:\d+\s*(?:из|of|\/)\s*\d+|(?:стр\.?|страница|page|p\.)\s*\d+(?:\s*(?:из|of)\s*\d+)?|[-–—]\s*\d+\s*[-–—])$/i;

/** True for a line that holds only a page number: digits, a roman numeral, "N из M", "Стр. N", "Page N". */
export function isBarePageNumber(line: string): boolean {
  const text = line.trim();
  if (!text) return false;
  if (/^\d+$/.test(text) || PAGE_LABEL.test(text)) return true;
  if (text === "I" || !ROMAN.test(text)) return false;
  return text === text.toLowerCase() || text === text.toUpperCase();
}

function normaliseLine(line: string): string {
  return line.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
}

function edgeIndexes(length: number): Set<number> {
  const indexes = new Set<number>();
  for (let offset = 0; offset < RUNNING_LINE_EDGE_LINES; offset++) {
    if (offset < length) indexes.add(offset);
    if (length - 1 - offset >= 0) indexes.add(length - 1 - offset);
  }
  return indexes;
}

export interface RunningLinesResult {
  readonly pages: string[][];
  /** Every removed line, in page order. */
  readonly removed: string[];
}

/**
 * Drops an edge line when it is a bare page number, or when its normalised form (digit runs replaced by "#")
 * is an edge line on at least RUNNING_LINE_PAGE_FRACTION of the pages. Middle-of-page lines are never touched.
 */
export function removeRunningLines(pages: readonly (readonly string[])[]): RunningLinesResult {
  if (pages.length < RUNNING_LINE_MIN_PAGES) {
    return { pages: pages.map((page) => [...page]), removed: [] };
  }

  const pagesWithEdgeLine = new Map<string, number>();
  for (const page of pages) {
    const keys = new Set([...edgeIndexes(page.length)].map((index) => normaliseLine(page[index] ?? "")));
    for (const key of keys) {
      if (key) pagesWithEdgeLine.set(key, (pagesWithEdgeLine.get(key) ?? 0) + 1);
    }
  }
  const minimumPages = Math.ceil(pages.length * RUNNING_LINE_PAGE_FRACTION);

  const removed: string[] = [];
  const kept = pages.map((page) => {
    const edge = edgeIndexes(page.length);
    return page.filter((line, index) => {
      if (!edge.has(index)) return true;
      const isRunning = isBarePageNumber(line) || (pagesWithEdgeLine.get(normaliseLine(line)) ?? 0) >= minimumPages;
      if (isRunning) removed.push(line);
      return !isRunning;
    });
  });
  return { pages: kept, removed };
}
