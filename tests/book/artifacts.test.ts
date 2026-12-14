import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { removeFigureBlocks, TABLE_BLOCK_MIN_LINES } from "../../src/book/figure-blocks.js";
import { parsePdf } from "../../src/book/parse/pdf.js";
import { artifactLabel, buildArtifacts, hasUndeliveredArtifacts, readArtifacts, writeArtifacts, type BookArtifact } from "../../src/book/artifacts.js";
import type { FigureBlock } from "../../src/book/types.js";
import { t } from "../../src/i18n/index.js";
import { useIsolatedScratchDir } from "../helpers/isolated-scratch.js";

const numericLines = (count: number): string[] => Array.from({ length: count }, (_, index) => `${index}.5% 20${10 + index}`);

function block(overrides: Partial<FigureBlock>): FigureBlock {
  return { id: "f1-1", page: 1, kind: "figure", caption: "", text: "1 2 3", nearbyText: "", ...overrides };
}

describe("artifact caption markers", () => {
  it.each(["EXHIBIT 1", "Exhibit 12: Growth", "График 3. Динамика", "Диаграмма 2 — доли", "Chart 4", "Graph 5: Prices"])(
    "cuts the caption line %j and records it as a chart",
    (caption) => {
      const result = removeFigureBlocks([["Body before.", caption, "Body after."]]);

      expect(result.pages[0]).toEqual(["Body before.", "Body after."]);
      expect(result.records[0]).toMatchObject({ kind: "chart", caption });
    },
  );

  it.each([
    "this report, see Exhibit 1 .)",
    "(See Exhibit 2 .) Regional variation is still",
    "Exhibit 3 shows that trade collapses by 2050.",
    "Chart 2 of the report explains this further.",
    "The chart shows how GDP grows over time.",
  ])("keeps the body line %j that mentions a chart", (line) => {
    const result = removeFigureBlocks([[line]]);

    expect(result.pages[0]).toEqual([line]);
    expect(result.records).toEqual([]);
  });
});

describe("buildArtifacts", () => {
  const chapters = [
    { index: 0, title: "Intro" },
    { index: 1, title: "Scenarios" },
  ];

  it("gives every artifact a chapter and a page", () => {
    const artifacts = buildArtifacts(
      [block({ id: "f3-1", page: 3, chapterIndex: 1 }), block({ id: "f9-1", page: 9, kind: "table", caption: "Table 1", chapterIndex: 0 })],
      chapters,
    );

    expect(artifacts).toEqual([
      expect.objectContaining({ id: "f3-1", page: 3, chapterIndex: 1, chapterTitle: "Scenarios", kind: "figure", status: "pending" }),
      expect.objectContaining({ id: "f9-1", page: 9, chapterIndex: 0, chapterTitle: "Intro", kind: "table", status: "pending" }),
    ]);
    for (const artifact of artifacts) {
      expect(artifact).toHaveProperty("chapterIndex");
      expect(artifact.page).toBeGreaterThan(0);
    }
  });

  it("keeps an unmapped artifact with a null chapter", () => {
    const [artifact] = buildArtifacts([block({ chapterIndex: null })], chapters);

    expect(artifact).toMatchObject({ chapterIndex: null, chapterTitle: null, page: 1 });
  });

  it("merges the caption-less blocks of a page into the page chart", () => {
    const artifacts = buildArtifacts(
      [
        block({ id: "f6-1", page: 6, text: "1850 1875", chapterIndex: 0 }),
        block({ id: "f6-2", page: 6, kind: "chart", caption: "EXHIBIT 1", text: "", chapterIndex: 0 }),
        block({ id: "f6-3", page: 6, text: "0.0% 1.0%", chapterIndex: 0 }),
      ],
      chapters,
    );

    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]).toMatchObject({ id: "f6-2", kind: "chart", caption: "EXHIBIT 1" });
    expect(artifacts[0]?.text).toContain("1850 1875");
    expect(artifacts[0]?.text).toContain("0.0% 1.0%");
  });

  it("labels an artifact with its chapter and page, or with the page alone", () => {
    const [mapped, unmapped] = buildArtifacts(
      [block({ id: "f47-1", page: 47, kind: "chart", caption: "Chart 1", chapterIndex: 1 }), block({ id: "f50-1", page: 50, chapterIndex: null })],
      chapters,
    );

    expect(artifactLabel(mapped!)).toBe(t("book.artifact.label", { chapter: 2, page: 47, kind: t("book.artifact.kind.chart") }));
    expect(artifactLabel(unmapped!)).toBe(t("book.artifact.label_page", { page: 50, kind: t("book.artifact.kind.figure") }));
  });
});

describe("PDF parsing maps artifacts to chapters", () => {
  it("assigns the chapter of a TOC-less PDF to every record", async () => {
    const stream = [
      textLine(700, "Body paragraph before the chart stays."),
      textLine(660, "EXHIBIT 1"),
      ...numericLines(TABLE_BLOCK_MIN_LINES).map((row, index) => textLine(620 - index * 20, row)),
      textLine(400, "Body paragraph after the chart stays."),
    ].join("\n");

    const book = await parsePdf(buildPdf([stream]), "book.pdf");

    expect(book.figureBlocks?.length).toBeGreaterThan(0);
    for (const record of book.figureBlocks ?? []) expect(record.chapterIndex).toBe(0);
  });
});

describe("artifacts file", () => {
  useIsolatedScratchDir();

  it("reads an empty list when the book has no artifacts file", async () => {
    const dir = fs.mkdtempSync(path.join(process.env.OPENCODE_SCRATCH_DIR ?? "", "a-"));

    expect(await readArtifacts(dir)).toEqual([]);
    expect(hasUndeliveredArtifacts(dir)).toBe(false);
  });

  it("reports undelivered artifacts until every one is delivered", async () => {
    const dir = fs.mkdtempSync(path.join(process.env.OPENCODE_SCRATCH_DIR ?? "", "a-"));
    const [artifact] = buildArtifacts([block({ chapterIndex: 0 })], [{ index: 0, title: "One" }]);
    await writeArtifacts(dir, [artifact!]);

    expect(hasUndeliveredArtifacts(dir)).toBe(true);
    const delivered: BookArtifact = { ...artifact!, status: "delivered" };
    await writeArtifacts(dir, [delivered]);
    expect(hasUndeliveredArtifacts(dir)).toBe(false);
    expect(await readArtifacts(dir)).toEqual([delivered]);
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

function textLine(y: number, text: string): string {
  return `BT /F1 12 Tf 50 ${y} Td (${text}) Tj ET`;
}
