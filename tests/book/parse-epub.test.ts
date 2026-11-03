import { describe, it, expect } from "vitest";
import * as fflate from "fflate";
import { parseEpub } from "../../src/book/parse/epub.js";

function buildEpubBuffer(options?: {
  title?: string;
  author?: string;
  hasNav?: boolean;
}): Buffer {
  const title = options?.title ?? "EPUB Test Book";
  const author = options?.author ?? "Test Author";
  const hasNav = options?.hasNav ?? true;

  const files: Record<string, Uint8Array> = {
    mimetype: fflate.strToU8("application/epub+zip"),
    "META-INF/container.xml": fflate.strToU8(`<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`),
    "OEBPS/content.opf": fflate.strToU8(`<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    ${hasNav ? '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' : ""}
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`),
    "OEBPS/ch1.xhtml": fflate.strToU8(`<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Chapter 1</title></head>
  <body>
    <h1>Chapter 1</h1>
    <p>This is the first chapter text.</p>
  </body>
</html>`),
    "OEBPS/ch2.xhtml": fflate.strToU8(`<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Chapter 2</title></head>
  <body>
    <h1>Chapter 2</h1>
    <p>This is the second chapter text.</p>
  </body>
</html>`),
  };

  if (hasNav) {
    files["OEBPS/nav.xhtml"] = fflate.strToU8(`<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <body>
    <nav epub:type="toc">
      <ol>
        <li><a href="ch1.xhtml">First Chapter</a></li>
        <li><a href="ch2.xhtml">Second Chapter</a></li>
      </ol>
    </nav>
  </body>
</html>`);
  }

  const zipped = fflate.zipSync(files);
  return Buffer.from(zipped);
}

describe("parseEpub", () => {
  it("parses EPUB with nav.xhtml into structured chapters", async () => {
    const epubBuf = buildEpubBuffer({ title: "My Great Tale", author: "Jane Doe", hasNav: true });
    const book = await parseEpub(epubBuf, "tale.epub");
    expect(book.format).toBe("epub");
    expect(book.title).toBe("My Great Tale");
    expect(book.author).toBe("Jane Doe");
    expect(book.hasToc).toBe(true);
    expect(book.chapters.length).toBe(2);
    expect(book.chapters[0].title).toBe("First Chapter");
    expect(book.chapters[0].text).toContain("This is the first chapter text.");
    expect(book.chapters[1].title).toBe("Second Chapter");
    expect(book.chapters[1].text).toContain("This is the second chapter text.");
  });

  it("parses EPUB without nav as hasToc=false", async () => {
    const epubBuf = buildEpubBuffer({ hasNav: false });
    const book = await parseEpub(epubBuf, "nonav.epub");
    expect(book.hasToc).toBe(false);
    expect(book.chapters[0].title).toBe("Part 1");
    expect(book.chapters[0].text).toContain("first chapter text");
  });

  it("throws PARSE_FAILED if container.xml is missing", async () => {
    const broken = Buffer.from(fflate.zipSync({ "mimetype": fflate.strToU8("application/epub+zip") }));
    await expect(parseEpub(broken, "bad.epub")).rejects.toThrowError(
      expect.objectContaining({ code: "PARSE_FAILED" }),
    );
  });
});
