import * as fflate from "fflate";
import { XMLParser } from "fast-xml-parser";
import type { ParsedBook, BookChapter } from "../types.js";
import { cleanBookText, splitIntoLogicalChunks } from "../chunk.js";
import { BookParseError, decodeTextBuffer } from "./txt.js";
import { finalizeChapters } from "./structure.js";
import { flattenSections, parseSections } from "./fb2-sections.js";

const MAX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 1000;

function cleanXmlContent(xml: string): string {
  return xml
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "")
    .replace(/<a\b[^>]*type=["']note["'][^>]*>.*?<\/a>/gi, "")
    .replace(/<sup\b[^>]*>.*?<\/sup>/gi, "")
    .replace(/<\/?(?:p|v|subtitle|poem|epigraph|empty-line|br|div|h[1-6]|li)\b[^>]*\/?>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

function decodeXmlBuffer(buffer: Buffer): string {
  const head = buffer.subarray(0, 500).toString("latin1");
  const encMatch = head.match(/<\?xml[^>]*encoding=["']([^"']+)["']/i);
  if (encMatch) {
    const enc = encMatch[1].toLowerCase();
    if (enc.includes("1251")) {
      return new TextDecoder("windows-1251").decode(buffer);
    }
    if (enc.includes("16be")) {
      return new TextDecoder("utf-16be").decode(buffer);
    }
    if (enc.includes("16")) {
      return new TextDecoder("utf-16le").decode(buffer);
    }
  }
  return decodeTextBuffer(buffer);
}

function extractAuthorName(node: unknown): string | undefined {
  if (typeof node === "string") return node.trim() || undefined;
  if (typeof node !== "object" || node === null) return undefined;
  const record = node as Record<string, unknown>;
  const name = [record["first-name"], record["last-name"]]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .join(" ");
  if (name) return name;
  if (typeof record.nickname === "string" && record.nickname.trim()) return record.nickname.trim();
  return undefined;
}

/** Up to two `<author>` entries, each as "first last", joined by ", ". */
function extractAuthors(authorNode: unknown): string | undefined {
  const nodes = Array.isArray(authorNode) ? authorNode : [authorNode];
  const names = nodes
    .map(extractAuthorName)
    .filter((name): name is string => name !== undefined);
  return names.length > 0 ? names.slice(0, 2).join(", ") : undefined;
}

export async function parseFb2(buffer: Buffer, fileName: string): Promise<ParsedBook> {
  let xmlBuffer = buffer;

  if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) {
    try {
      let totalSize = 0;
      let count = 0;
      const unzipped = fflate.unzipSync(new Uint8Array(buffer), {
        filter(file) {
          count++;
          if (count > MAX_ZIP_ENTRIES) {
            throw new BookParseError("PARSE_FAILED", "Zip bomb: entry limit exceeded");
          }
          totalSize += file.originalSize;
          if (totalSize > MAX_UNCOMPRESSED_BYTES) {
            throw new BookParseError("PARSE_FAILED", "Zip bomb: uncompressed size exceeded");
          }
          return true;
        },
      });
      const fb2Name = Object.keys(unzipped).find((k) => k.toLowerCase().endsWith(".fb2")) ?? Object.keys(unzipped)[0];
      if (!fb2Name || !unzipped[fb2Name]) {
        throw new BookParseError("EMPTY_BOOK", "No FB2 file found inside zip archive");
      }
      xmlBuffer = Buffer.from(unzipped[fb2Name]);
    } catch (err) {
      if (err instanceof BookParseError) throw err;
      throw new BookParseError("PARSE_FAILED", `Failed to unzip FB2: ${(err as Error).message}`);
    }
  }

  const xmlText = decodeXmlBuffer(xmlBuffer);
  if (!xmlText.trim()) {
    throw new BookParseError("EMPTY_BOOK", "FB2 file is empty");
  }

  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_" });
  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(xmlText) as Record<string, unknown>;
  } catch (err) {
    throw new BookParseError("PARSE_FAILED", `XML parse error: ${(err as Error).message}`);
  }

  const fbRoot = doc.FictionBook as Record<string, unknown> | undefined;
  if (!fbRoot) {
    throw new BookParseError("PARSE_FAILED", "Missing FictionBook root element");
  }

  const desc = fbRoot.description as Record<string, unknown> | undefined;
  const titleInfo = desc?.["title-info"] as Record<string, unknown> | undefined;
  const rawTitle = titleInfo?.["book-title"];
  const title = (typeof rawTitle === "string" ? rawTitle : fileName.replace(/\.[^/.]+$/, "")).trim() || "Untitled";
  const author = extractAuthors(titleInfo?.author);

  const bodyMatch =
    xmlText.match(/<body(?:\s+(?!name=["']notes\b)[^>]*)?>([\s\S]*?)<\/body>/i) ??
    xmlText.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);

  const bodyXml = bodyMatch ? bodyMatch[1] : "";
  const { sections, leadingText } = parseSections(bodyXml, cleanXmlContent);
  const rawChapters = flattenSections(sections);
  const foundAnyTitle = rawChapters.some((ch) => ch.title.length > 0);

  let hasToc = false;
  let chapters: BookChapter[] = [];

  if (rawChapters.length > 0 && foundAnyTitle) {
    hasToc = true;
    // Front matter before the first section (no <title>) is prepended to the first
    // chapter instead of being voiced as its own "Chapter 1".
    if (leadingText) {
      rawChapters.unshift({ title: "", text: leadingText });
    }
    chapters = finalizeChapters(rawChapters, (n) => `Section ${n}`);
  } else {
    const fullText = cleanBookText(cleanXmlContent(bodyXml));
    if (!fullText) {
      throw new BookParseError("EMPTY_BOOK", "FB2 contains no readable text");
    }
    const chunks = splitIntoLogicalChunks(fullText);
    chapters = chunks.map((chunk, idx) => ({
      index: idx,
      title: `Part ${idx + 1}`,
      text: chunk,
    }));
  }

  if (chapters.length === 0 || chapters.every((c) => !c.text)) {
    throw new BookParseError("EMPTY_BOOK", "No readable text extracted from FB2");
  }

  return { format: "fb2", title, author, chapters, hasToc };
}
