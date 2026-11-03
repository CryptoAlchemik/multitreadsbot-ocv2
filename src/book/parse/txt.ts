import type { ParsedBook, BookChapter } from "../types.js";
import { cleanBookText, splitIntoLogicalChunks } from "../chunk.js";

export class BookParseError extends Error {
  readonly code: "UNSUPPORTED_FORMAT" | "EMPTY_BOOK" | "PARSE_FAILED";
  constructor(code: "UNSUPPORTED_FORMAT" | "EMPTY_BOOK" | "PARSE_FAILED", message: string) {
    super(message);
    this.name = "BookParseError";
    this.code = code;
  }
}

export function decodeTextBuffer(buffer: Buffer): string {
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(buffer.subarray(2));
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(buffer.subarray(2));
  }
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(buffer.subarray(3));
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1251").decode(buffer);
  }
}

export async function parseTxt(buffer: Buffer, fileName: string): Promise<ParsedBook> {
  const raw = decodeTextBuffer(buffer);
  const text = cleanBookText(raw);
  if (!text) {
    throw new BookParseError("EMPTY_BOOK", "Text file is empty or contains no readable text");
  }

  const title = fileName.replace(/\.[^/.]+$/, "").trim() || "Untitled";
  const chunks = splitIntoLogicalChunks(text);
  const chapters: BookChapter[] = chunks.map((chunk, index) => ({
    index,
    title: `Part ${index + 1}`,
    text: chunk,
  }));

  return {
    format: "txt",
    title,
    chapters,
    hasToc: false,
  };
}
