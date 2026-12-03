import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { convertAudio } from "../../src/tts/audio-converter.js";
import { backfillCompletedBookAlbums } from "../../src/book/telegram-audio-merge.js";
import { fullChapterOggPath } from "../../src/book/chapter-audio.js";
import { encodePcmToOgg } from "../../src/book/audio-join.js";
import { getBookDataDir, initBookProgressState, resetBookProgressState } from "../../src/book/progress.js";
import type { StoredBookState } from "../../src/book/progress.js";
import { useIsolatedScratchDir } from "../helpers/isolated-scratch.js";

vi.mock("../../src/tts/audio-converter.js", () => ({ convertAudio: vi.fn() }));

const CHAPTER_M4A_BYTES = 11_000_000;
const CAP_BYTES = 45_000_000;

describe("album sends split by uploaded bytes", () => {
  useIsolatedScratchDir();
  let testDirectory: string;
  let validOgg: Buffer;

  beforeAll(async () => {
    validOgg = await encodePcmToOgg(Buffer.alloc(24000 * 2, 0), 24000);
  });

  beforeEach(async () => {
    testDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "album-split-tests-"));
    vi.mocked(convertAudio).mockResolvedValue({
      buffer: Buffer.alloc(CHAPTER_M4A_BYTES),
      filename: "assistant-reply.m4a",
      mimeType: "audio/mp4",
    });
  });

  afterEach(async () => {
    resetBookProgressState();
    await fs.rm(testDirectory, { recursive: true, force: true });
  });

  function statePath(): string {
    return path.join(testDirectory, "book-state.json");
  }

  async function prepareBook(count: number): Promise<StoredBookState> {
    initBookProgressState(statePath());
    const book: StoredBookState = {
      id: `split-${count}`,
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
      finalAlbumPhase: "completed",
      telegramChapterAudioSentGroups: [],
    };
    const audioDir = path.join(getBookDataDir(book.id), "audio");
    await fs.mkdir(audioDir, { recursive: true });
    await Promise.all(book.chapters.map(({ index }) => fs.writeFile(fullChapterOggPath(getBookDataDir(book.id), index), validOgg)));
    return book;
  }

  function makeApi() {
    let nextMessageId = 701;
    return {
      sendAudio: vi.fn(),
      sendMediaGroup: vi.fn(async (_chatId: number, media: readonly unknown[]) => {
        const firstMessageId = nextMessageId;
        nextMessageId += media.length;
        return media.map((_, offset) => ({ message_id: firstMessageId + offset, media_group_id: `mg-${firstMessageId}` }));
      }),
    };
  }

  it("splits a group over the byte cap into ordered sends of at most ten items and under the cap", async () => {
    const book = await prepareBook(10);
    const api = makeApi();

    await backfillCompletedBookAlbums(api as never, book, { group: 0 });

    const sentSizes = api.sendMediaGroup.mock.calls.map(([, media]) => media.length);
    expect(sentSizes).toEqual([4, 4, 2]);
    for (const size of sentSizes) {
      expect(size).toBeLessThanOrEqual(10);
      expect(size * CHAPTER_M4A_BYTES).toBeLessThanOrEqual(CAP_BYTES);
    }
    const titles = api.sendMediaGroup.mock.calls.flatMap(([, media]) => media.map((item: { title: string }) => item.title));
    expect(titles).toEqual(book.chapters.map((chapter) => chapter.title));
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
  });

  it("journals each split part separately and resends only parts without a journal entry", async () => {
    const book = await prepareBook(10);
    const journalPath = path.join(getBookDataDir(book.id), "album-sends.json");
    fsSync.writeFileSync(journalPath, JSON.stringify({
      bookId: book.id,
      sends: [{ group: 0, chapters: [0, 1, 2, 3], messageId: 650, mediaGroupId: "mg-650" }],
    }));
    const api = makeApi();

    await backfillCompletedBookAlbums(api as never, book, { group: 0 });

    expect(api.sendMediaGroup.mock.calls.map(([, media]) => media.length)).toEqual([4, 2]);
    expect(JSON.parse(fsSync.readFileSync(journalPath, "utf8")).sends).toEqual([
      { group: 0, chapters: [0, 1, 2, 3], messageId: 650, mediaGroupId: "mg-650" },
      { group: 0, part: 1, chapters: [4, 5, 6, 7], messageId: 701, mediaGroupId: "mg-701" },
      { group: 0, part: 2, chapters: [8, 9], messageId: 705, mediaGroupId: "mg-705" },
    ]);
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
  });
});
