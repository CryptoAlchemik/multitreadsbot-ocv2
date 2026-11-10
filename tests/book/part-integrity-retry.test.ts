import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import { runBookFlow } from "../../src/book/flow.js";
import {
  saveBook,
  resetBookProgressState,
  getBook,
  getBookDataDir,
} from "../../src/book/progress.js";
import { pcmToWav } from "../../src/tts/client.js";
import { splitIntoSubchunks } from "../../src/book/chunk.js";
import { useIsolatedScratchDir } from "../helpers/isolated-scratch.js";

vi.mock("../../src/book/synthesize.js", () => {
  class BookSynthesisError extends Error {
    code?: string;
    constructor(message: string, code?: string) {
      super(message);
      this.name = "BookSynthesisError";
      this.code = code;
    }
  }
  return {
    synthesizeSubChunk: vi.fn(),
    BookSynthesisError,
  };
});

import { synthesizeSubChunk, BookSynthesisError } from "../../src/book/synthesize.js";
import { encodePcmToOgg } from "../../src/book/audio-join.js";
import { spawn } from "node:child_process";

vi.mock("../../src/book/audio-join.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/book/audio-join.js")>();
  return { ...actual, encodePcmToOgg: vi.fn() };
});

const CHARS_PER_SECOND = 15;
const validTestOgg = await new Promise<Buffer>((resolve, reject) => {
  const encoder = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", "pipe:0", "-c:a", "libopus", "-f", "ogg", "pipe:1"]);
  const chunks: Buffer[] = [];
  encoder.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
  encoder.once("error", reject);
  encoder.once("close", (code) => code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`ffmpeg exited: ${code}`)));
  encoder.stdin.end(Buffer.alloc(24000 * 2, 0));
});

function makeValidWavForText(text: string): Buffer {
  const durationSec = Math.max(1, text.length / CHARS_PER_SECOND);
  const pcm = Buffer.alloc(Math.round(durationSec * 24000) * 2, 1);
  return pcmToWav(pcm, 24000);
}

function okSubChunk(text: string) {
  const wav = makeValidWavForText(text);
  const durationSec = text.length / CHARS_PER_SECOND;
  return { wav, durationSec, retries: 0, fallbackUsed: false };
}

