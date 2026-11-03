import {
  BOOK_SUBCHUNK_TARGET_CHARS,
  BOOK_SUBCHUNK_MAX_CHARS,
  BOOK_SUBCHUNK_MIN_SPLIT_CHARS,
} from "./types.js";

const ABBRS = new Set([
  "т.д.", "т.п.", "т.е.", "г.", "им.", "ул.", "д.", "стр.", "руб.", "коп.",
  "тыс.", "млн.", "млрд.", "см.", "ср.", "напр.", "др.",
  "mr.", "mrs.", "ms.", "dr.", "prof.", "vs.", "inc.", "ltd.", "jr.", "sr.", "etc.", "e.g.", "i.e.",
]);

export function cleanBookText(raw: string): string {
  if (!raw) return "";
  return raw
    .normalize("NFC")
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00A0/g, " ")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function isSentenceEnd(text: string, endPos: number): boolean {
  const match = text.slice(0, endPos).match(/([a-zA-Zа-яА-ЯёЁ0-9.]+)$/);
  if (!match) return true;
  const word = match[1].toLowerCase();
  if (ABBRS.has(word) || /^[a-zа-яё]\.$/i.test(word) || /\d\.\d?$/.test(word)) return false;
  return true;
}

export function findSentenceBoundaries(text: string): number[] {
  const boundaries: number[] = [];
  const re = /[.!?…]+["'»”’)]*(?=\s|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const end = m.index + m[0].length;
    if (isSentenceEnd(text, end)) boundaries.push(end);
  }
  return boundaries;
}

export function splitInHalf(text: string): [string, string] | null {
  if (text.length <= BOOK_SUBCHUNK_MIN_SPLIT_CHARS) return null;
  const mid = Math.floor(text.length / 2);
  const boundaries = findSentenceBoundaries(text);
  if (boundaries.length === 0) return null;

  let best = boundaries[0];
  let bestDist = Math.abs(best - mid);
  for (let i = 1; i < boundaries.length; i++) {
    const dist = Math.abs(boundaries[i] - mid);
    if (dist < bestDist) {
      best = boundaries[i];
      bestDist = dist;
    }
  }

  const left = text.slice(0, best).trim();
  const right = text.slice(best).trim();
  return left && right ? [left, right] : null;
}

function splitTextIntoSentences(text: string): string[] {
  const boundaries = findSentenceBoundaries(text);
  if (boundaries.length === 0) return [text];
  const sentences: string[] = [];
  let last = 0;
  for (const b of boundaries) {
    const s = text.slice(last, b).trim();
    if (s) sentences.push(s);
    last = b;
  }
  const tail = text.slice(last).trim();
  if (tail) sentences.push(tail);
  return sentences;
}

function forceCut(text: string, max: number): string[] {
  const parts: string[] = [];
  let remaining = text.trim();
  while (remaining.length > max) {
    let cut = remaining.lastIndexOf(" ", max);
    if (cut <= 0) cut = max;
    parts.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  if (remaining) parts.push(remaining);
  return parts;
}

export function splitIntoSubchunks(
  text: string,
  options?: { target?: number; max?: number },
): string[] {
  const target = options?.target ?? BOOK_SUBCHUNK_TARGET_CHARS;
  const max = options?.max ?? BOOK_SUBCHUNK_MAX_CHARS;
  const cleaned = cleanBookText(text);
  if (!cleaned) return [];
  if (cleaned.length <= max) return [cleaned];

  const paragraphs = cleaned.split(/\n\n+/);
  const atoms: string[] = [];
  for (const para of paragraphs) {
    if (para.length <= target) {
      atoms.push(para);
    } else {
      const sentences = splitTextIntoSentences(para);
      for (const sent of sentences) {
        if (sent.length <= max) {
          atoms.push(sent);
        } else {
          atoms.push(...forceCut(sent, max));
        }
      }
    }
  }

  const chunks: string[] = [];
  let current = "";
  for (const atom of atoms) {
    if (!current) {
      current = atom;
      continue;
    }
    const combined = current + "\n\n" + atom;
    if (combined.length <= target || (current.length < target && combined.length <= max)) {
      current = combined;
    } else {
      chunks.push(current);
      current = atom;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export {
  HEADING_RE,
  computePartsCount,
  splitIntoLogicalChunks,
} from "./chunk-balance.js";
