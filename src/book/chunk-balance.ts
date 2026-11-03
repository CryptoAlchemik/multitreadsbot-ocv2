import {
  BOOK_CHAPTER_MIN_CHARS,
  BOOK_CHAPTER_TARGET_CHARS,
  BOOK_CHAPTER_MAX_CHARS,
} from "./types.js";
import { cleanBookText, findSentenceBoundaries } from "./chunk.js";

export const HEADING_RE =
  /^(?:(?:глава|часть|раздел|том|книга|параграф|act|scene|chapter|part|section|book)\s+[\dIVXLCDMivxlcdm]+|[IVXLCDM]+|[0-9]{1,3}\.?|\*{3,}|[-_~*]{3,}|#+\s+.+)$/im;

export function computePartsCount(
  total: number,
  min: number,
  target: number,
  max: number,
): number {
  const minParts = Math.ceil(total / max);
  const maxParts = Math.floor(total / min);

  if (minParts > maxParts) {
    return Math.max(1, minParts);
  }

  const desired = Math.round(total / target);
  return Math.min(Math.max(desired, minParts), maxParts);
}

function findBestBalancedCut(
  text: string,
  cursor: number,
  k: number,
  min: number,
  max: number,
): number {
  const rem = text.length - cursor;
  const targetPos = cursor + Math.round(rem / k);

  let winStart = Math.max(cursor + min, text.length - (k - 1) * max);
  let winEnd = Math.min(cursor + max, text.length - (k - 1) * min);

  if (winStart > winEnd) {
    winStart = Math.max(cursor + 1, text.length - (k - 1) * max);
    winEnd = Math.min(cursor + max, text.length - 1);
    if (winStart > winEnd) {
      winStart = cursor + 1;
      winEnd = Math.min(cursor + max, text.length - 1);
    }
  }

  const isFeasibleCut = (pos: number): boolean => {
    if (pos <= cursor || pos >= text.length) return false;
    const leftTrimmed = text.slice(cursor, pos).trim();
    if (leftTrimmed.length === 0) return false;

    let nextCursor = pos;
    while (nextCursor < text.length && /\s/.test(text[nextCursor])) {
      nextCursor++;
    }
    const rightTrimmed = text.slice(nextCursor).trim();
    if (rightTrimmed.length === 0) return false;

    if (k === 2) {
      if (rem >= 2 * min) {
        return (
          leftTrimmed.length >= min &&
          leftTrimmed.length <= max &&
          rightTrimmed.length >= min &&
          rightTrimmed.length <= max
        );
      }
      return leftTrimmed.length <= max && rightTrimmed.length <= max;
    }

    if (rem >= k * min) {
      return (
        leftTrimmed.length >= min &&
        leftTrimmed.length <= max &&
        rightTrimmed.length >= (k - 1) * min &&
        rightTrimmed.length <= (k - 1) * max
      );
    }
    return leftTrimmed.length <= max && rightTrimmed.length <= (k - 1) * max;
  };

  const slice = text.slice(winStart, winEnd);

  // 1. Chapter heading lines
  const lines = slice.split("\n");
  let offset = winStart;
  let bestHeading = -1;
  let bestHeadingDist = Infinity;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const isLineStart = offset === 0 || text[offset - 1] === "\n";
    if (isLineStart && HEADING_RE.test(line.trim())) {
      const candidate = offset;
      if (candidate > cursor && isFeasibleCut(candidate)) {
        const dist = Math.abs(candidate - targetPos);
        if (dist < bestHeadingDist) {
          bestHeading = candidate;
          bestHeadingDist = dist;
        }
      }
    }
    offset += line.length + 1;
  }
  if (bestHeading > cursor) return bestHeading;

  // 2. Blank-line paragraph boundary
  let bestPara = -1;
  let bestParaDist = Infinity;
  const paraRe = /\n\n+/g;
  let pm: RegExpExecArray | null;
  while ((pm = paraRe.exec(slice)) !== null) {
    const pos = winStart + pm.index + pm[0].length;
    if (pos > cursor && isFeasibleCut(pos)) {
      const dist = Math.abs(pos - targetPos);
      if (dist < bestParaDist) {
        bestPara = pos;
        bestParaDist = dist;
      }
    }
  }
  if (bestPara > cursor) return bestPara;

  // 3. Sentence ends
  const boundaries = findSentenceBoundaries(text.slice(cursor, winEnd));
  let bestSent = -1;
  let bestSentDist = Infinity;
  for (const b of boundaries) {
    const absPos = cursor + b;
    if (absPos >= winStart && absPos <= winEnd && isFeasibleCut(absPos)) {
      const dist = Math.abs(absPos - targetPos);
      if (dist < bestSentDist) {
        bestSent = absPos;
        bestSentDist = dist;
      }
    }
  }
  if (bestSent > cursor) return bestSent;

  // 4. Whitespace
  let bestSpace = -1;
  let bestSpaceDist = Infinity;
  const wsRe = /\s+/g;
  let wm: RegExpExecArray | null;
  while ((wm = wsRe.exec(slice)) !== null) {
    const pos = winStart + wm.index + wm[0].length;
    if (pos > cursor && isFeasibleCut(pos)) {
      const dist = Math.abs(pos - targetPos);
      if (dist < bestSpaceDist) {
        bestSpace = pos;
        bestSpaceDist = dist;
      }
    }
  }
  if (bestSpace > cursor) return bestSpace;

  // 5. Fallback: clamped target position
  return Math.max(cursor + 1, Math.min(winEnd, targetPos));
}

