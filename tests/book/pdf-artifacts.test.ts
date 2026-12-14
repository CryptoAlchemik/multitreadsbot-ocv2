import { describe, expect, it } from "vitest";
import { pageLinesFromItems } from "../../src/book/parse/pdf-lines.js";
import { parsePdf } from "../../src/book/parse/pdf.js";

const begin = (tag: string) => ({ type: "beginMarkedContentProps", tag, id: null });
const end = () => ({ type: "endMarkedContent" });
const text = (str: string, hasEOL = true) => ({ str, hasEOL });

describe("pageLinesFromItems", () => {
  it("builds lines from hasEOL as before when there is no marked content", () => {
    const result = pageLinesFromItems([text("First", false), text("line"), text("Second line")]);

    expect(result).toEqual({ lines: ["First line", "Second line"], artifactItems: 0 });
  });

  it("drops text inside an Artifact and counts it", () => {
    const items = [
      begin("Artifact"),
      text("Running Title 7"),
      end(),
      begin("P"),
      text("Body paragraph."),
      end(),
      begin("Artifact"),
      text("7"),
      end(),
    ];

    const result = pageLinesFromItems(items);

    expect(result.lines.filter(Boolean)).toEqual(["Body paragraph."]);
    expect(result.artifactItems).toBe(2);
  });

  it("drops text of a span nested inside an Artifact", () => {
    const items = [begin("Artifact"), begin("Span"), text("Nested header"), end(), end(), begin("P"), text("Body."), end()];

    const result = pageLinesFromItems(items);

    expect(result.lines.filter(Boolean)).toEqual(["Body."]);
    expect(result.artifactItems).toBe(1);
  });

  it("keeps text after the Artifact has closed", () => {
    const result = pageLinesFromItems([begin("Artifact"), end(), text("After.")]);

    expect(result.lines.filter(Boolean)).toEqual(["After."]);
    expect(result.artifactItems).toBe(0);
  });

  it("does not count blank artifact items", () => {
    const result = pageLinesFromItems([begin("Artifact"), text(" ", false), text("", true), end(), text("Body.")]);

    expect(result.artifactItems).toBe(0);
  });

  it("ends the current line at an artifact item that closes it", () => {
    const result = pageLinesFromItems([text("Body start", false), begin("Artifact"), text("Footer"), end(), text("Next line")]);

    expect(result.lines.filter(Boolean)).toEqual(["Body start", "Next line"]);
  });

  it("keeps text in a non-Artifact tag", () => {
    const result = pageLinesFromItems([begin("Figure"), text("Chart label"), end()]);

    expect(result.lines.filter(Boolean)).toEqual(["Chart label"]);
    expect(result.artifactItems).toBe(0);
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

const textLine = (y: number, str: string): string => `BT /F1 12 Tf 50 ${y} Td (${str}) Tj ET`;
const artifact = (type: string, y: number, str: string): string => `/Artifact <</Type /${type}>> BDC ${textLine(y, str)} EMC`;

describe("PDF parsing drops tagged pagination artifacts", () => {
  it("removes Pagination, Header and Footer artifacts on a short book where the heuristic does not apply", async () => {
    const pages = [1, 2, 3].map((n) =>
      [
        artifact("Pagination", 760, `Tagged Header ${n}`),
        textLine(400, `Body paragraph number ${n} stays.`),
        artifact("Pagination", 30, `${n}`),
      ].join("\n"),
    );

    const book = await parsePdf(buildPdf(pages), "tagged.pdf");
    const joined = book.chapters.map((chapter) => chapter.text).join("\n");

    expect(joined).toContain("Body paragraph number 1 stays.");
    expect(joined).toContain("Body paragraph number 3 stays.");
    expect(joined).not.toContain("Tagged Header");
  });

  it("keeps the same text in an untagged short book", async () => {
    const pages = [1, 2, 3].map((n) => [textLine(760, `Plain Header ${n}`), textLine(400, `Body paragraph number ${n} stays.`)].join("\n"));

    const book = await parsePdf(buildPdf(pages), "plain.pdf");

    expect(book.chapters.map((chapter) => chapter.text).join("\n")).toContain("Plain Header 1");
  });
});
