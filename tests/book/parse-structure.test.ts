import { describe, it, expect } from "vitest";
import * as fflate from "fflate";
import { parseFb2 } from "../../src/book/parse/fb2.js";
import { parseEpub } from "../../src/book/parse/epub.js";
import { BOOK_CHAPTER_MAX_CHARS } from "../../src/book/types.js";

/** Builds a deterministic Russian-ish paragraph of roughly `size` characters. */
function paragraphs(label: string, size: number): string {
  const sentence = `${label} это предложение номер, которое повторяется для длины текста. `;
  let out = "";
  while (out.length < size) out += sentence;
  return out.slice(0, size).trim();
}

function fb2Body(parts: string[]): string {
  return parts.join("\n");
}

function makeFb2(body: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0">
  <description><title-info><book-title>Структурная книга</book-title></title-info></description>
  <body>
${body}
  </body>
</FictionBook>`;
}

function section(title: string | null, inner: string): string {
  const head = title === null ? "" : `<title><p>${title}</p></title>`;
  return `<section>${head}${inner}</section>`;
}

const FRONT_MATTER = paragraphs("Титульная страница, посвящение и авторские права", 600);

describe("FB2 structure", () => {
  it("does not voice titleless front matter as 'Chapter 1' and merges it forward", async () => {
    const body = fb2Body([
      section(null, `<p>${FRONT_MATTER}</p>`),
      section("Введение", `<p>${paragraphs("Введение", 19_000)}</p>`),
      section("Глава 1", `<p>${paragraphs("Первая глава", 8_000)}</p>`),
    ]);

    const book = await parseFb2(Buffer.from(makeFb2(body)), "front.fb2");

    expect(book.hasToc).toBe(true);
    const titles = book.chapters.map((c) => c.title);
    expect(titles).not.toContain("Chapter 1");
    expect(titles[0]).toBe("Введение");
    expect(book.chapters[0].text.startsWith(FRONT_MATTER.slice(0, 80))).toBe(true);
  });

  it("splits nested sections: 'Часть I' with three 'Глава' children become separate chapters", async () => {
    const body = fb2Body([
      section("Введение", `<p>${paragraphs("Введение", 19_000)}</p>`),
      section(
        "Часть I",
        [1, 2, 3]
          .map((n) => section(`Глава ${n}`, `<p>${paragraphs(`Глава ${n}`, 10_000)}</p>`))
          .join("\n"),
      ),
    ]);

    const book = await parseFb2(Buffer.from(makeFb2(body)), "nested.fb2");

    const titles = book.chapters.map((c) => c.title);
    expect(titles).toEqual([
      "Введение",
      "Часть I. Глава 1",
      "Часть I. Глава 2",
      "Часть I. Глава 3",
    ]);
    const nested = book.chapters.slice(1);
    for (const ch of nested) {
      expect(ch.text.length).toBeGreaterThan(9_000);
      expect(ch.text.length).toBeLessThan(11_000);
    }
  });

  it("never produces a chapter larger than BOOK_CHAPTER_MAX_CHARS", async () => {
    const body = fb2Body([
      section("Огромная глава", `<p>${paragraphs("Огромная", 95_000)}</p>`),
    ]);

    const book = await parseFb2(Buffer.from(makeFb2(body)), "huge.fb2");

    expect(book.chapters.length).toBeGreaterThan(1);
    for (const ch of book.chapters) {
      expect(ch.text.length).toBeLessThanOrEqual(BOOK_CHAPTER_MAX_CHARS);
    }
    expect(book.chapters[0].title).toMatch(/^Огромная глава \(part 1\/\d+\)$/);
  });

  it("keeps a parent's own intro as a chapter when the parent has a title", async () => {
    const body = fb2Body([
      section(
        "Часть II",
        `<p>${paragraphs("Вступление части", 3_000)}</p>` +
          section("Глава 1", `<p>${paragraphs("Глава один", 4_000)}</p>`),
      ),
    ]);

    const book = await parseFb2(Buffer.from(makeFb2(body)), "intro.fb2");

    // The intro is voiced in order: as its own titled chapter, or prepended to the first child.
    expect(book.chapters.map((c) => c.title)).toEqual(["Часть II", "Часть II. Глава 1"]);
    expect(book.chapters[0].text).toContain("Вступление части");
    expect(book.chapters[1].text).toContain("Глава один");
  });
});

describe("EPUB TOC slicing", () => {
  function buildEpubWithAnchors(): Buffer {
    const chapters = [
      { id: "c1", title: "Глава 1", size: 12_000 },
      { id: "c2", title: "Глава 2", size: 9_000 },
      { id: "c3", title: "Глава 3", size: 7_000 },
    ];
    const bodyHtml = chapters
      .map((c) => `<h2 id="${c.id}">${c.title}</h2><p>${paragraphs(c.title, c.size)}</p>`)
      .join("\n");
    const navItems = chapters
      .map((c) => `<li><a href="book.xhtml#${c.id}">${c.title}</a></li>`)
      .join("\n");

    return Buffer.from(
      fflate.zipSync({
        mimetype: fflate.strToU8("application/epub+zip"),
        "META-INF/container.xml": fflate.strToU8(`<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`),
        "OEBPS/content.opf": fflate.strToU8(`<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Single File</dc:title></metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="book" href="book.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="book"/></spine>
</package>`),
        "OEBPS/nav.xhtml": fflate.strToU8(`<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body><nav epub:type="toc" xmlns:epub="http://www.idpf.org/2007/ops"><ol>${navItems}</ol></nav></body></html>`),
        "OEBPS/book.xhtml": fflate.strToU8(`<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body>${bodyHtml}</body></html>`),
      }),
    );
  }

  it("slices each TOC chapter up to the next anchor instead of to the end of the file", async () => {
    const book = await parseEpub(buildEpubWithAnchors(), "single.epub");

    expect(book.hasToc).toBe(true);
    expect(book.chapters.map((c) => c.title)).toEqual(["Глава 1", "Глава 2", "Глава 3"]);
    expect(book.chapters[0].text).toContain("Глава 1");
    expect(book.chapters[0].text).not.toContain("Глава 2");
    expect(book.chapters[1].text).not.toContain("Глава 3");
    expect(book.chapters[2].text).toContain("Глава 3");
    expect(book.chapters[0].text.length).toBeLessThan(13_000);
  });
});
