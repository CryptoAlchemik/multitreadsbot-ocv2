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
    expect(detectBookFormat("song.mp3")).toBeNull();
  });

  it("detects formats from mime type", () => {
    expect(detectBookFormat("unknown", "application/epub+zip")).toBe("epub");
    expect(detectBookFormat("unknown", "application/x-fictionbook+xml")).toBe("fb2");
    expect(detectBookFormat("unknown", "application/pdf")).toBe("pdf");
    expect(detectBookFormat("unknown", "text/plain")).toBe("txt");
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
