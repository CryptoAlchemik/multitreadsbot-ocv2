import type { BookFormat, ParsedBook } from "../types.js";
import { DEFAULT_BOOK_TITLE, normalizeTitle } from "../text-utils.js";
import { BookParseError } from "./txt.js";
import { parseTxt } from "./txt.js";
import { parseFb2 } from "./fb2.js";
import { parseEpub } from "./epub.js";
import { parsePdf } from "./pdf.js";
import { parseMarkdown } from "./markdown.js";

export { BookParseError };
export type BookParseErrorCode = "UNSUPPORTED_FORMAT" | "EMPTY_BOOK" | "PARSE_FAILED";

export function detectBookFormat(fileName: string, mimeType?: string): BookFormat | null {
  const lowerName = fileName.toLowerCase();
  const lowerMime = mimeType?.toLowerCase();

  if (lowerName.endsWith(".fb2.zip") || lowerName.endsWith(".fb2")) return "fb2";
  if (lowerName.endsWith(".epub")) return "epub";
  if (lowerName.endsWith(".pdf")) return "pdf";
  if (lowerName.endsWith(".txt")) return "txt";
  if (lowerName.endsWith(".md")) return "markdown";

  if (lowerMime) {
    if (lowerMime.includes("epub")) return "epub";
    if (lowerMime.includes("fictionbook") || lowerMime.includes("fb2")) return "fb2";
    if (lowerMime.includes("pdf")) return "pdf";
    if (lowerMime.startsWith("text/plain")) return "txt";
    if (lowerMime.startsWith("text/markdown")) return "markdown";
  }

  return null;
}

function isBinaryGarbage(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, Math.min(buffer.length, 1024));
  let nullCount = 0;
  for (let i = 0; i < sample.length; i++) {
    if (sample[i] === 0x00) nullCount++;
  }
  return nullCount > 10;
}

/** Parses a book and guarantees single-line titles and authors for the book and every chapter. */
export async function parseBook(buffer: Buffer, fileName: string): Promise<ParsedBook> {
  const parsed = await parseBookFormat(buffer, fileName);
  return {
    ...parsed,
    title: normalizeTitle(parsed.title) || DEFAULT_BOOK_TITLE,
    author: parsed.author ? normalizeTitle(parsed.author) || undefined : undefined,
    chapters: parsed.chapters.map((chapter) => ({
      ...chapter,
      title: normalizeTitle(chapter.title) || chapter.title,
    })),
  };
}

async function parseBookFormat(buffer: Buffer, fileName: string): Promise<ParsedBook> {
  if (!buffer || buffer.length === 0) {
    throw new BookParseError("EMPTY_BOOK", "Provided book buffer is empty");
  }

  const detected = detectBookFormat(fileName);

  const isPdfMagic =
    buffer.length >= 4 &&
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46;

  const isZipMagic =
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04;

  const headerStr = buffer.subarray(0, Math.min(buffer.length, 500)).toString("latin1");
  const isFb2Xml = headerStr.includes("<FictionBook");

  try {
    if (isPdfMagic || detected === "pdf") {
      return await parsePdf(buffer, fileName);
    }

    if (isZipMagic) {
      const lower = fileName.toLowerCase();
      if (lower.endsWith(".fb2.zip")) {
        return await parseFb2(buffer, fileName);
      }
      const bufferSnippet = buffer.subarray(0, Math.min(buffer.length, 4096)).toString("latin1");
      if (bufferSnippet.includes(".fb2") && !bufferSnippet.includes("container.xml")) {
        return await parseFb2(buffer, fileName);
      }
      return await parseEpub(buffer, fileName);
    }

    if (isFb2Xml || detected === "fb2") {
      return await parseFb2(buffer, fileName);
    }

    if (detected === "txt") {
      return await parseTxt(buffer, fileName);
    }

    if (detected === "markdown") {
      return parseMarkdown(buffer, fileName);
    }

    if (isBinaryGarbage(buffer)) {
      throw new BookParseError("UNSUPPORTED_FORMAT", `Unsupported file format for ${fileName}`);
    }

    return await parseTxt(buffer, fileName);
  } catch (err) {
    if (err instanceof BookParseError) {
      throw err;
    }
    throw new BookParseError("PARSE_FAILED", (err as Error)?.message || "Book parsing failed");
  }
}
