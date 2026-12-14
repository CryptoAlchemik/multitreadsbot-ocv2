import { describe, expect, it } from "vitest";
import {
  RUNNING_LINE_MIN_PAGES,
  RUNNING_LINE_PAGE_FRACTION,
  isBarePageNumber,
  removeRunningLines,
} from "../../src/book/running-lines.js";
import { parseBook } from "../../src/book/parse/index.js";
import { parsePdf } from "../../src/book/parse/pdf.js";

const PAGES = RUNNING_LINE_MIN_PAGES * 2;

/** A distinct alphabetic token per page, so body lines do not collapse to one normalised form. */
const uniq = (n: number): string => `w${String.fromCharCode(97 + (n % 26))}${String.fromCharCode(97 + Math.floor(n / 26))}`;

function bookPages(build: (page: number) => string[], count = PAGES): string[][] {
  return Array.from({ length: count }, (_, index) => build(index + 1));
}

describe("isBarePageNumber", () => {
  it.each(["12", "7", "iv", "xii", "XIV", "3 из 20", "3 of 20", "Стр. 4", "стр 4", "Page 5", "p. 6", "- 7 -", "— 8 —"])(
    "accepts %j",
    (line) => expect(isBarePageNumber(line)).toBe(true),
  );

  it.each(["In 1984 it began", "Chapter 3", "I", "Mix", "mild", "3 apples", "Page", "", "12 Angry Men"])(
    "rejects %j",
    (line) => expect(isBarePageNumber(line)).toBe(false),
  );
});

describe("removeRunningLines", () => {
  it("removes a header that repeats on many pages even when its page number changes", () => {
    const pages = bookPages((n) => [`The Great Book | ${n}`, `Unique body sentence ${uniq(n)} alpha.`, `Second body line ${uniq(n)} beta.`]);

    const result = removeRunningLines(pages);

    expect(result.pages.every((page) => page.length === 2)).toBe(true);
    expect(result.pages[0]).toEqual([`Unique body sentence ${uniq(1)} alpha.`, `Second body line ${uniq(1)} beta.`]);
    expect(result.removed).toHaveLength(PAGES);
    expect(result.removed[0]).toBe("The Great Book | 1");
  });

  it("removes bare page numbers that stand alone on their line", () => {
    const pages = bookPages((n) => [`Body text ${uniq(n)} that is unique.`, `${n}`]);

    const result = removeRunningLines(pages);

    expect(result.pages.flat().some((line) => line === "1" || line === "20")).toBe(false);
    expect(result.pages[0]).toEqual([`Body text ${uniq(1)} that is unique.`]);
  });

  it("removes labelled page numbers and roman numerals", () => {
    const pages = bookPages((n) => [`Body ${uniq(n)} unique sentence.`, ["Стр. 4", "Page 5", "3 из 20", "iv"][n % 4]]);

    const result = removeRunningLines(pages);

    expect(result.pages.flat().every((line) => line.startsWith("Body"))).toBe(true);
  });

  it("keeps a numeral that is part of a sentence", () => {
    const pages = bookPages((n) => [`In 1984 the year ${uniq(n)} began.`, `${n}`]);

    const result = removeRunningLines(pages);

    expect(result.pages[0]).toEqual([`In 1984 the year ${uniq(1)} began.`]);
  });

  it("keeps a body line that repeats on only two pages", () => {
    const pages = bookPages((n) => [`Body ${uniq(n)} unique.`, n <= 2 ? "Same line twice" : `Other ${uniq(n)}.`]);

    const result = removeRunningLines(pages);

    expect(result.pages[0]).toContain("Same line twice");
    expect(result.pages[1]).toContain("Same line twice");
    expect(result.removed).toEqual([]);
  });

  it("keeps a line that repeats on fewer pages than the threshold fraction", () => {
    const below = Math.ceil(PAGES * RUNNING_LINE_PAGE_FRACTION) - 1;
    const pages = bookPages((n) => [`Body ${uniq(n)} unique.`, ...(n <= below ? ["Almost a header"] : [])]);

    expect(removeRunningLines(pages).pages.flat()).toContain("Almost a header");
  });

  it("removes a line that reaches the threshold fraction", () => {
    const atThreshold = Math.ceil(PAGES * RUNNING_LINE_PAGE_FRACTION);
    const pages = bookPages((n) => [`Body ${uniq(n)} unique.`, ...(n <= atThreshold ? ["Header at threshold"] : [])]);

    expect(removeRunningLines(pages).pages.flat()).not.toContain("Header at threshold");
  });

  it("counts a line once per page, however often it repeats on that page", () => {
    const pages = bookPages((n) => (n === 1 ? ["Echo", "Echo", "Echo", `Body ${uniq(1)}.`] : [`Body ${uniq(n)}.`]));

    expect(removeRunningLines(pages).pages[0]).toEqual(["Echo", "Echo", "Echo", `Body ${uniq(1)}.`]);
  });

  it("leaves a book below the minimum page count untouched", () => {
    const pages = bookPages((n) => ["Running Title", `Body ${uniq(n)} unique.`, `${n}`], RUNNING_LINE_MIN_PAGES - 1);

    const result = removeRunningLines(pages);

    expect(result.pages).toEqual(pages);
    expect(result.removed).toEqual([]);
  });

  it("does not mutate its input", () => {
    const pages = bookPages((n) => ["Running Title", `Body ${uniq(n)} unique.`]);
    const snapshot = JSON.stringify(pages);

    removeRunningLines(pages);

    expect(JSON.stringify(pages)).toBe(snapshot);
  });
});

