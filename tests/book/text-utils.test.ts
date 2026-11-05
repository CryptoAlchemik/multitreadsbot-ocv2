import { describe, it, expect } from "vitest";
import {
  formatDuration,
  formatChapterAudioFileName,
  sanitizeSourceFileName,
  truncateCodePoints,
} from "../../src/book/text-utils.js";

describe("text-utils", () => {
  describe("formatChapterAudioFileName", () => {
    it("formats the chapter and optional localized part in a Unicode filename", () => {
      expect(formatChapterAudioFileName({ chapterNumber: 3, chapterTitle: "The Long Road", bookTitle: "My Book" })).toBe("03 The Long Road - My Book.ogg");
      expect(formatChapterAudioFileName({ chapterNumber: 3, chapterTitle: "The Long Road", bookTitle: "My Book", part: { label: "part", number: 2 } })).toBe("03 The Long Road - part 2 - My Book.ogg");
      expect(formatChapterAudioFileName({ chapterNumber: 3, chapterTitle: "読みたい本", bookTitle: "旅" })).toBe("03 読みたい本 - 旅.ogg");
    });

    it("sanitizes unsafe characters and preserves identifiers under the Unicode cap", () => {
      const name = formatChapterAudioFileName({
        chapterNumber: 3,
        chapterTitle: `A/${"章".repeat(240)}\n`,
        bookTitle: "My:Book",
        part: { label: "part", number: 12 },
      });
      expect(name).toContain("03 A");
      expect(name).toContain(" - part 12 - My Book.ogg");
      expect(Array.from(name).length).toBeLessThanOrEqual(180);
      expect(name).not.toMatch(/[\/\\\n:]/);
    });

    it("keeps the whole name under the cap when the book title is very long", () => {
      const name = formatChapterAudioFileName({
        chapterNumber: 3,
        chapterTitle: "The Long Road",
        bookTitle: "B".repeat(400),
        part: { label: "part", number: 2 },
      });
      expect(Array.from(name).length).toBeLessThanOrEqual(180);
      expect(name.startsWith("03 ")).toBe(true);
      expect(name.endsWith(".ogg")).toBe(true);
    });
  });
  describe("sanitizeSourceFileName", () => {
    it("strips path traversal and replaces non-alphanumeric characters", () => {
      expect(sanitizeSourceFileName("../../etc/passwd", "txt")).toBe("passwd");
      expect(sanitizeSourceFileName("../../../evil/script.sh", "epub")).toBe("script.sh");
      expect(sanitizeSourceFileName("my book (vol. 1) [draft].epub", "epub")).toBe(
        "my_book__vol._1___draft_.epub",
      );
    });

    it("falls back to source.<ext> on empty or dangerous input", () => {
      expect(sanitizeSourceFileName(undefined, "txt")).toBe("source.txt");
      expect(sanitizeSourceFileName("", "epub")).toBe("source.epub");
      expect(sanitizeSourceFileName(".", "fb2")).toBe("source.fb2");
      expect(sanitizeSourceFileName("..", "pdf")).toBe("source.pdf");
      expect(sanitizeSourceFileName("___...---", "txt")).toBe("source.txt");
    });
  });

  describe("truncateCodePoints", () => {
    it("preserves strings shorter than or equal to maxLen", () => {
      expect(truncateCodePoints("Hello", 10)).toBe("Hello");
      expect(truncateCodePoints("🔊 Test", 10)).toBe("🔊 Test");
    });

    it("truncates by unicode code points without breaking surrogate pairs", () => {
      // "🔊" is 2 UTF-16 code units, but 1 code point
      const emojis = "🔊".repeat(50);
      const truncated = truncateCodePoints(emojis, 10);
      expect(Array.from(truncated).length).toBe(10);
      expect(truncated).toBe("🔊".repeat(10));
    });

    it("appends ellipsis correctly within maxLen code points limit", () => {
      const text = "A".repeat(100);
      const truncated = truncateCodePoints(text, 10, "…");
      expect(Array.from(truncated).length).toBe(10);
      expect(truncated).toBe("A".repeat(9) + "…");
    });
  });

  describe("formatDuration", () => {
    it("formats minutes and seconds", () => {
      expect(formatDuration(45)).toBe("0:45");
      expect(formatDuration(125)).toBe("2:05");
      expect(formatDuration(3665)).toBe("1:01:05");
    });
  });
});