describe("book part integrity and retry reconciliation", () => {
  const bookId = "integrity_test_book";
  const getTestDir = useIsolatedScratchDir();
  let bookDir: string;
  let fiveSubChunkText: string;

  beforeEach(async () => {
    resetBookProgressState();
    vi.clearAllMocks();

    bookDir = getBookDataDir(bookId);
    await fs.mkdir(path.join(bookDir, "chapters"), { recursive: true });

    // Construct text guaranteed to split into exactly 5 subchunks
    const paragraphs = [0, 1, 2, 3, 4].map(
      (i) => `Section ${i + 1}. ${"Word ".repeat(700)}.`,
    );
    fiveSubChunkText = paragraphs.join("\n\n");
    const subchunks = splitIntoSubchunks(fiveSubChunkText);
    expect(subchunks).toHaveLength(5);

    await fs.writeFile(
      path.join(bookDir, "chapters", "chapter-0.txt"),
      fiveSubChunkText,
      "utf8",
    );

    vi.mocked(synthesizeSubChunk).mockImplementation(async (text) => okSubChunk(text));
    vi.mocked(encodePcmToOgg).mockResolvedValue(validTestOgg);
  });

  function makeApi() {
    return {
      sendMessage: vi.fn().mockResolvedValue({ message_id: 100 }),
      sendAudio: vi.fn().mockResolvedValue({ message_id: 200 }),
      editMessageText: vi.fn().mockResolvedValue(true),
      deleteMessage: vi.fn().mockResolvedValue(true),
    } as unknown as Parameters<typeof runBookFlow>[0];
  }

  function audioCaptions(api: { sendAudio: ReturnType<typeof vi.fn> }): string[] {
    return api.sendAudio.mock.calls.map((call) => String(call[2].caption));
  }

  it("rejects merging when subchunks are corrupt/truncated even if overall audio exceeds 60% duration", async () => {
    // Given: 5 subchunks where first 3 produce audio whose combined duration exceeds 60% of total chapter,
    // and subchunks 3 & 4 on disk have corrupt/truncated audio (e.g. only 0.5s instead of ~200s).
    const subchunks = splitIntoSubchunks(fiveSubChunkText);
    const audioDir = path.join(bookDir, "audio");
    await fs.mkdir(audioDir, { recursive: true });

    // sub0, sub1, sub2 have 220s each = 660s total (> 600s, which is 60% of ~15k chars)
    const longWav0 = makeValidWavForText("A".repeat(3300));
    const longWav1 = makeValidWavForText("B".repeat(3300));
    const longWav2 = makeValidWavForText("C".repeat(3300));
    // sub3 and sub4 are truncated on disk (0.5s each, failing individual 75% duration check)
    const truncatedWav = makeValidWavForText("Z"); // very short ~0.5s

    await fs.writeFile(path.join(audioDir, "ch0-sub0.wav"), longWav0);
    await fs.writeFile(path.join(audioDir, "ch0-sub1.wav"), longWav1);
    await fs.writeFile(path.join(audioDir, "ch0-sub2.wav"), longWav2);
    await fs.writeFile(path.join(audioDir, "ch0-sub3.wav"), truncatedWav);
    await fs.writeFile(path.join(audioDir, "ch0-sub4.wav"), truncatedWav);

    saveBook({
      id: bookId,
      chatId: -100,
      threadId: 50,
      userId: 1,
      title: "Integrity Book",
      format: "txt",
      sourcePath: "",
      voice: { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" },
      chapters: [{ index: 0, title: "Chapter 1", charCount: fiveSubChunkText.length, status: "pending" }],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
      sendIntermediateParts: true,
    });

    // If synthesis is called for sub3/sub4, fail it to prove that without proper validation,
    // cached truncated files would be blindly used and delivered.
    vi.mocked(synthesizeSubChunk).mockRejectedValue(new BookSynthesisError("TTS should not succeed", "API_ERROR"));

    const api = makeApi();

    // When: runBookFlow attempts to run
    await runBookFlow(api, bookId);

    // Then: chapter must FAIL, and full chapter audio must NEVER be delivered
    const updated = getBook(bookId);
    expect(updated?.chapters[0].status).toBe("failed");
    const captions = audioCaptions(api);
    expect(captions.some((c) => c.includes("full chapter"))).toBe(false);
  });

  it("starts synthesis directly at first missing subchunk, skipping TTS and status spam for valid cached parts", async () => {
    // Given: sub0..sub2 are valid on disk, sub3 is corrupt and sub4 is missing
    const subchunks = splitIntoSubchunks(fiveSubChunkText);
    const audioDir = path.join(bookDir, "audio");
    await fs.mkdir(audioDir, { recursive: true });

    await fs.writeFile(path.join(audioDir, "ch0-sub0.wav"), makeValidWavForText(subchunks[0]));
    await fs.writeFile(path.join(audioDir, "ch0-sub1.wav"), makeValidWavForText(subchunks[1]));
    await fs.writeFile(path.join(audioDir, "ch0-sub2.wav"), makeValidWavForText(subchunks[2]));
    await fs.writeFile(path.join(audioDir, "ch0-sub3.wav"), Buffer.from("corrupt-wav-header"));

    saveBook({
      id: bookId,
      chatId: -100,
      threadId: 50,
      userId: 1,
      title: "Retry Book",
      format: "txt",
      sourcePath: "",
      voice: { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" },
      chapters: [{ index: 0, title: "Chapter 1", charCount: fiveSubChunkText.length, status: "pending" }],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
      sendIntermediateParts: true,
      chapterProgress: {
        chapterIndex: 0,
        subChunkCount: 5,
        sentParts: 3,
        fullSent: false,
      },
    });

    const api = makeApi();

    // When: Retry flow is executed
    await runBookFlow(api, bookId);

    // Then:
    // 1. Exactly 2 TTS calls for sub3 and sub4 (0 calls for sub0..sub2)
    expect(synthesizeSubChunk).toHaveBeenCalledTimes(2);
    expect(vi.mocked(synthesizeSubChunk).mock.calls[0][0]).toBe(subchunks[3]);
    expect(vi.mocked(synthesizeSubChunk).mock.calls[1][0]).toBe(subchunks[4]);

    // 2. Status message was not flashed for 1/5, 2/5, 3/5
    const statusCalls = (api.sendMessage as ReturnType<typeof vi.fn>).mock.calls
      .concat((api.editMessageText as ReturnType<typeof vi.fn>).mock.calls)
      .map((call) => String(call[1] ?? call[2]));
    expect(statusCalls.some((text) => text.includes("1/5") || text.includes("2/5") || text.includes("3/5"))).toBe(false);

    // 3. Audio delivered: parts 4/5, 5/5, and full chapter
    const captions = audioCaptions(api);
    expect(captions.filter((c) => c.includes("part 4/5"))).toHaveLength(1);
    expect(captions.filter((c) => c.includes("part 5/5"))).toHaveLength(1);
    expect(captions.filter((c) => c.includes("full chapter"))).toHaveLength(1);
    expect(captions.some((c) => c.includes("part 1/5") || c.includes("part 2/5") || c.includes("part 3/5"))).toBe(false);

    // 4. Chapter is marked done
    expect(getBook(bookId)?.chapters[0].status).toBe("done");
  });

  it("heals legacy in-flight book with undefined sendIntermediateParts and delivers remaining parts on retry", async () => {
    // Given: legacy book with sendIntermediateParts undefined and sentParts = 3
    const subchunks = splitIntoSubchunks(fiveSubChunkText);
    const audioDir = path.join(bookDir, "audio");
    await fs.mkdir(audioDir, { recursive: true });

    await fs.writeFile(path.join(audioDir, "ch0-sub0.wav"), makeValidWavForText(subchunks[0]));
    await fs.writeFile(path.join(audioDir, "ch0-sub1.wav"), makeValidWavForText(subchunks[1]));
    await fs.writeFile(path.join(audioDir, "ch0-sub2.wav"), makeValidWavForText(subchunks[2]));

    saveBook({
      id: bookId,
      chatId: -100,
      threadId: 50,
      userId: 1,
      title: "Legacy Book",
      format: "txt",
      sourcePath: "",
      voice: { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" },
      chapters: [{ index: 0, title: "Chapter 1", charCount: fiveSubChunkText.length, status: "pending" }],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
      // sendIntermediateParts is omitted/undefined
      chapterProgress: {
        chapterIndex: 0,
        subChunkCount: 5,
        sentParts: 3,
        fullSent: false,
      },
    });

    const api = makeApi();

    // When: runBookFlow runs on retry
    await runBookFlow(api, bookId);

    // Then:
    // 1. book.sendIntermediateParts was healed to true
    expect(getBook(bookId)?.sendIntermediateParts).toBe(true);

    // 2. Parts 4/5 and 5/5 and full chapter are sent (parts 1..3 were already sent)
    const captions = audioCaptions(api);
    expect(captions.filter((c) => c.includes("part 4/5"))).toHaveLength(1);
    expect(captions.filter((c) => c.includes("part 5/5"))).toHaveLength(1);
    expect(captions.filter((c) => c.includes("full chapter"))).toHaveLength(1);
    expect(captions.some((c) => c.includes("part 1/5") || c.includes("part 2/5") || c.includes("part 3/5"))).toBe(false);

    expect(getBook(bookId)?.chapters[0].status).toBe("done");
  });
});
