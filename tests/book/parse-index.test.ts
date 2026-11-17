import { describe, it, expect } from "vitest";
import * as fflate from "fflate";
import { parseBook, detectBookFormat } from "../../src/book/parse/index.js";

describe("detectBookFormat", () => {
  it("detects formats from file extension", () => {
    expect(detectBookFormat("war.epub")).toBe("epub");
    expect(detectBookFormat("peace.fb2")).toBe("fb2");
    expect(detectBookFormat("archive.fb2.zip")).toBe("fb2");
    expect(detectBookFormat("doc.pdf")).toBe("pdf");
    expect(detectBookFormat("notes.txt")).toBe("txt");
    expect(detectBookFormat("notes.md")).toBe("markdown");
    expect(detectBookFormat("song.mp3")).toBeNull();
  });

  it("detects formats from mime type", () => {
    expect(detectBookFormat("unknown", "application/epub+zip")).toBe("epub");
    expect(detectBookFormat("unknown", "application/x-fictionbook+xml")).toBe("fb2");
    expect(detectBookFormat("unknown", "application/pdf")).toBe("pdf");
    expect(detectBookFormat("unknown", "text/plain")).toBe("txt");
    expect(detectBookFormat("unknown", "text/markdown")).toBe("markdown");
  });
});

describe("parseBook", () => {
  it("throws EMPTY_BOOK on empty buffer", async () => {
    await expect(parseBook(Buffer.alloc(0), "empty.txt")).rejects.toThrowError(
      expect.objectContaining({ code: "EMPTY_BOOK" }),
    );
  });

  it("routes plain text correctly", async () => {
    const buf = Buffer.from("Простая строка для теста.");
    const book = await parseBook(buf, "sample.txt");
    expect(book.format).toBe("txt");
    expect(book.chapters[0].text).toBe("Простая строка для теста.");
  });

  it("splits Markdown headings and keeps each heading in its spoken chapter body", async () => {
    const markdown = "Intro paragraph.\n\n# First *chapter*\n\nFirst text.\n\n## Second chapter\n\nSecond text.";
    const book = await parseBook(Buffer.from(markdown), "sample.md");
    expect(book.format).toBe("markdown");
    expect(book.chapters).toEqual([
      { index: 0, title: "First chapter", text: "Intro paragraph.\n\n# First *chapter*\n\nFirst text." },
      { index: 1, title: "Second chapter", text: "## Second chapter\n\nSecond text." },
    ]);
  });

  it("uses the filename for a Markdown document without headings", async () => {
    const book = await parseBook(Buffer.from("Just **one** chapter."), "single.md");
    expect(book.chapters).toEqual([
      { index: 0, title: "single", text: "Just **one** chapter." },
    ]);
  });

  it("recognizes Setext headings but not headings nested in list items or blockquotes", async () => {
    const source = "Setext title\n===========\n\n> # quoted\n\n# Actual section\n\nBody.";
    const book = await parseBook(Buffer.from(source), "nested.md");
    expect(book.chapters).toHaveLength(2);
    expect(book.chapters[0]?.title).toBe("Setext title");
    expect(book.chapters[0]?.text).toContain("> # quoted");
    expect(book.chapters[1]?.title).toBe("Actual section");
  });

  it("does not split on headings nested inside list items", async () => {
    const source = "- ## listed\n\nBody.";
    const book = await parseBook(Buffer.from(source), "nested.md");
    expect(book.chapters).toEqual([{ index: 0, title: "nested", text: source }]);
  });

  it("preserves visible Markdown labels, image alt text, inline code, and GFM table text", async () => {
    const source = "# [Guide](https://example.com)\n\n![diagram alt](image.png) `code`\n\n| A | B |\n| - | - |\n| one | two |";
    const book = await parseBook(Buffer.from(source), "guide.md");
    expect(book.chapters[0]?.title).toBe("Guide");
    expect(book.chapters[0]?.text).toBe(source);
  });

  it("preserves spoken intro content in HTML blocks before the first heading", async () => {
    const source = "Intro paragraph.\n\n<div>HTML introduction</div>\n\n# Chapter\n\nBody.";
    const book = await parseBook(Buffer.from(source), "intro.md");
    const { sanitizeMarkdownForTts } = await import("../../src/bot/utils/tts-markdown-sanitizer.js");

    expect(sanitizeMarkdownForTts(book.chapters[0]?.text ?? "")).toBe(
      "Intro paragraph.\n\nHTML introduction\n\nChapter\n\nBody.",
    );
    expect(book.chapters[0]?.text).toBe(source);
  });

  it("extracts nested inline formatting, link labels, and image alt text from heading titles", async () => {
    const source = "# **A _nested_ [linked](https://example.com) ![diagram](image.png)**\n\nBody.";
    const book = await parseBook(Buffer.from(source), "nested-title.md");

    expect(book.chapters[0]?.title).toBe("A nested linked diagram");
  });

  it("rejects an empty Markdown file", async () => {
    await expect(parseBook(Buffer.alloc(0), "empty.md")).rejects.toThrowError(
      expect.objectContaining({ code: "EMPTY_BOOK" }),
    );
  });

  it("rejects chapters whose headings and sections contain no speakable text", async () => {
    const imageHeading = "# ![](cover.png)\n\n![](diagram.png)";
    const imageOnlyChapter = "# ![](cover.png)\n\n# ![](diagram.png)";

    await expect(parseBook(Buffer.from(imageHeading), "images.md")).rejects.toThrowError(
      expect.objectContaining({ code: "EMPTY_BOOK" }),
    );
    await expect(parseBook(Buffer.from(imageOnlyChapter), "sections.md")).rejects.toThrowError(
      expect.objectContaining({ code: "EMPTY_BOOK" }),
    );
  });

  it("routes FB2 xml correctly by magic content", async () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?><FictionBook><description><title-info><book-title>Magic FB2</book-title></title-info></description><body><p>FB2 content</p></body></FictionBook>`;
    const book = await parseBook(Buffer.from(xml), "unknown_name");
    expect(book.format).toBe("fb2");
    expect(book.title).toBe("Magic FB2");
  });

  it("routes EPUB zip correctly by zip magic", async () => {
    const epubZip = fflate.zipSync({
      mimetype: fflate.strToU8("application/epub+zip"),
      "META-INF/container.xml": fflate.strToU8(`<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`),
      "content.opf": fflate.strToU8(`<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Zip Book</dc:title></metadata>
  <manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest>
  <spine><itemref idref="c1"/></spine>
</package>`),
      "c1.xhtml": fflate.strToU8("<html xmlns=\"http://www.w3.org/1999/xhtml\"><body><p>Content</p></body></html>"),
    });

    const book = await parseBook(Buffer.from(epubZip), "archive.bin");
    expect(book.format).toBe("epub");
    expect(book.title).toBe("Zip Book");
  });

  it("throws UNSUPPORTED_FORMAT on binary garbage", async () => {
    const garbage = Buffer.alloc(500, 0);
    await expect(parseBook(garbage, "mystery.bin")).rejects.toThrowError(
      expect.objectContaining({ code: "UNSUPPORTED_FORMAT" }),
    );
  });
});
