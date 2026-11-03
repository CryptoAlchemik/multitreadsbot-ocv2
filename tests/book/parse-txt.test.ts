import { describe, it, expect } from "vitest";
import { parseTxt } from "../../src/book/parse/txt.js";

describe("parseTxt", () => {
  it("parses utf-8 plain text", async () => {
    const content = Buffer.from("Простой русский текст.\nВторая строка.");
    const book = await parseTxt(content, "story.txt");
    expect(book.format).toBe("txt");
    expect(book.title).toBe("story");
    expect(book.hasToc).toBe(false);
    expect(book.chapters[0].title).toBe("Part 1");
    expect(book.chapters[0].text).toContain("Простой русский текст.");
  });

  it("decodes windows-1251 text", async () => {
    // "Привет мир" in windows-1251: CF F0 E8 E2 E5 F2 20 EC E8 F0
    const cp1251Bytes = Buffer.from([
      0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, 0x20, 0xec, 0xe8, 0xf0,
    ]);
    const book = await parseTxt(cp1251Bytes, "cp1251.txt");
    expect(book.chapters[0].text).toBe("Привет мир");
  });

  it("decodes utf-16le with BOM", async () => {
    const str = "Текст в UTF-16";
    const utf16Buf = Buffer.from("\uFEFF" + str, "utf16le");
    const book = await parseTxt(utf16Buf, "utf16.txt");
    expect(book.chapters[0].text).toBe(str);
  });

  it("throws EMPTY_BOOK on empty or whitespace content", async () => {
    await expect(parseTxt(Buffer.from("   \n\n\t  "), "empty.txt")).rejects.toThrowError(
      expect.objectContaining({ code: "EMPTY_BOOK" }),
    );
  });
});
