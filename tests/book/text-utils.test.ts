import { describe, it, expect } from "vitest";
import {
  formatDuration,
  sanitizeSourceFileName,
  truncateCodePoints,
} from "../../src/book/text-utils.js";

describe("text-utils", () => {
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
