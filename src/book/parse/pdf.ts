import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { ParsedBook, BookChapter } from "../types.js";
import { cleanBookText, splitIntoLogicalChunks } from "../chunk.js";
import { BookParseError } from "./txt.js";
import { removeRunningLines } from "../running-lines.js";
import { removeFigureBlocks } from "../figure-blocks.js";
import { pageLinesFromItems, type PdfTextItem } from "./pdf-lines.js";

interface OutlineNode {
  title: string;
  dest?: string | unknown[];
  items?: OutlineNode[];
}

interface PdfDocument {
  numPages: number;
  getMetadata(): Promise<{ info?: Record<string, unknown> } | null>;
  getPage(pageNumber: number): Promise<{
    getTextContent(params?: { includeMarkedContent?: boolean }): Promise<{ items: PdfTextItem[] }>;
  }>;
  getOutline(): Promise<OutlineNode[] | null>;
  getDestination(dest: string): Promise<unknown[] | null>;
  getPageIndex(ref: unknown): Promise<number>;
}

async function resolveDestPageIndex(doc: PdfDocument, dest: unknown): Promise<number | null> {
  try {
    let explicit = dest;
    if (typeof dest === "string") {
      explicit = await doc.getDestination(dest);
    }
    if (Array.isArray(explicit) && explicit[0]) {
      const idx = await doc.getPageIndex(explicit[0]);
      return typeof idx === "number" && idx >= 0 ? idx : null;
    }
  } catch {
    return null;
  }
  return null;
}

async function flattenOutline(doc: PdfDocument, nodes: OutlineNode[]): Promise<{ title: string; pageIndex: number }[]> {
  const result: { title: string; pageIndex: number }[] = [];
  for (const node of nodes) {
    if (node.title && node.dest) {
      const pageIndex = await resolveDestPageIndex(doc, node.dest);
      if (pageIndex !== null) {
        result.push({ title: cleanBookText(node.title), pageIndex });
      }
    }
    if (node.items && node.items.length > 0) {
      result.push(...(await flattenOutline(doc, node.items)));
    }
  }
  return result;
}

/** The chapter holding the most kept lines of the page, so a footer repeated across chapters cannot decide; null when none matches. */
function chapterOfPage(pageLines: readonly string[], chapters: readonly BookChapter[]): number | null {
  const lines = pageLines.map(cleanBookText).filter(Boolean);
  let best: { index: number; hits: number } | null = null;
  for (const chapter of chapters) {
    const hits = lines.filter((line) => chapter.text.includes(line)).length;
    if (hits > 0 && hits > (best?.hits ?? 0)) best = { index: chapter.index, hits };
  }
  return best?.index ?? null;
}

export async function parsePdf(buffer: Buffer, fileName: string): Promise<ParsedBook> {
  let doc: PdfDocument;
  try {
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
      disableFontFace: true,
      isEvalSupported: false,
    });
    doc = (await loadingTask.promise) as unknown as PdfDocument;
  } catch (err) {
    throw new BookParseError("PARSE_FAILED", `Failed to open PDF: ${(err as Error).message}`);
  }

  const meta = await doc.getMetadata().catch(() => null);
  const info = meta?.info;
  const rawTitle = typeof info?.Title === "string" ? info.Title.trim() : "";
  const title = rawTitle || fileName.replace(/\.[^/.]+$/, "").trim() || "Untitled";
  const author = typeof info?.Author === "string" && info.Author.trim() ? info.Author.trim() : undefined;

  const pageLines: string[][] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    try {
      const page = await doc.getPage(i);
      const content = await page.getTextContent({ includeMarkedContent: true });
      // A tagged PDF marks page furniture as Artifact: those items are dropped here, the heuristic below covers the rest.
      pageLines.push(pageLinesFromItems(content.items).lines.map((line) => cleanBookText(line)).filter(Boolean));
    } catch {
      pageLines.push([]);
    }
  }
  // PDF only: running headers, footers and page numbers must reach neither the narration nor the translation.
  // Tables, charts and their captions are not narrated either.
  const figures = removeFigureBlocks(removeRunningLines(pageLines).pages);
  const pageTexts = figures.pages.map((lines) => lines.join(" "));

  const outlineNodes = (await doc.getOutline().catch(() => null)) as OutlineNode[] | null;
  let resolvedOutline: { title: string; pageIndex: number }[] = [];
  if (outlineNodes && outlineNodes.length > 0) {
    resolvedOutline = await flattenOutline(doc, outlineNodes);
    resolvedOutline.sort((a, b) => a.pageIndex - b.pageIndex);
  }

  const rawChapters: { title: string; text: string }[] = [];
  if (resolvedOutline.length > 0) {
    for (let i = 0; i < resolvedOutline.length; i++) {
      const startP = resolvedOutline[i].pageIndex;
      const endP = i + 1 < resolvedOutline.length ? resolvedOutline[i + 1].pageIndex : doc.numPages;
      const chText = cleanBookText(pageTexts.slice(startP, endP).join("\n\n"));
      if (chText) {
        rawChapters.push({ title: resolvedOutline[i].title, text: chText });
      }
    }
  }

  let hasToc = false;
  let chapters: BookChapter[] = [];

  if (rawChapters.length > 0) {
    hasToc = true;
    chapters = rawChapters.map((ch, idx) => ({
      index: idx,
      title: ch.title || `Section ${idx + 1}`,
      text: ch.text,
    }));
  } else {
    const fullText = cleanBookText(pageTexts.join("\n\n"));
    if (!fullText) {
      throw new BookParseError("EMPTY_BOOK", "PDF contains no text layer");
    }
    const chunks = splitIntoLogicalChunks(fullText);
    chapters = chunks.map((chunk, idx) => ({
      index: idx,
      title: `Part ${idx + 1}`,
      text: chunk,
    }));
  }

  if (chapters.length === 0 || chapters.every((c) => !c.text)) {
    throw new BookParseError("EMPTY_BOOK", "PDF contains no readable text");
  }

  return {
    format: "pdf",
    title,
    author,
    chapters,
    hasToc,
    ...(figures.records.length > 0
      ? { figureBlocks: figures.records.map((record) => ({ ...record, chapterIndex: chapterOfPage(figures.pages[record.page - 1] ?? [], chapters) })) }
      : {}),
  };
}
