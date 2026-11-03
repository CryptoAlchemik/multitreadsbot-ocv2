import { describe, it, expect } from "vitest";
import { formatToc, splitTocForMessages } from "../../src/book/toc.js";
import type { ParsedBook } from "../../src/book/types.js";

describe("formatToc", () => {
  it("returns empty string when hasToc is false", () => {
    const book: ParsedBook = {
      format: "txt",
      title: "Test Book",
      hasToc: false,
      chapters: [{ index: 0, title: "Part 1", text: "Some text" }],
    };
    expect(formatToc(book)).toBe("");
  });

  it("formats numbered list with formatted char count", () => {
    const book: ParsedBook = {
      format: "fb2",
      title: "War and Peace",
      hasToc: true,
      chapters: [
        { index: 0, title: "Chapter 1", text: "x".repeat(12400) },
        { index: 1, title: "Chapter 2", text: "y".repeat(500) },
      ],
    };
    const res = formatToc(book);
    expect(res).toBe("1. Chapter 1 (12 400 chars)\n2. Chapter 2 (500 chars)");
  });

  it("truncates with '… and N more' when exceeding maxLength", () => {
    const chapters = Array.from({ length: 10 }, (_, i) => ({
      index: i,
      title: `Long Chapter Title Number ${i + 1}`,
      text: "word ".repeat(100),
    }));
    const book: ParsedBook = {
      format: "epub",
      title: "Many Chapters",
      hasToc: true,
      chapters,
    };
    const res = formatToc(book, 120);
    expect(res).toContain("… and ");
    expect(res.length).toBeLessThanOrEqual(120);
  });
});

describe("splitTocForMessages", () => {
  it("returns single item when text fits in limit", () => {
    const text = "1. Ch 1 (100 chars)\n2. Ch 2 (200 chars)";
    expect(splitTocForMessages(text, 1000)).toEqual([text]);
  });

  it("splits along line boundaries when text exceeds limit", () => {
    const lines = Array.from({ length: 6 }, (_, i) => `${i + 1}. Chapter Title ${i + 1}`);
    const text = lines.join("\n");
    const parts = splitTocForMessages(text, 50);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) {
      expect(p.length).toBeLessThanOrEqual(50);
    }
    expect(parts.join("\n")).toBe(text);
  });
});
