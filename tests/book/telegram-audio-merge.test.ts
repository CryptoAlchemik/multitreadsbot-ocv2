import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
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

    await mergeDeliveredBookAudio(api as never, book);

    const media = api.sendMediaGroup.mock.calls[0]?.[1];
    expect(media?.[0]).toMatchObject({ type: "audio", title: "Chapter 1", performer: "Audiobook" });
    expect(media?.[1]).toMatchObject({ type: "audio", title: "Chapter 2", performer: "Audiobook" });
    expect(media?.[0]?.media).toMatchObject({ fileData: "file-1" });
    expect(media?.[1]?.media).toMatchObject({ fileData: "file-2" });
  });

  it("persists acknowledged batches and refuses automatic duplicates after an ambiguous failure", async () => {
    initBookProgressState(path.join(os.tmpdir(), "book-repost-tests", "book-state.json"));
    const book = makeBook(11);
    const api = makeApi();
    api.sendMediaGroup
      .mockImplementationOnce(async () => {
        expect(book.telegramChapterAudioDeliveryAmbiguous).toBe(true);
        return [];
      })
      .mockRejectedValueOnce(new Error("network response lost"));

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({ kind: "ambiguous" });
    expect(api.sendMediaGroup).toHaveBeenCalledTimes(2);
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
    expect(book.telegramChapterAudioDeliveryAmbiguous).toBe(true);
    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({ kind: "ambiguous" });
    expect(api.sendMediaGroup).toHaveBeenCalledTimes(2);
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
