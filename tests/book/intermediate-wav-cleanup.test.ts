import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";
import { runBookFlow } from "../../src/book/flow.js";
import { saveBook, resetBookProgressState, getBook, getBookDataDir } from "../../src/book/progress.js";
import { pcmToWav } from "../../src/tts/client.js";
import { splitIntoSubchunks } from "../../src/book/chunk.js";
import { useIsolatedScratchDir } from "../helpers/isolated-scratch.js";

vi.mock("../../src/book/synthesize.js", () => ({
  synthesizeSubChunk: vi.fn(),
  BookSynthesisError: class BookSynthesisError extends Error {
    code?: string;
    constructor(message: string, code?: string) {
      super(message);
      this.name = "BookSynthesisError";
      this.code = code;
    }
  },
}));

import { synthesizeSubChunk } from "../../src/book/synthesize.js";
import { encodePcmToOgg } from "../../src/book/audio-join.js";

vi.mock("../../src/book/audio-join.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/book/audio-join.js")>();
  return { ...actual, encodePcmToOgg: vi.fn() };
});

// Real Ogg validation spawns ffmpeg, which CI runners do not provide; tests keep the OggS header check.
vi.mock("../../src/book/chapter-audio.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/book/chapter-audio.js")>();
  return { ...actual, isValidOggAudio: vi.fn(async (ogg: Buffer) => ogg.equals(validTestOgg)) };
});

const CHARS_PER_SECOND = 15;
const validTestOgg = readFileSync(new URL("../fixtures/audiobook-validation.ogg", import.meta.url));

function makeValidWavForText(text: string): Buffer {
  const durationSec = Math.max(1, text.length / CHARS_PER_SECOND);
  const pcm = Buffer.alloc(Math.round(durationSec * 24000) * 2, 1);
  return pcmToWav(pcm, 24000);
}

describe("intermediate WAV cleanup after the full chapter is sent", () => {
  const bookId = "wav_cleanup_test_book";
  useIsolatedScratchDir();
  let bookDir: string;
  let chapterText: string;

  beforeEach(async () => {
    resetBookProgressState();
    vi.clearAllMocks();

    bookDir = getBookDataDir(bookId);
    await fs.mkdir(path.join(bookDir, "chapters"), { recursive: true });
    chapterText = [0, 1, 2, 3, 4].map((i) => `Section ${i + 1}. ${"Word ".repeat(700)}.`).join("\n\n");
    expect(splitIntoSubchunks(chapterText)).toHaveLength(5);
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-0.txt"), chapterText, "utf8");

    vi.mocked(synthesizeSubChunk).mockImplementation(async (text) => ({
      wav: makeValidWavForText(text),
      durationSec: text.length / CHARS_PER_SECOND,
      retries: 0,
      fallbackUsed: false,
    }));
    vi.mocked(encodePcmToOgg).mockResolvedValue(validTestOgg);
  });

  function seedBook(): void {
    saveBook({
      id: bookId,
      chatId: -100,
      threadId: 50,
      userId: 1,
      title: "Cleanup Book",
      format: "txt",
      sourcePath: "",
      voice: { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" },
      chapters: [{ index: 0, title: "Chapter 1", charCount: chapterText.length, status: "pending" }],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });
  }

  function makeApi(options: { failFullChapter: boolean }) {
    return {
      sendMessage: vi.fn().mockResolvedValue({ message_id: 100 }),
      sendAudio: vi.fn(async (_chatId: number, _file: unknown, extra: { caption?: string }) => {
        if (options.failFullChapter && String(extra?.caption ?? "").includes("full chapter")) {
          throw new Error("send failed");
        }
        return { message_id: 200 };
      }),
      editMessageText: vi.fn().mockResolvedValue(true),
      deleteMessage: vi.fn().mockResolvedValue(true),
    } as unknown as Parameters<typeof runBookFlow>[0];
  }

  async function listWavs(): Promise<string[]> {
    const names = await fs.readdir(path.join(bookDir, "audio")).catch(() => [] as string[]);
    return names.filter((name) => name.startsWith("ch0-sub") && name.endsWith(".wav")).sort();
  }

  it("removes the chapter WAVs after a successful full send and keeps the OGG", async () => {
    seedBook();
    const api = makeApi({ failFullChapter: false });

    await runBookFlow(api, bookId);

    expect(getBook(bookId)?.chapters[0].status).toBe("done");
    expect(await listWavs()).toEqual([]);
    const ogg = await fs.stat(path.join(bookDir, "audio", "ch0-full.ogg"));
    expect(ogg.size).toBeGreaterThan(0);
  });

  it("keeps the chapter WAVs when the full send fails", async () => {
    seedBook();
    const api = makeApi({ failFullChapter: true });

    await runBookFlow(api, bookId);

    expect(getBook(bookId)?.chapters[0].status).not.toBe("done");
    expect((await listWavs()).length).toBe(5);
  });
});