function rebalanceLastPieces(chunks: string[], min: number, max: number): void {
  if (chunks.length < 2) return;
  const last = chunks[chunks.length - 1];
  const prev = chunks[chunks.length - 2];

  if (last.length < min) {
    if (prev.length + last.length <= max) {
      chunks.pop();
      chunks[chunks.length - 1] = (prev + "\n\n" + last).trim();
      return;
    }
    const combined = prev + "\n\n" + last;
    if (combined.length >= 2 * min && combined.length <= 2 * max) {
      const cut = findBestBalancedCut(combined, 0, 2, min, max);
      const p1 = combined.slice(0, cut).trim();
      const p2 = combined.slice(cut).trim();
      if (p1.length >= min && p1.length <= max && p2.length >= min && p2.length <= max) {
        chunks.splice(chunks.length - 2, 2, p1, p2);
      }
    }
  }
}

export function splitIntoLogicalChunks(
  text: string,
  options?: { min?: number; target?: number; max?: number },
): string[] {
  const min = options?.min ?? BOOK_CHAPTER_MIN_CHARS;
  const target = options?.target ?? BOOK_CHAPTER_TARGET_CHARS;
  const max = options?.max ?? BOOK_CHAPTER_MAX_CHARS;
  const cleaned = cleanBookText(text);
  if (!cleaned) return [];
  if (cleaned.length <= max) return [cleaned];

  const n = computePartsCount(cleaned.length, min, target, max);
  if (n <= 1) return [cleaned];

  const chunks: string[] = [];
  let cursor = 0;

  for (let partIndex = 0; partIndex < n - 1; partIndex++) {
    const k = n - partIndex;
    const cut = findBestBalancedCut(cleaned, cursor, k, min, max);
    const piece = cleaned.slice(cursor, cut).trim();
    if (piece) {
      chunks.push(piece);
    }
    cursor = cut;
    while (cursor < cleaned.length && /\s/.test(cleaned[cursor])) {
      cursor++;
    }
  }

  const lastPiece = cleaned.slice(cursor).trim();
  if (lastPiece) {
    chunks.push(lastPiece);
  }

  rebalanceLastPieces(chunks, min, max);

  return chunks.filter((c) => c.length > 0);
}
