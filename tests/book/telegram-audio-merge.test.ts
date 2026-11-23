import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { BookMergeError, mergeDeliveredBookAudio } from "../../src/book/telegram-audio-merge.js";
import { initBookProgressState, resetBookProgressState } from "../../src/book/progress.js";
import type { StoredBookState } from "../../src/book/progress.js";

describe("chapter audio repost", () => {
  afterEach(async () => {
    resetBookProgressState();
    await fs.rm(path.join(os.tmpdir(), "book-repost-tests"), { recursive: true, force: true });
  });

  it("persists delivery state in the initialized progress store", async () => {
    initBookProgressState(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"));
    const book = makeBook(1);
    await mergeDeliveredBookAudio(makeApi() as never, book);
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
  });

  it.each([1, 2, 10, 11])("resends %i delivered chapter audios as separate media items", async (count) => {
    initBookProgressState(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"));
    const book = makeBook(count);
    const api = makeApi();

    await mergeDeliveredBookAudio(api as never, book);

    expect(api.sendMediaGroup.mock.calls.map(([, media]) => media.length)).toEqual(
      count === 1 ? [] : count <= 10 ? [count] : [9, 2],
    );
    expect(api.sendAudio).toHaveBeenCalledTimes(count === 1 ? 1 : 0);
    const files = count === 1
      ? [api.sendAudio.mock.calls[0]?.[1].fileData]
      : api.sendMediaGroup.mock.calls.flatMap(([, media]) => media.map((item) => item.media.fileData));
    expect(files).toEqual(book.telegramChapterAudio?.map(({ fileId }) => fileId));
    expect(api.getFile).not.toHaveBeenCalled();
  });

  it("preserves per-chapter titles and performer metadata in the album", async () => {
    initBookProgressState(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"));
    const book = makeBook(2);
    const api = makeApi();

    await expect(mergeDeliveredBookAudio(api as never, book)).resolves.toBeUndefined();

    const media = api.sendMediaGroup.mock.calls[0]?.[1];
    expect(media?.[0]).toMatchObject({ type: "audio", title: "Chapter 1", performer: "Audiobook" });
    expect(media?.[1]).toMatchObject({ type: "audio", title: "Chapter 2", performer: "Audiobook" });
    expect(media?.[0]?.media).toMatchObject({ fileData: "file-1" });
    expect(media?.[1]?.media).toMatchObject({ fileData: "file-2" });
  });

  it("records successful groups after an ambiguous group while preserving the ambiguous checkpoint", async () => {
    initBookProgressState(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"));
    const book = makeBook(21);
    const api = makeApi();
    api.sendMediaGroup
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error("network response lost"));

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({ kind: "ambiguous" });
    expect(api.sendMediaGroup).toHaveBeenCalledTimes(3);
    expect(book.telegramChapterAudioSentGroups).toEqual([0, 2]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([1]);
    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({ kind: "ambiguous" });
    expect(api.sendMediaGroup).toHaveBeenCalledTimes(3);
  });

  it("blocks automatic resend when a group has an ambiguous outcome", async () => {
    initBookProgressState(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"));
    const book = makeBook(2);
    book.telegramChapterAudioAmbiguousGroups = [0];
    const api = makeApi();

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({ kind: "ambiguous" });
    expect(api.sendMediaGroup).not.toHaveBeenCalled();
  });

  it("retries only explicitly confirmed ambiguous groups", async () => {
    initBookProgressState(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"));
    const book = makeBook(11);
    book.telegramChapterAudioSentGroups = [0];
    book.telegramChapterAudioAmbiguousGroups = [1];
    const api = makeApi();

    await mergeDeliveredBookAudio(api as never, book, new Set([1]));
    await mergeDeliveredBookAudio(api as never, book, new Set([1]));

    expect(api.sendMediaGroup.mock.calls.map(([, media]) => media.length)).toEqual([2]);
    expect(book.telegramChapterAudioSentGroups).toEqual([0, 1]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
  });

  it("retries a confirmed interrupted group even when it is also checkpointed as sent", async () => {
    initBookProgressState(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"));
    const book = makeBook(11);
    book.telegramChapterAudioSentGroups = [0];
    book.telegramChapterAudioAmbiguousGroups = [1];
    const api = makeApi();

    await mergeDeliveredBookAudio(api as never, book, new Set([1]));

    expect(api.sendMediaGroup.mock.calls.map(([, media]) => media.map((item) => item.media.fileData))).toEqual([
      ["file-10", "file-11"],
    ]);
    expect(book.telegramChapterAudioSentGroups).toEqual([0, 1]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
    expect(book.telegramChapterAudioInFlightGroup).toBeUndefined();
  });

  it("does not retry a sent and ambiguous interrupted group without confirmation", async () => {
    initBookProgressState(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"));
    const book = makeBook(11);
    book.telegramChapterAudioSentGroups = [0];
    book.telegramChapterAudioAmbiguousGroups = [1];
    const api = makeApi();

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({ kind: "ambiguous" });

    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([1]);
  });

  it("retries an interrupted group after persisting both recovery checkpoints", async () => {
    initBookProgressState(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"));
    const book = makeBook(21);
    book.telegramChapterAudioSentGroups = [0, 1];
    book.telegramChapterAudioInFlightGroup = 1;
    const api = makeApi();

    await mergeDeliveredBookAudio(api as never, book, new Set([1]));

    expect(api.sendMediaGroup.mock.calls.map(([, media]) => media.map((item) => item.media.fileData))).toEqual([
      ["file-11", "file-12", "file-13", "file-14", "file-15", "file-16", "file-17", "file-18", "file-19"],
      ["file-20", "file-21"],
    ]);
    expect(book.telegramChapterAudioSentGroups).toEqual([0, 1, 2]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
    expect(book.telegramChapterAudioInFlightGroup).toBeUndefined();
  });

  it("retains all other sent checkpoints after confirming one ambiguous retry", async () => {
    initBookProgressState(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"));
    const book = makeBook(31);
    book.telegramChapterAudioSentGroups = [0, 1, 3];
    book.telegramChapterAudioAmbiguousGroups = [1];
    const api = makeApi();

    await mergeDeliveredBookAudio(api as never, book, new Set([1]));

    expect(api.sendMediaGroup.mock.calls.map(([, media]) => media.map((item) => item.media.fileData))).toEqual([
      ["file-11", "file-12", "file-13", "file-14", "file-15", "file-16", "file-17", "file-18", "file-19", "file-20"],
      ["file-21", "file-22", "file-23", "file-24", "file-25", "file-26", "file-27", "file-28", "file-29"],
    ]);
    expect(book.telegramChapterAudioSentGroups).toEqual([0, 1, 2, 3]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
  });

  it("retries a definitely failed later group while skipping acknowledged groups", async () => {
    initBookProgressState(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"));
    const book = makeBook(11);
    const api = makeApi();
    api.sendMediaGroup.mockResolvedValueOnce([]).mockRejectedValueOnce(Object.assign(new Error("rejected"), { error_code: 400 }));

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({ kind: "failed" });
    await mergeDeliveredBookAudio(api as never, book);

    expect(api.sendMediaGroup).toHaveBeenCalledTimes(3);
    expect(book.telegramChapterAudioSentGroups).toEqual([0, 1]);
  });

  it("marks a group ambiguous when its in-flight checkpoint cannot be persisted", async () => {
    initBookProgressState(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"));
    const book = makeBook(1);
    const api = makeApi();
    const directory = path.join(os.tmpdir(), "book-repost-tests");
    const originalPath = path.join(directory, "book-state.json");
    await fs.mkdir(directory, { recursive: true });
    await fs.mkdir(originalPath);

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({ kind: "failed" });
    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
  });

  it("keeps an ambiguous send checkpoint when recording its failed response also fails", async () => {
    const book = makeBook(1);
    const api = makeApi();
    initBookProgressState(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"));
    api.sendAudio.mockRejectedValueOnce(new Error("response lost"));
    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({ kind: "ambiguous" });
    expect(book.telegramChapterAudioInFlightGroup).toBeUndefined();
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([0]);
  });

  it("does not permanently block when persisting the pre-request checkpoint fails", async () => {
    initBookProgressState(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"));
    const book = makeBook(1);
    const api = makeApi();
    await fs.mkdir(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"), { recursive: true });
    initBookProgressState(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"));

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({ kind: "failed" });
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
    expect(book.telegramChapterAudioInFlightGroup).toBeUndefined();
  });

  it("preserves the ambiguous in-flight group when the post-send checkpoint fails", async () => {
    initBookProgressState(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"));
    const book = makeBook(1);
    const api = makeApi();
    const filePath = path.join(os.tmpdir(), "book-repost-tests", "book-state.json");
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    initBookProgressState(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"));
    let renames = 0;
    const originalRename = fsSync.renameSync;
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((...args) => {
      renames += 1;
      if (renames === 2) throw new Error("disk full");
      return originalRename(...args);
    });

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({ kind: "ambiguous" });
    rename.mockRestore();
    expect(api.sendAudio).toHaveBeenCalledTimes(1);
    expect(book.telegramChapterAudioInFlightGroup).toBe(0);
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
  });

  it("returns successfully without resending already checkpointed groups", async () => {
    initBookProgressState(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"));
    const book = makeBook(2);
    book.telegramChapterAudioSentGroups = [0];
    const api = makeApi();

    await mergeDeliveredBookAudio(api as never, book);

    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
  });

  it("validates the complete delivery registry before sending any chapter", async () => {
    const book = makeBook(2);
    book.telegramChapterAudio = book.telegramChapterAudio?.slice(0, 1);
    const api = makeApi();

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toBeInstanceOf(BookMergeError);
    expect(api.sendMediaGroup).not.toHaveBeenCalled();
  });
});

function makeBook(count: number): StoredBookState {
  return {
    id: `repost-${count}`,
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
    telegramChapterAudio: Array.from({ length: count }, (_, index) => ({
      chapterIndex: index,
      messageId: index + 1,
      fileId: `file-${index + 1}`,
    })),
  };
}

function makeApi() {
  return {
    getFile: vi.fn(),
    sendAudio: vi.fn().mockResolvedValue({ message_id: 100 }),
    sendMediaGroup: vi.fn().mockResolvedValue([]),
  };
}
