import { describe, expect, it } from "vitest";
import { TABLE_BLOCK_MIN_LINES, removeFigureBlocks } from "../../src/book/figure-blocks.js";
import { parsePdf } from "../../src/book/parse/pdf.js";

const numericLines = (count: number): string[] => Array.from({ length: count }, (_, index) => `${index}.5% 20${10 + index}`);

describe("removeFigureBlocks captions", () => {
  it.each([
    "Таблица 3. Динамика продаж",
    "Рис. 2 Схема процесса",
    "Рисунок 4",
    "Figure 1: Growth",
    "Table 2",
    "Fig. 5 Overview",
    "РИСУНОК 1",
    "  figure 7",
  ])("removes the caption line %j", (caption) => {
    const result = removeFigureBlocks([["Body before.", caption, "Body after."]]);

    expect(result.pages[0]).toEqual(["Body before.", "Body after."]);
    expect(result.removed).toEqual([caption]);
  });

  it.each(["See Figure 1 for details", "Table of Contents", "Tablet 5 is fast", "Figures show growth", "Рисунки в книге"])(
    "keeps the line %j",
    (line) => {
      expect(removeFigureBlocks([[line]]).pages[0]).toEqual([line]);
    },
  );
});

describe("removeFigureBlocks table blocks", () => {
  it("removes a block with at least the minimum number of consecutive numeric lines", () => {
    const block = numericLines(TABLE_BLOCK_MIN_LINES);

    const result = removeFigureBlocks([["Intro text.", ...block, "Outro text."]]);

    expect(result.pages[0]).toEqual(["Intro text.", "Outro text."]);
    expect(result.removed).toEqual(block);
  });

  it("keeps a numeric block one line shorter than the minimum", () => {
    const page = ["Intro text.", ...numericLines(TABLE_BLOCK_MIN_LINES - 1), "Outro text."];

    expect(removeFigureBlocks([page]).pages[0]).toEqual(page);
  });

  it("keeps a single numeric line inside body text", () => {
    const page = ["The year was", "2024", "and it went on."];

    expect(removeFigureBlocks([page]).pages[0]).toEqual(page);
  });

  it("keeps a numbered list whose lines are mostly words", () => {
    const page = Array.from({ length: TABLE_BLOCK_MIN_LINES + 2 }, (_, index) => `${index + 12}. Бизнес-девелопмент`);

    expect(removeFigureBlocks([page]).pages[0]).toEqual(page);
  });

  it("does not join numeric lines across pages", () => {
    const half = numericLines(TABLE_BLOCK_MIN_LINES - 1);

    const result = removeFigureBlocks([["Text.", ...half], [...half, "Text."]]);

    expect(result.removed).toEqual([]);
  });

  it("splits blocks separated by a body line", () => {
    const short = numericLines(TABLE_BLOCK_MIN_LINES - 1);
    const page = [...short, "Body line between.", ...short];

    expect(removeFigureBlocks([page]).pages[0]).toEqual(page);
  });
});

describe("removeFigureBlocks neutrality", () => {
  it("returns the same pages and nothing removed when nothing matches", () => {
    const pages = [["First paragraph.", "Second paragraph."], ["Third."]];

    const result = removeFigureBlocks(pages);

    expect(result.pages).toEqual(pages);
    expect(result.removed).toEqual([]);
  });

  it("does not mutate its input", () => {
    const pages = [["Figure 1", ...numericLines(TABLE_BLOCK_MIN_LINES), "Body."]];
    const snapshot = JSON.stringify(pages);

    removeFigureBlocks(pages);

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

const textLine = (y: number, text: string): string => `BT /F1 12 Tf 50 ${y} Td (${text}) Tj ET`;

describe("PDF parsing applies the figure rule", () => {
  it("drops the caption and the numeric block but keeps the body", async () => {
    const rows = ["1.5% 2011", "2.5% 2012", "3.5% 2013", "4.5% 2014"];
    const stream = [
      textLine(700, "Body paragraph before the chart stays."),
      textLine(660, "Figure 1 Growth by year"),
      ...rows.map((row, index) => textLine(620 - index * 20, row)),
      textLine(400, "Body paragraph after the chart stays."),
    ].join("\n");

    const book = await parsePdf(buildPdf([stream]), "book.pdf");
    const text = book.chapters.map((chapter) => chapter.text).join("\n");

    expect(text).toContain("Body paragraph before the chart stays.");
    expect(text).toContain("Body paragraph after the chart stays.");
    expect(text).not.toContain("Figure 1");
    expect(text).not.toContain("2.5%");
  });
});
