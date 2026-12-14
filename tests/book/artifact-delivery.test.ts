import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/book/artifact-explain.js", () => ({ explainArtifact: vi.fn() }));
vi.mock("../../src/book/synthesize.js", () => ({ synthesizeSubChunk: vi.fn() }));
vi.mock("../../src/book/audio-join.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/book/audio-join.js")>();
  return { ...actual, encodePcmToOgg: vi.fn().mockResolvedValue(Buffer.from("ogg")) };
});

import { explainArtifact } from "../../src/book/artifact-explain.js";
import { synthesizeSubChunk } from "../../src/book/synthesize.js";
import { deliverArtifactGroup } from "../../src/book/artifact-delivery.js";
import { artifactLabel, readArtifacts, writeArtifacts, type BookArtifact } from "../../src/book/artifacts.js";
import { cleanupBookFiles, getBookDataDir, initBookProgressState, resetBookProgressState, saveBook, type StoredBookState } from "../../src/book/progress.js";
import { pcmToWav } from "../../src/tts/wav.js";
import { t } from "../../src/i18n/index.js";
import { useIsolatedScratchDir } from "../helpers/isolated-scratch.js";

const BOOK_ID = "artifact_book";

function artifact(overrides: Partial<BookArtifact> = {}): BookArtifact {
  return {
    id: "f47-1",
    chapterIndex: 11,
    chapterTitle: "Chapter 12",
    page: 47,
    kind: "chart",
    caption: "Chart 1",
    text: "1 2 3 4",
    nearbyText: "",
    status: "pending",
    ...overrides,
  };
}

function makeApi() {
  return {
    sendMessage: vi.fn().mockResolvedValue({ message_id: 10 }),
    sendAudio: vi.fn().mockResolvedValue({ message_id: 20, audio: { file_id: "a" } }),
    sendMediaGroup: vi.fn(),
  };
}

type Api = Parameters<typeof deliverArtifactGroup>[0];

describe("artifact end group", () => {
  useIsolatedScratchDir();
  let book: StoredBookState;
  let bookDir: string;

  beforeEach(() => {
    vi.clearAllMocks();
    resetBookProgressState();
    bookDir = getBookDataDir(BOOK_ID);
    fs.mkdirSync(path.join(bookDir, "chapters"), { recursive: true });
    initBookProgressState(path.join(bookDir, "book-state.json"));
    book = {
      id: BOOK_ID,
      chatId: -100,
      threadId: 7,
      userId: 1,
      title: "Book",
      format: "pdf",
      sourcePath: path.join(bookDir, "book.pdf"),
      voice: { provider: "gemini", model: "tts-model", voice: "Kore" },
      geminiKeyId: "key-1",
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    };
    saveBook(book);
    fs.writeFileSync(book.sourcePath, "%PDF");
    vi.mocked(explainArtifact).mockImplementation(async (item) => ({ explanation: `About ${item.id}.`, textOnly: item.kind === "table", model: { providerID: "p", modelID: "m" } }));
    vi.mocked(synthesizeSubChunk).mockResolvedValue({ wav: pcmToWav(Buffer.alloc(4800), 24000), durationSec: 0.1, retries: 0, fallbackUsed: false });
  });

  it("sends nothing when the book has no artifacts file", async () => {
    const api = makeApi();

    await deliverArtifactGroup(api as unknown as Api, book, new AbortController().signal);

    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(explainArtifact).not.toHaveBeenCalled();
  });

  it("sends nothing when the artifacts file is empty", async () => {
    await writeArtifacts(bookDir, []);
    const api = makeApi();

    await deliverArtifactGroup(api as unknown as Api, book, new AbortController().signal);

    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(api.sendAudio).not.toHaveBeenCalled();
  });

  it("sends a separate group with a header and one labeled voiced explanation per artifact", async () => {
    const chart = artifact();
    const table = artifact({ id: "f50-1", page: 50, kind: "table", caption: "Table 3", chapterIndex: null, chapterTitle: null });
    await writeArtifacts(bookDir, [chart, table]);
    const api = makeApi();

    await deliverArtifactGroup(api as unknown as Api, book, new AbortController().signal);

    expect(api.sendMessage).toHaveBeenCalledOnce();
    expect(api.sendMessage.mock.calls[0]?.[1]).toBe(t("book.artifact.group_title", { title: "Book", count: 2 }));
    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    expect(api.sendAudio).toHaveBeenCalledTimes(2);
    const [first, second] = api.sendAudio.mock.calls.map((call) => call[2] as { caption: string; message_thread_id: number });
    expect(first?.message_thread_id).toBe(7);
    expect(first?.caption.startsWith(artifactLabel(chart))).toBe(true);
    expect(first?.caption).toContain("About f47-1.");
    expect(second?.caption.startsWith(artifactLabel(table))).toBe(true);
    expect(second?.caption).toContain(t("book.artifact.text_only"));
    expect(synthesizeSubChunk).toHaveBeenCalledWith("About f47-1.", expect.objectContaining({ model: "tts-model", voice: "Kore", keyId: "key-1" }));
    expect((await readArtifacts(bookDir)).map((item) => item.status)).toEqual(["delivered", "delivered"]);
  });

  it("does not resend a delivered artifact or the header on resume", async () => {
    await writeArtifacts(bookDir, [
      artifact({ status: "delivered", explanation: "Done.", textOnly: false }),
      artifact({ id: "f48-1", page: 48, status: "explained", explanation: "Kept answer.", textOnly: false }),
    ]);
    const api = makeApi();

    await deliverArtifactGroup(api as unknown as Api, book, new AbortController().signal);

    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(explainArtifact).not.toHaveBeenCalled();
    expect(api.sendAudio).toHaveBeenCalledOnce();
    expect((api.sendAudio.mock.calls[0]?.[2] as { caption: string }).caption).toContain("Kept answer.");
  });

  it("keeps the artifact undelivered when the send fails", async () => {
    await writeArtifacts(bookDir, [artifact()]);
    const api = makeApi();
    api.sendAudio.mockRejectedValue(new Error("network"));

    await expect(deliverArtifactGroup(api as unknown as Api, book, new AbortController().signal)).rejects.toThrow("network");

    expect((await readArtifacts(bookDir))[0]).toMatchObject({ status: "explained", explanation: "About f47-1." });
  });

  it("cleanup keeps the artifacts file, page images and source until the group is delivered", async () => {
    await writeArtifacts(bookDir, [artifact({ imagePath: path.join(bookDir, "artifacts", "f47-1.jpg") })]);
    fs.mkdirSync(path.join(bookDir, "artifacts"), { recursive: true });
    fs.writeFileSync(path.join(bookDir, "artifacts", "f47-1.jpg"), "jpg");
    fs.mkdirSync(path.join(bookDir, "audio"), { recursive: true });

    await cleanupBookFiles(BOOK_ID);

    expect(fs.existsSync(path.join(bookDir, "artifacts.json"))).toBe(true);
    expect(fs.existsSync(path.join(bookDir, "artifacts", "f47-1.jpg"))).toBe(true);
    expect(fs.existsSync(book.sourcePath)).toBe(true);
    expect(fs.existsSync(path.join(bookDir, "audio"))).toBe(false);

    await writeArtifacts(bookDir, [artifact({ status: "delivered" })]);
    await cleanupBookFiles(BOOK_ID);

    expect(fs.existsSync(path.join(bookDir, "artifacts.json"))).toBe(false);
    expect(fs.existsSync(path.join(bookDir, "artifacts"))).toBe(false);
    expect(fs.existsSync(path.join(bookDir, "chapters"))).toBe(true);
  });
});
