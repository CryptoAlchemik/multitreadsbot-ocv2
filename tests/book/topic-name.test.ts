import { describe, it, expect } from "vitest";
import { buildTopicName, TOPIC_NAME_MAX_CODE_POINTS } from "../../src/book/topic-name.js";
import { parseBook } from "../../src/book/parse/index.js";

const codePoints = (s: string) => Array.from(s).length;

function fb2Buffer(authorsXml: string, bookTitle: string): Buffer {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<FictionBook>
  <description><title-info>${authorsXml}<book-title>${bookTitle}</book-title></title-info></description>
  <body><section><title><p>Глава 1</p></title><p>Текст главы.</p></section></body>
</FictionBook>`;
  return Buffer.from(xml, "utf8");
}

describe("buildTopicName", () => {
  it("joins author and title with ' - ' after the speaker emoji", () => {
    expect(buildTopicName("Если кто-то его создаст", "Элиезер Юдковский")).toBe(
      "🔊 Элиезер Юдковский - Если кто-то его создаст",
    );
  });

  it("uses '🔊 <Title>' without a dash when there is no author", () => {
    expect(buildTopicName("The Hobbit")).toBe("🔊 The Hobbit");
    expect(buildTopicName("The Hobbit", "   ")).toBe("🔊 The Hobbit");
  });

  it("keeps the author and cuts the title with an ellipsis to fit 128 code points", () => {
    const longTitle = "Я".repeat(300);
    const name = buildTopicName(longTitle, "Элиезер Юдковский");
    expect(codePoints(name)).toBe(TOPIC_NAME_MAX_CODE_POINTS);
    expect(name).toBe(`🔊 Элиезер Юдковский - ${"Я".repeat(105)}…`);
  });

  it("truncates an author longer than 60 code points before the title", () => {
    const longAuthor = "А".repeat(200);
    const name = buildTopicName("Title", longAuthor);
    expect(name.startsWith(`🔊 ${"А".repeat(59)}…`)).toBe(true);
    expect(codePoints(name)).toBeLessThanOrEqual(TOPIC_NAME_MAX_CODE_POINTS);
  });

  it("caps a title-only name at 128 code points including the emoji prefix", () => {
    const name = buildTopicName("я".repeat(500));
    expect(codePoints(name)).toBe(TOPIC_NAME_MAX_CODE_POINTS);
    expect(name.endsWith("…")).toBe(true);
  });

  it("collapses newlines in title and author into one line", () => {
    expect(buildTopicName("Line one\nLine two", "Ann\nLee")).toBe("🔊 Ann Lee - Line one Line two");
  });
});

describe("parseBook author metadata", () => {
  it("takes FB2 first and last name joined by a space", async () => {
    const book = await parseBook(
      fb2Buffer("<author><first-name>Элиезер</first-name><last-name>Юдковский</last-name></author>", "Книга"),
      "book.fb2",
    );
    expect(book.author).toBe("Элиезер Юдковский");
  });

  it("joins the first two FB2 authors with ', ' and ignores the rest", async () => {
    const authors = [
      "<author><first-name>Ann</first-name><last-name>Lee</last-name></author>",
      "<author><first-name>Bob</first-name><last-name>Ray</last-name></author>",
      "<author><first-name>Cy</first-name><last-name>Dun</last-name></author>",
    ].join("");
    const book = await parseBook(fb2Buffer(authors, "Joint"), "joint.fb2");
    expect(book.author).toBe("Ann Lee, Bob Ray");
  });

  it("keeps the FB2 title from metadata and leaves author undefined when absent", async () => {
    const book = await parseBook(fb2Buffer("", "Metadata Title"), "file-name.fb2");
    expect(book.title).toBe("Metadata Title");
    expect(book.author).toBeUndefined();
  });

  it("normalizes a very long author to one line", async () => {
    const longName = "Имя\n" + "Фамилия ".repeat(40);
    const book = await parseBook(
      fb2Buffer(`<author><first-name>${longName}</first-name></author>`, "Long"),
      "long.fb2",
    );
    expect(book.author).toBeDefined();
    expect(book.author).not.toContain("\n");
    expect(codePoints(book.author ?? "")).toBeLessThanOrEqual(120);
  });

  it("returns no author for a plain text file", async () => {
    const book = await parseBook(Buffer.from("Just some text.\n\nAnother paragraph."), "notes.txt");
    expect(book.author).toBeUndefined();
  });
});
