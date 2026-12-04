import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import { execFileSync } from "node:child_process";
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

describe("album sends use the project batching", () => {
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

  it("converts album audio at the source OGG bitrate", async () => {
    const book = await prepareBook(10);
    const api = makeApi();
    const sourcePath = path.join(process.cwd(), "tests/fixtures/audiobook-validation.ogg");
    const fixture = fsSync.readFileSync(sourcePath);
    await Promise.all(book.chapters.map(({ index }) => fs.writeFile(fullChapterOggPath(getBookDataDir(book.id), index), fixture)));
    const expectedBitrate = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=bit_rate", "-of", "csv=p=0", sourcePath]).toString().trim());

    await backfillCompletedBookAlbums(api as never, book, { group: 0 });

    expect(vi.mocked(convertAudio)).toHaveBeenCalledWith(
      expect.any(Buffer),
      "audio/ogg",
      "m4a",
      { audioBitrate: expectedBitrate, seekableOutput: true, tempDir: getBookDataDir(book.id) },
    );
  });

  it("keeps the album bitrate probe copy under the book data dir, not os.tmpdir()", async () => {
    const book = await prepareBook(10);
    const api = makeApi();
    const systemTmp = fsSync.mkdtempSync(path.join(os.tmpdir(), "album-probe-root-"));
    const tmpdirSpy = vi.spyOn(os, "tmpdir").mockReturnValue(systemTmp);
    const sourceFixture = fsSync.readFileSync(path.join(process.cwd(), "tests/fixtures/audiobook-validation.ogg"));
    await Promise.all(book.chapters.map(({ index }) => fs.writeFile(fullChapterOggPath(getBookDataDir(book.id), index), sourceFixture)));
    const createdProbeDirs: string[] = [];
    const realMkdtemp = fs.mkdtemp.bind(fs);
    const mkdtempSpy = vi.spyOn(fs, "mkdtemp").mockImplementation(async (prefix: string) => {
      if (prefix.includes("album-bitrate-")) createdProbeDirs.push(prefix);
      return realMkdtemp(prefix);
    });

    try {
      await backfillCompletedBookAlbums(api as never, book, { group: 0 });
    } finally {
      tmpdirSpy.mockRestore();
      mkdtempSpy.mockRestore();
    }

    expect(fsSync.readdirSync(systemTmp).filter((entry) => entry.startsWith("album-bitrate-"))).toEqual([]);
    expect(createdProbeDirs.length).toBeGreaterThan(0);
    expect(createdProbeDirs.every((prefix) => prefix === path.join(getBookDataDir(book.id), "album-bitrate-"))).toBe(true);
    fsSync.rmSync(systemTmp, { recursive: true, force: true });
  });

  it("sends a full ten-chapter group as one media group in chapter order", async () => {
    const book = await prepareBook(10);
    const api = makeApi();

    await backfillCompletedBookAlbums(api as never, book, { group: 0 });

    expect(api.sendMediaGroup.mock.calls.map(([, media]) => media.length)).toEqual([10]);
    const titles = api.sendMediaGroup.mock.calls.flatMap(([, media]) => media.map((item: { title: string }) => item.title));
    expect(titles).toEqual(book.chapters.map((chapter) => chapter.title));
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
  });

  it("fsyncs the journal temp file before renaming it over the journal", async () => {
    const book = await prepareBook(10);
    const api = makeApi();
    const journalPath = path.join(getBookDataDir(book.id), "album-sends.json");
    const realOpen = fs.open.bind(fs);
    const syncedPaths: string[] = [];
    const openSpy = vi.spyOn(fs, "open").mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      const handle = await realOpen(...args);
      const realSync = handle.sync.bind(handle);
      handle.sync = async () => {
        syncedPaths.push(String(args[0]));
        return realSync();
      };
      return handle;
    });

    try {
      await backfillCompletedBookAlbums(api as never, book, { group: 0 });
    } finally {
      openSpy.mockRestore();
    }

    expect(syncedPaths).toContain(`${journalPath}.tmp`);
    expect(JSON.parse(fsSync.readFileSync(journalPath, "utf8")).sends).toHaveLength(1);
  });

  it("keeps the returned message ids in a recovery log when the journal write fails after a send", async () => {
    const book = await prepareBook(10);
    const api = makeApi();
    const dataDir = getBookDataDir(book.id);
    const journalPath = path.join(dataDir, "album-sends.json");
    await fs.mkdir(`${journalPath}.tmp`, { recursive: true });

    await expect(backfillCompletedBookAlbums(api as never, book, { group: 0 })).rejects.toThrow();

    expect(api.sendMediaGroup).toHaveBeenCalledTimes(1);
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
    const lines = fsSync.readFileSync(path.join(dataDir, "album-sends-recovery.log"), "utf8").trim().split("\n");
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      {
        group: 0,
        chapters: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
        messageId: 701,
        messageIds: [701, 702, 703, 704, 705, 706, 707, 708, 709, 710],
        mediaGroupId: "mg-701",
      },
    ]);
  });

  it("journals one entry per group and skips a journaled group on rerun", async () => {
    const book = await prepareBook(10);
    const journalPath = path.join(getBookDataDir(book.id), "album-sends.json");
    fsSync.writeFileSync(journalPath, JSON.stringify({
      bookId: book.id,
      sends: [{ group: 0, chapters: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], messageId: 650, mediaGroupId: "mg-650" }],
    }));
    const api = makeApi();

    await backfillCompletedBookAlbums(api as never, book, { group: 0 });

    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
  });
});