function buildPdf(pageStreams: readonly string[]): Buffer {
  const objects: string[] = [];
  const kids = pageStreams.map((_, index) => `${3 + index * 2} 0 R`).join(" ");
  objects.push("<</Type /Catalog /Pages 2 0 R>>");
  objects.push(`<</Type /Pages /Kids [${kids}] /Count ${pageStreams.length}>>`);
  pageStreams.forEach((stream, index) => {
    const contentId = 4 + index * 2;
    objects.push(
      `<</Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources <</Font <</F1 ${3 + pageStreams.length * 2} 0 R>>>>>>`,
    );
    objects.push(`<</Length ${stream.length}>> stream\n${stream}\nendstream`);
  });
  objects.push("<</Type /Font /Subtype /Type1 /BaseFont /Helvetica>>");
  const body = objects.map((object, index) => `${index + 1} 0 obj ${object} endobj`).join("\n");
  return Buffer.from(`%PDF-1.4\n${body}\ntrailer <</Size ${objects.length + 1} /Root 1 0 R>>\n%%EOF`);
}

function pdfPage(n: number): string {
  return [
    `BT /F1 10 Tf 50 750 Td (Running Title ${n}) Tj ET`,
    `BT /F1 12 Tf 50 400 Td (Body paragraph ${uniq(n)} stays in the narration.) Tj ET`,
    `BT /F1 10 Tf 300 30 Td (${n}) Tj ET`,
  ].join("\n");
}

describe("PDF parsing applies the rule", () => {
  it("drops the running header and the page numbers from PDF chapter text", async () => {
    const pdf = buildPdf(Array.from({ length: PAGES }, (_, index) => pdfPage(index + 1)));

    const book = await parsePdf(pdf, "book.pdf");
    const text = book.chapters.map((chapter) => chapter.text).join("\n");

    expect(text).toContain(`Body paragraph ${uniq(1)} stays in the narration.`);
    expect(text).toContain(`Body paragraph ${uniq(PAGES)} stays in the narration.`);
    expect(text).not.toContain("Running Title");
    expect(text.split("\n").some((line) => /^\d+$/.test(line))).toBe(false);
  });

  it("keeps a short PDF untouched", async () => {
    const pdf = buildPdf(Array.from({ length: RUNNING_LINE_MIN_PAGES - 1 }, (_, index) => pdfPage(index + 1)));

    const book = await parsePdf(pdf, "short.pdf");

    expect(book.chapters.map((chapter) => chapter.text).join("\n")).toContain("Running Title");
  });

  it("does not touch plain text input, which has no pages", async () => {
    const text = Array.from({ length: PAGES }, (_, index) => `Running Title\n\nBody paragraph ${uniq(index + 1)}.\n\n${index + 1}`).join("\n\n");

    const book = await parseBook(Buffer.from(text), "book.txt");

    expect(book.chapters.map((chapter) => chapter.text).join("\n")).toContain("Running Title");
  });
});
