import type { Heading } from "mdast";
import { toString } from "mdast-util-to-string";
import { unified } from "unified";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { sanitizeMarkdownForTts } from "../../bot/utils/tts-markdown-sanitizer.js";
import type { BookChapter, ParsedBook } from "../types.js";
import { BookParseError, decodeTextBuffer } from "./txt.js";

const processor = unified().use(remarkParse).use(remarkGfm);

export function parseMarkdown(buffer: Buffer, fileName: string): ParsedBook {
  const raw = decodeTextBuffer(buffer);
  if (!raw.trim()) throw new BookParseError("EMPTY_BOOK", "Markdown file is empty");

  const root = processor.parse(raw);
  const fallbackTitle = fileName.replace(/\.[^/.]+$/, "").trim() || "Untitled";
  const headings = root.children.flatMap((node) => node.type === "heading" ? [node] : []);
  const chapters: BookChapter[] = headings.length > 0
    ? headings.map((heading, index) => {
        const end = headings[index + 1]?.position?.start.offset ?? raw.length;
        const headingStart = heading.position?.start.offset ?? 0;
        const headingEnd = heading.position?.end.offset ?? headingStart;
        const intro = index === 0 ? raw.slice(0, headingStart).trim() : "";
        const content = raw.slice(headingEnd, end).trim();
        return {
          index,
          title: headingLabel(heading) || fallbackTitle,
          text: [intro, raw.slice(headingStart, headingEnd), content].filter(Boolean).join("\n\n"),
        };
      })
    : [{ index: 0, title: fallbackTitle, text: raw.trim() }];
  const speakable = chapters.filter((chapter) => sanitizeMarkdownForTts(chapter.text).length > 0);
  if (speakable.length === 0) throw new BookParseError("EMPTY_BOOK", "Markdown contains no readable text");

  return {
    format: "markdown",
    title: fallbackTitle,
    chapters: speakable.map((chapter, index) => ({ ...chapter, index })),
    hasToc: headings.length > 0,
  };
}

function headingLabel(heading: Heading): string {
  return sanitizeMarkdownForTts(toString(heading));
}
