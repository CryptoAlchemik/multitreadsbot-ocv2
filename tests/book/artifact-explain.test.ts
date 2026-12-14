import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

vi.mock("../../src/server/client-scope.js", () => ({
  getClientForScope: vi.fn(),
}));
vi.mock("../../src/model/capabilities.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/model/capabilities.js")>();
  return { ...actual, getModelCapabilities: vi.fn() };
});
vi.mock("../../src/opencode/one-shot.js", () => ({ runOneShotPrompt: vi.fn() }));
vi.mock("../../src/book/artifact-render.js", () => ({ renderArtifactPage: vi.fn() }));

import { config } from "../../src/config.js";
import { getModelCapabilities } from "../../src/model/capabilities.js";
import { runOneShotPrompt } from "../../src/opencode/one-shot.js";
import { renderArtifactPage } from "../../src/book/artifact-render.js";
import { getClientForScope } from "../../src/server/client-scope.js";
import { ARTIFACT_EXPLAIN_TIMEOUT_MS, explainArtifact } from "../../src/book/artifact-explain.js";
import type { BookArtifact } from "../../src/book/artifacts.js";
import type { StoredBookState } from "../../src/book/progress.js";
import { useIsolatedScratchDir } from "../helpers/isolated-scratch.js";

const TRANSLATOR = { providerID: "cliproxy", modelID: "vision-model" };
const FIGURE_MODEL = { providerID: "cliproxy", modelID: "figure-model" };

function capabilities(input: string[]) {
  return { input, output: ["text"] } as unknown as Awaited<ReturnType<typeof getModelCapabilities>>;
}

function artifact(overrides: Partial<BookArtifact> = {}): BookArtifact {
  return {
    id: "f6-1",
    chapterIndex: 0,
    chapterTitle: "Part 1",
    page: 6,
    kind: "chart",
    caption: "EXHIBIT 1",
    text: "1.0% 2050",
    nearbyText: "GDP growth over time",
    status: "pending",
    ...overrides,
  };
}

describe("explainArtifact", () => {
  const root = useIsolatedScratchDir();
  let bookDir: string;
  let book: StoredBookState;
  const savedFigureModel = config.pdf.figureModel;

  beforeEach(() => {
    vi.clearAllMocks();
    bookDir = path.join(root(), "book", "b1");
    fs.mkdirSync(bookDir, { recursive: true });
    fs.writeFileSync(path.join(bookDir, "source.pdf"), "%PDF");
    book = {
      id: "b1",
      chatId: -100,
      threadId: 5,
      userId: 1,
      title: "Book",
      format: "pdf",
      sourcePath: path.join(bookDir, "source.pdf"),
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      translatorModel: TRANSLATOR,
      updatedAt: Date.now(),
    };
    vi.mocked(getClientForScope).mockResolvedValue({ client: {} } as unknown as Awaited<ReturnType<typeof getClientForScope>>);
    vi.mocked(renderArtifactPage).mockResolvedValue(Buffer.from("jpeg-bytes"));
    vi.mocked(runOneShotPrompt).mockResolvedValue("  The chart shows growth.  ");
  });

  afterEach(() => {
    config.pdf.figureModel = savedFigureModel;
  });

  it("sends the page image when the translator model supports images", async () => {
    vi.mocked(getModelCapabilities).mockResolvedValue(capabilities(["text", "image"]));

    const result = await explainArtifact(artifact(), book, bookDir);

    const call = vi.mocked(runOneShotPrompt).mock.calls[0]?.[0];
    expect(call?.selection).toMatchObject(TRANSLATOR);
    expect(call?.files).toEqual([{ uri: `data:image/jpeg;base64,${Buffer.from("jpeg-bytes").toString("base64")}`, name: "f6-1.jpg" }]);
    expect(call?.timeoutMs).toBe(ARTIFACT_EXPLAIN_TIMEOUT_MS);
    expect(result).toMatchObject({ explanation: "The chart shows growth.", textOnly: false, model: TRANSLATOR });
    expect(result.imagePath && fs.existsSync(result.imagePath)).toBe(true);
  });

  it("falls back to text only with the flag when no model supports images", async () => {
    config.pdf.figureModel = null;
    vi.mocked(getModelCapabilities).mockResolvedValue(capabilities(["text"]));

    const result = await explainArtifact(artifact(), book, bookDir);

    expect(renderArtifactPage).not.toHaveBeenCalled();
    expect(vi.mocked(runOneShotPrompt).mock.calls[0]?.[0].files).toBeUndefined();
    expect(result).toMatchObject({ textOnly: true, model: TRANSLATOR });
    expect(result.imagePath).toBeUndefined();
  });

  it("uses BOOK_FIGURE_MODEL for the image when the translator model has no image input", async () => {
    config.pdf.figureModel = FIGURE_MODEL;
    vi.mocked(getModelCapabilities).mockImplementation(async (_provider, modelID) =>
      capabilities(modelID === FIGURE_MODEL.modelID ? ["text", "image"] : ["text"]),
    );

    const result = await explainArtifact(artifact(), book, bookDir);

    expect(vi.mocked(runOneShotPrompt).mock.calls[0]?.[0].selection).toMatchObject(FIGURE_MODEL);
    expect(vi.mocked(runOneShotPrompt).mock.calls[0]?.[0].files).toHaveLength(1);
    expect(result).toMatchObject({ textOnly: false, model: FIGURE_MODEL });
  });

  it("keeps a table text only without checking image support", async () => {
    const result = await explainArtifact(artifact({ kind: "table", caption: "Table 2" }), book, bookDir);

    expect(getModelCapabilities).not.toHaveBeenCalled();
    expect(renderArtifactPage).not.toHaveBeenCalled();
    expect(vi.mocked(runOneShotPrompt).mock.calls[0]?.[0].files).toBeUndefined();
    expect(vi.mocked(runOneShotPrompt).mock.calls[0]?.[0].prompt).toContain("Table 2");
    expect(result.textOnly).toBe(true);
  });

  it("falls back to text only when the page cannot be rendered", async () => {
    vi.mocked(getModelCapabilities).mockResolvedValue(capabilities(["image"]));
    vi.mocked(renderArtifactPage).mockRejectedValue(new Error("no source"));

    const result = await explainArtifact(artifact(), book, bookDir);

    expect(vi.mocked(runOneShotPrompt).mock.calls[0]?.[0].files).toBeUndefined();
    expect(result.textOnly).toBe(true);
  });

  it("rejects an empty model answer", async () => {
    vi.mocked(getModelCapabilities).mockResolvedValue(capabilities(["text"]));
    vi.mocked(runOneShotPrompt).mockResolvedValue("   ");

    await expect(explainArtifact(artifact(), book, bookDir)).rejects.toThrow("empty");
  });
});
