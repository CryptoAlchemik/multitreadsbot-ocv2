import { describe, it, expect } from "vitest";
import * as fflate from "fflate";
import { parseFb2 } from "../../src/book/parse/fb2.js";

function makeFb2Xml(options: {
  title?: string;
  authorFirst?: string;
  authorLast?: string;
  sections?: { title: string; text: string }[];
  plainText?: string;
  encoding?: string;
}): string {
  const enc = options.encoding ?? "utf-8";
  const title = options.title ?? "Тестовая Книга";
  const author =
    options.authorFirst || options.authorLast
      ? `<author><first-name>${options.authorFirst ?? ""}</first-name><last-name>${options.authorLast ?? ""}</last-name></author>`
      : "";

  let bodyContent = "";
  if (options.sections && options.sections.length > 0) {
    bodyContent = options.sections
      .map(
        (s) =>
          `<section><title><p>${s.title}</p></title><p>${s.text}</p></section>`,
      )
      .join("\n");
  } else {
    bodyContent = `<p>${options.plainText ?? "Простой текст без глав."}</p>`;
  }

  return `<?xml version="1.0" encoding="${enc}"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0">
  <description>
    <title-info>
      <book-title>${title}</book-title>
      ${author}
    </title-info>
  </description>
  <body>
    ${bodyContent}
  </body>
</FictionBook>`;
}

describe("parseFb2", () => {
  it("parses FB2 with sections and metadata into chapters", async () => {
    const xml = makeFb2Xml({
      title: "Приключения Шерлока",
      authorFirst: "Артур",
      authorLast: "Дойл",
      sections: [
        { title: "Глава 1. Скандал в Богемии", text: "Для Шерлока Холмса она всегда оставалась Той Женщиной." },
        { title: "Глава 2. Союз рыжих", text: "Однажды осенью прошлого года я зашел к Холмсу." },
      ],
    });

    const book = await parseFb2(Buffer.from(xml), "sherlock.fb2");
    expect(book.format).toBe("fb2");
    expect(book.title).toBe("Приключения Шерлока");
    expect(book.author).toBe("Артур Дойл");
    expect(book.hasToc).toBe(true);
    expect(book.chapters.length).toBe(2);
    expect(book.chapters[0].title).toBe("Глава 1. Скандал в Богемии");
    expect(book.chapters[0].text).toContain("Для Шерлока Холмса");
  });

  it("handles fb2.zip archives", async () => {
    const xml = makeFb2Xml({
      title: "Архивная Книга",
      sections: [{ title: "Часть 1", text: "Текст внутри архива." }],
    });
    const zipData = fflate.zipSync({
      "book.fb2": fflate.strToU8(xml),
    });

    const book = await parseFb2(Buffer.from(zipData), "archive.fb2.zip");
    expect(book.title).toBe("Архивная Книга");
    expect(book.chapters.length).toBe(1);
    expect(book.chapters[0].text).toBe("Текст внутри архива.");
  });

  it("parses FB2 without sections as hasToc=false", async () => {
    const xml = makeFb2Xml({
      title: "Повесть без глав",
      plainText: "Непрерывный поток мыслей и текста без разделения на разделы.",
    });

    const book = await parseFb2(Buffer.from(xml), "stream.fb2");
    expect(book.hasToc).toBe(false);
    expect(book.chapters[0].title).toBe("Part 1");
  });

  it("throws EMPTY_BOOK when FB2 has empty body", async () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?><FictionBook><description><title-info><book-title>Empty</book-title></title-info></description><body></body></FictionBook>`;
    await expect(parseFb2(Buffer.from(xml), "empty.fb2")).rejects.toThrowError(
      expect.objectContaining({ code: "EMPTY_BOOK" }),
    );
  });
});
