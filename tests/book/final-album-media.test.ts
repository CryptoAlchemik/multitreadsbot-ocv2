import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { InputFile } from "grammy";
import { convertAudio } from "../../src/tts/audio-converter.js";
import { sendFinalAlbumGroup } from "../../src/book/chapter-send.js";
import { fullChapterOggPath } from "../../src/book/chapter-audio.js";
import { encodePcmToOgg } from "../../src/book/audio-join.js";
import { getBookDataDir } from "../../src/book/progress.js";
import type { StoredBookState } from "../../src/book/progress.js";
import { useIsolatedScratchDir } from "../helpers/isolated-scratch.js";

vi.mock("../../src/tts/audio-converter.js", () => ({ convertAudio: vi.fn() }));

const CONVERTED_M4A = Buffer.from("converted-m4a");
const FIXTURE_OGG = path.join(process.cwd(), "tests/fixtures/audiobook-validation.ogg");

describe("final album media matches backfill", () => {
  useIsolatedScratchDir();
  let validOgg: Buffer;

  beforeAll(async () => {
    validOgg = await encodePcmToOgg(Buffer.alloc(24000 * 2, 0), 24000);
  });

  beforeEach(() => {
    vi.mocked(convertAudio).mockResolvedValue({
      buffer: CONVERTED_M4A,
      filename: "assistant-reply.m4a",
      mimeType: "audio/mp4",
    });
  });

  afterEach(() => {
    vi.mocked(convertAudio).mockReset();
  });

  function makeBook(count: number, telegramChapterAudio?: StoredBookState["telegramChapterAudio"]): StoredBookState {
    return {
      id: `final-media-${count}`,
      chatId: -1001,
      threadId: 23,
      userId: 7,
      title: "Audiobook",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: Array.from({ length: count }, (_, index) => ({
        index,
        title: `Chapter ${index + 1}`,
        charCount: 100,
        status: "done" as const,
      })),
      nextChapterIndex: count,
      awaitingContinue: false,
      updatedAt: Date.now(),
      status: "done",
      finalAlbumPhase: "publishing_final_album",
      telegramChapterAudio,
    };
  }

  function metadataFor(book: StoredBookState) {
    return book.chapters.map((chapter) => ({ index: chapter.index, title: chapter.title, durationSec: 60 }));
  }

  async function writeOgg(book: StoredBookState, indexes: readonly number[]): Promise<void> {
    await fs.mkdir(path.join(getBookDataDir(book.id), "audio"), { recursive: true });
    await Promise.all(indexes.map((index) => fs.writeFile(fullChapterOggPath(getBookDataDir(book.id), index), validOgg)));
  }

  function makeApi() {
    return {
      sendAudio: vi.fn(async () => ({ message_id: 1 })),
      sendMediaGroup: vi.fn(async (_chatId: number, media: readonly unknown[]) => media.map((_, offset) => ({ message_id: 900 + offset }))),
    };
  }

  it("uses the recorded fileId and does not read or convert that chapter OGG", async () => {
    const book = makeBook(2, [
      { chapterIndex: 0, messageId: 11, fileId: "FILE-0" },
      { chapterIndex: 1, messageId: 12 },
    ]);
    await writeOgg(book, [1]);
    const api = makeApi();

    await sendFinalAlbumGroup(api as never, book, metadataFor(book), 0);

    const [, media] = api.sendMediaGroup.mock.calls[0] as unknown as [number, { media: unknown }[]];
    expect(media[0]?.media).toBe("FILE-0");
    expect(vi.mocked(convertAudio)).toHaveBeenCalledTimes(1);
  });

  it("converts a chapter without a record to M4A at the source bitrate and sends the M4A, not the OGG", async () => {
    const book = makeBook(2);
    await writeOgg(book, [0, 1]);
    const fixture = fsSync.readFileSync(FIXTURE_OGG);
    await Promise.all([0, 1].map((index) => fs.writeFile(fullChapterOggPath(getBookDataDir(book.id), index), fixture)));
    const expectedBitrate = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=bit_rate", "-of", "csv=p=0", FIXTURE_OGG]).toString().trim());
    const api = makeApi();

    await sendFinalAlbumGroup(api as never, book, metadataFor(book), 0);

    expect(vi.mocked(convertAudio)).toHaveBeenCalledWith(expect.any(Buffer), "audio/ogg", "m4a", {
      audioBitrate: expectedBitrate,
      seekableOutput: true,
      tempDir: getBookDataDir(book.id),
    });
    const [, media] = api.sendMediaGroup.mock.calls[0] as unknown as [number, { media: unknown }[]];
    for (const item of media) {
      expect(item.media).toBeInstanceOf(InputFile);
      expect((item.media as InputFile).filename).toMatch(/\.m4a$/);
    }
  });

  it("keeps chapter order in the group when fileId and converted chapters are mixed", async () => {
    const book = makeBook(3, [
      { chapterIndex: 0, messageId: 11, fileId: "FILE-0" },
      { chapterIndex: 1, messageId: 12 },
      { chapterIndex: 2, messageId: 13, fileId: "FILE-2" },
    ]);
    await writeOgg(book, [1]);
    const api = makeApi();

    await sendFinalAlbumGroup(api as never, book, metadataFor(book), 0);

    expect(api.sendMediaGroup).toHaveBeenCalledTimes(1);
    const [, media] = api.sendMediaGroup.mock.calls[0] as unknown as [number, { media: unknown; title: string; caption?: string }[]];
    expect(media.map((item) => item.title)).toEqual(["Chapter 1", "Chapter 2", "Chapter 3"]);
    expect(media.map((item) => item.media instanceof InputFile ? "M4A" : item.media)).toEqual(["FILE-0", "M4A", "FILE-2"]);
    expect(media.map((item) => item.caption !== undefined)).toEqual([true, false, false]);
  });

  it("sends a single-chapter group by fileId when a record exists", async () => {
    const book = makeBook(1, [{ chapterIndex: 0, messageId: 11, fileId: "FILE-0" }]);
    const api = makeApi();

    await sendFinalAlbumGroup(api as never, book, metadataFor(book), 0);

    expect(api.sendAudio).toHaveBeenCalledWith(book.chatId, "FILE-0", expect.objectContaining({ message_thread_id: book.threadId }));
    expect(vi.mocked(convertAudio)).not.toHaveBeenCalled();
  });
});
