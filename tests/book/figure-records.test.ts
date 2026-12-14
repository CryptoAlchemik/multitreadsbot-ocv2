import { describe, expect, it } from "vitest";
import {
  FIGURE_BLOCK_NEARBY_MAX_CHARS,
  FIGURE_BLOCK_TEXT_MAX_CHARS,
  TABLE_BLOCK_MIN_LINES,
  removeFigureBlocks,
} from "../../src/book/figure-blocks.js";
import { parsePdf } from "../../src/book/parse/pdf.js";

const numericLines = (count: number): string[] => Array.from({ length: count }, (_, index) => `${index}.5% 20${10 + index}`);

describe("removeFigureBlocks records", () => {
  it("returns one table record per caption with its block, page, id and nearby text", () => {
    const block = numericLines(TABLE_BLOCK_MIN_LINES);
    const pages = [["Page one body."], ["Before the table.", "Таблица 3. Динамика продаж", ...block, "After the table."]];

    const { records } = removeFigureBlocks(pages);

    expect(records).toEqual([
      {
        id: "f2-1",
        page: 2,
        kind: "table",
        caption: "Таблица 3. Динамика продаж",
        text: block.join("\n"),
        nearbyText: "Before the table.\n\nAfter the table.",
      },
    ]);
  });

  it.each([
    ["Рис. 2 Схема", "figure"],
    ["Figure 1: Growth", "figure"],
    ["Fig. 5 Overview", "figure"],
    ["Table 2", "table"],
    ["Таблица 1", "table"],
  ])("classifies the caption %j as %s", (caption, kind) => {
    const { records } = removeFigureBlocks([[caption]]);

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ kind, caption, text: "" });
  });

  it("makes a block without a caption a figure record with an empty caption", () => {
    const block = numericLines(TABLE_BLOCK_MIN_LINES);

    const { records } = removeFigureBlocks([["Body.", ...block]]);

    expect(records).toEqual([{ id: "f1-1", page: 1, kind: "figure", caption: "", text: block.join("\n"), nearbyText: "Body.\n\n" }]);
  });

  it("numbers the records on one page from 1 in page order", () => {
    const block = numericLines(TABLE_BLOCK_MIN_LINES);

    const { records } = removeFigureBlocks([["Figure 1", ...block, "Middle body.", "Table 2", ...block, "End."]]);

    expect(records.map((record) => record.id)).toEqual(["f1-1", "f1-2"]);
    expect(records.map((record) => record.kind)).toEqual(["figure", "table"]);
  });

  it("keeps every id within a Telegram callback_data budget", () => {
    const { records } = removeFigureBlocks([["Figure 1"], ...Array.from({ length: 9998 }, () => []), ["Figure 2"]]);

    expect(records.at(-1)?.id).toBe("f10000-1");
    expect(Buffer.byteLength(records.at(-1)?.id ?? "")).toBeLessThanOrEqual(16);
  });

  it("cuts text and nearby text to the named maximums", () => {
    const long = "word ".repeat(FIGURE_BLOCK_NEARBY_MAX_CHARS);
    const rows = Array.from({ length: TABLE_BLOCK_MIN_LINES + FIGURE_BLOCK_TEXT_MAX_CHARS }, () => "1.5% 2011");

    const { records } = removeFigureBlocks([[long, ...rows, long]]);
    const [before = "", after = ""] = (records[0]?.nearbyText ?? "").split("\n\n");

    expect(records[0]?.text.length).toBeLessThanOrEqual(FIGURE_BLOCK_TEXT_MAX_CHARS);
    expect(before.length).toBeLessThanOrEqual(FIGURE_BLOCK_NEARBY_MAX_CHARS);
    expect(after.length).toBeLessThanOrEqual(FIGURE_BLOCK_NEARBY_MAX_CHARS);
    expect(before.length).toBeGreaterThan(0);
  });

  it("returns no record when nothing is removed", () => {
    expect(removeFigureBlocks([["Plain body.", "2024", "More body."]]).records).toEqual([]);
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

describe("PDF parsing returns the figure records", () => {
  it("returns the record of a captioned chart while the narration drops it", async () => {
    const rows = ["1.5% 2011", "2.5% 2012", "3.5% 2013", "4.5% 2014"];
    const stream = [
      textLine(700, "Body paragraph before the chart stays."),
      textLine(660, "Figure 1 Growth by year"),
      ...rows.map((row, index) => textLine(620 - index * 20, row)),
      textLine(400, "Body paragraph after the chart stays."),
    ].join("\n");

    const book = await parsePdf(buildPdf([stream]), "book.pdf");

    expect(book.figureBlocks).toHaveLength(1);
    expect(book.figureBlocks?.[0]).toMatchObject({ id: "f1-1", page: 1, kind: "figure", caption: "Figure 1 Growth by year" });
    expect(book.figureBlocks?.[0]?.text).toContain("2.5% 2012");
    expect(book.figureBlocks?.[0]?.nearbyText).toContain("Body paragraph before the chart stays.");
    expect(book.figureBlocks?.[0]?.nearbyText).toContain("Body paragraph after the chart stays.");
  });

  it("leaves figureBlocks unset when the PDF has no figure or table", async () => {
    const book = await parsePdf(buildPdf([textLine(700, "Only body text here.")]), "plain.pdf");

    expect(book.figureBlocks).toBeUndefined();
    expect(book.chapters.map((chapter) => chapter.text).join("\n")).toContain("Only body text here.");
  });
});
