import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { GrammyError, InputFile } from "grammy";
import { BookMergeError, backfillCompletedBookAlbums, clearRejectedBackfillGroup, markFinalAlbumGroupsDelivered, mergeDeliveredBookAudio, resolveFinalAlbumGroup } from "../../src/book/telegram-audio-merge.js";
import { fullChapterOggPath } from "../../src/book/chapter-audio.js";
import {
  flushBookProgressState,
  getBook,
  getBookDataDir,
  initBookProgressState,
  resetBookProgressState,
  saveBook,
} from "../../src/book/progress.js";
import type { StoredBookState } from "../../src/book/progress.js";
import { useIsolatedScratchDir } from "../helpers/isolated-scratch.js";

const validOgg = fsSync.readFileSync(new URL("../fixtures/audiobook-validation.ogg", import.meta.url));

// Real Ogg validation spawns ffmpeg, which CI runners do not provide; only the committed fixture passes.
vi.mock("../../src/book/chapter-audio.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/book/chapter-audio.js")>();
  return { ...actual, isValidOggAudio: vi.fn(async (ogg: Buffer) => ogg.equals(validOgg)) };
});

describe("chapter audio repost", () => {
  useIsolatedScratchDir();
  let testDirectory: string;

  beforeEach(async () => {
    testDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "book-repost-tests-"));
  });

  afterEach(async () => {
    resetBookProgressState();
    await fs.rm(testDirectory, { recursive: true, force: true });
  });

  function statePath(): string {
    return path.join(testDirectory, "book-state.json");
  }

  it("persists delivery state in the initialized progress store", async () => {
    initBookProgressState(statePath());
    const book = makeBook(1);
    await mergeDeliveredBookAudio(makeApi() as never, book);
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
  });

  it("clears a pre-send in-flight marker durably when local media cannot be read", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    const record = book.telegramChapterAudio?.[0];
    if (!record) throw new Error("Missing chapter audio fixture");
    delete record.fileId;
    saveBook(book);
    flushBookProgressState(true);
    const mediaPath = fullChapterOggPath(getBookDataDir(book.id), 0);
    await fs.mkdir(path.dirname(mediaPath), { recursive: true });
    await fs.writeFile(mediaPath, validOgg);
    await fs.rm(mediaPath);

    await expect(mergeDeliveredBookAudio(makeApi() as never, book)).rejects.toMatchObject({
      kind: "failed",
    });

    const durable = (
      JSON.parse(fsSync.readFileSync(filePath, "utf8")) as {
        books: Record<string, StoredBookState>;
      }
    ).books[book.id];
    expect(durable?.telegramChapterAudioInFlightGroup).toBeUndefined();
    resetBookProgressState();
    initBookProgressState(filePath);
    const recoveredBook = getBook(book.id);
    expect(recoveredBook?.telegramChapterAudioInFlightGroup).toBeUndefined();
    const retryApi = makeApi();
    await expect(mergeDeliveredBookAudio(retryApi as never, recoveredBook!)).rejects.toMatchObject({
      kind: "failed",
    });
    expect(retryApi.sendAudio).not.toHaveBeenCalled();
  });

  it("retains durable ambiguity when clearing a pre-send marker cannot be flushed", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    const record = book.telegramChapterAudio?.[0];
    if (!record) throw new Error("Missing chapter audio fixture");
    delete record.fileId;
    saveBook(book);
    flushBookProgressState(true);
    const mediaPath = fullChapterOggPath(getBookDataDir(book.id), 0);
    await fs.mkdir(path.dirname(mediaPath), { recursive: true });
    await fs.writeFile(mediaPath, validOgg);
    await fs.rm(mediaPath);
    const originalRename = fsSync.renameSync;
    let renames = 0;
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((...args) => {
      renames += 1;
      if (renames === 2) throw new Error("recovery rename fails");
      return originalRename(...args);
    });

    await expect(mergeDeliveredBookAudio(makeApi() as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    rename.mockRestore();

    const durable = (
      JSON.parse(fsSync.readFileSync(filePath, "utf8")) as {
        books: Record<string, StoredBookState>;
      }
    ).books[book.id];
    expect(durable?.telegramChapterAudioInFlightGroup).toBe(0);
    resetBookProgressState();
    initBookProgressState(filePath);
    const recoveredBook = getBook(book.id);
    const retryApi = makeApi();
    await expect(mergeDeliveredBookAudio(retryApi as never, recoveredBook!)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    expect(retryApi.sendAudio).not.toHaveBeenCalled();
  });

  it("preserves the interrupted marker when recovery flush and a later save both fail", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    book.telegramChapterAudioInFlightGroup = 0;
    saveBook(book);
    flushBookProgressState(true);
    const originalWrite = fsSync.writeFileSync;
    const originalRename = fsSync.renameSync;
    let renames = 0;
    let writes = 0;
    const write = vi.spyOn(fsSync, "writeFileSync").mockImplementation((...args) => {
      writes += 1;
      if (writes === 1) throw new Error("safety checkpoint write unavailable");
      return originalWrite(...args);
    });
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((...args) => {
      renames += 1;
      if (renames === 2 || renames === 3) throw new Error("disk unavailable");
      return originalRename(...args);
    });

    await expect(mergeDeliveredBookAudio(makeApi() as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    saveBook(book);
    try {
      flushBookProgressState(true);
    } catch {
      // A failed scheduled write must not erase the durable in-flight checkpoint.
    }
    rename.mockRestore();

    const durable = (
      JSON.parse(fsSync.readFileSync(filePath, "utf8")) as {
        books: Record<string, StoredBookState>;
      }
    ).books[book.id];
    expect(durable?.telegramChapterAudioInFlightGroup).toBe(0);
    expect(durable?.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    resetBookProgressState();
    initBookProgressState(filePath);
    const recoveredBook = getBook(book.id);
    const retryApi = makeApi();
    await expect(mergeDeliveredBookAudio(retryApi as never, recoveredBook!)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    expect(retryApi.sendAudio).not.toHaveBeenCalled();
  });

  it("keeps interrupted delivery confirmation-required after failed recovery flush then successful later write", async () => {
    const filePath = statePath();
    const book = makeBook(1);
    book.telegramChapterAudioInFlightGroup = 0;
    fsSync.writeFileSync(filePath, JSON.stringify({ books: { [book.id]: book } }));
    initBookProgressState(filePath);
    const recovered = getBook(book.id);
    if (!recovered) throw new Error("Missing recovered book fixture");
    const originalRename = fsSync.renameSync;
    let renames = 0;
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((...args) => {
      renames += 1;
      if (renames === 2) throw new Error("recovery flush unavailable");
      return originalRename(...args);
    });

    await expect(mergeDeliveredBookAudio(makeApi() as never, recovered)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    rename.mockRestore();
    recovered.title = "Later in-memory update";
    saveBook(recovered);
    flushBookProgressState(true);

    resetBookProgressState();
    initBookProgressState(filePath);
    const reloaded = getBook(book.id);
    expect(reloaded?.telegramChapterAudioInFlightGroup).toBe(0);
    expect(reloaded?.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    const retryApi = makeApi();
    await expect(mergeDeliveredBookAudio(retryApi as never, reloaded!)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    expect(retryApi.sendAudio).not.toHaveBeenCalled();
  });

  it("fails closed while every recovery write fails", async () => {
    const filePath = statePath();
    const book = makeBook(1);
    book.telegramChapterAudioInFlightGroup = 0;
    fsSync.writeFileSync(filePath, JSON.stringify({ books: { [book.id]: book } }));
    initBookProgressState(filePath);
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation(() => {
      throw new Error("disk unavailable");
    });
    try {
      await expect(
        mergeDeliveredBookAudio(makeApi() as never, getBook(book.id)!),
      ).rejects.toMatchObject({ kind: "ambiguous" });
      const retryApi = makeApi();
      await expect(
        mergeDeliveredBookAudio(retryApi as never, getBook(book.id)!),
      ).rejects.toMatchObject({ kind: "ambiguous" });
      expect(retryApi.sendAudio).not.toHaveBeenCalled();
    } finally {
      rename.mockRestore();
    }
  });

  it("resumes only remaining groups after group two has ambiguous delivery", async () => {
    initBookProgressState(statePath());
    const book = makeBook(11);
    const api = makeApi();
    api.sendMediaGroup
      .mockResolvedValueOnce(
        Array.from({ length: 9 }, (_, index) => ({ message_id: index + 1 })) as never,
      )
      .mockRejectedValueOnce(new Error("connection lost"));
    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([1]);

    const retryApi = makeApi();
    await mergeDeliveredBookAudio(retryApi as never, book, new Set([1]));

    expect(retryApi.sendMediaGroup).toHaveBeenCalledTimes(1);
    expect(book.telegramChapterAudioSentGroups).toEqual([0, 1]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
  });

  it("treats a rejected send as confirmation-required when both recovery flushes fail", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    saveBook(book);
    flushBookProgressState(true);
    const api = makeApi();
    api.sendAudio.mockRejectedValueOnce(makeGrammyError(400));
    const originalRename = fsSync.renameSync;
    let renames = 0;
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((...args) => {
      renames += 1;
      if (renames >= 2) throw new Error("disk unavailable");
      return originalRename(...args);
    });

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    rename.mockRestore();

    expect(api.sendAudio).toHaveBeenCalledTimes(1);
    const durable = (
      JSON.parse(fsSync.readFileSync(filePath, "utf8")) as {
        books: Record<string, StoredBookState>;
      }
    ).books[book.id];
    expect(durable?.telegramChapterAudioInFlightGroup).toBe(0);

    resetBookProgressState();
    initBookProgressState(filePath);
    const recoveredBook = getBook(book.id);
    expect(recoveredBook?.telegramChapterAudioInFlightGroup).toBe(0);
    const retryApi = makeApi();
    await expect(mergeDeliveredBookAudio(retryApi as never, recoveredBook!)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    expect(retryApi.sendAudio).not.toHaveBeenCalled();
    await expect(
      mergeDeliveredBookAudio(retryApi as never, recoveredBook!, new Set([0])),
    ).resolves.toEqual({ complete: true });
    expect(retryApi.sendAudio).toHaveBeenCalledTimes(1);
  });

  it("requires confirmation after a successful send whose sent checkpoint cannot flush", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    const api = makeApi();
    const originalRename = fsSync.renameSync;
    let renames = 0;
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((...args) => {
      renames += 1;
      if (renames === 2) throw new Error("disk full");
      return originalRename(...args);
    });

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    rename.mockRestore();

    expect(api.sendAudio).toHaveBeenCalledTimes(1);
    expect(book.telegramChapterAudioSentGroups).toEqual([]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    expect(book.telegramChapterAudioInFlightGroup).toBe(0);

    const retryApi = makeApi();
    await expect(mergeDeliveredBookAudio(retryApi as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    expect(retryApi.sendAudio).not.toHaveBeenCalled();

    await mergeDeliveredBookAudio(retryApi as never, book, new Set([0]));
    expect(retryApi.sendAudio).toHaveBeenCalledTimes(1);
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
    expect(book.telegramChapterAudioInFlightGroup).toBeUndefined();
  });

  it.each(["write", "rename"] as const)(
    "keeps the canonical in-flight marker ambiguous after both post-send %s checkpoints fail",
    async (failure) => {
      const filePath = statePath();
      initBookProgressState(filePath);
      const book = makeBook(1);
      saveBook(book);
      flushBookProgressState(true);
      const api = makeApi();
      let writes = 0;
      let renames = 0;
      const originalWrite = fsSync.writeFileSync;
      const originalRename = fsSync.renameSync;
      const write = vi.spyOn(fsSync, "writeFileSync").mockImplementation((...args) => {
        writes += 1;
        if (failure === "write" && writes >= 2) throw new Error("disk unavailable");
        return originalWrite(...args);
      });
      const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((...args) => {
        renames += 1;
        if (failure === "rename" && renames >= 2) throw new Error("disk unavailable");
        return originalRename(...args);
      });

      await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
        kind: "ambiguous",
      });
      write.mockRestore();
      rename.mockRestore();

      expect(api.sendAudio).toHaveBeenCalledTimes(1);
      const durable = (
        JSON.parse(fsSync.readFileSync(filePath, "utf8")) as {
          books: Record<string, StoredBookState>;
        }
      ).books[book.id];
      expect(durable?.telegramChapterAudioInFlightGroup).toBe(0);
      expect(durable?.telegramChapterAudioSentGroups).toBeUndefined();

      resetBookProgressState();
      initBookProgressState(filePath);
      const recoveredBook = getBook(book.id);
      expect(recoveredBook?.telegramChapterAudioInFlightGroup).toBe(0);
      expect(recoveredBook?.telegramChapterAudioAmbiguousGroups).toEqual([]);
      const recoveryApi = makeApi();
      await expect(
        mergeDeliveredBookAudio(recoveryApi as never, recoveredBook!),
      ).rejects.toMatchObject({ kind: "ambiguous" });
      expect(recoveryApi.sendAudio).not.toHaveBeenCalled();
      await mergeDeliveredBookAudio(recoveryApi as never, recoveredBook!, new Set([0]));
      expect(recoveryApi.sendAudio).toHaveBeenCalledTimes(1);
      expect(recoveredBook?.telegramChapterAudioSentGroups).toEqual([0]);
      expect(recoveredBook?.telegramChapterAudioAmbiguousGroups).toEqual([]);
      expect(recoveredBook?.telegramChapterAudioInFlightGroup).toBeUndefined();
    },
  );

  it("keeps a confirmed successful retry ambiguous after both post-send flushes fail and reload", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    book.telegramChapterAudioInFlightGroup = 0;
    book.telegramChapterAudioAmbiguousGroups = [0];
    saveBook(book);
    flushBookProgressState(true);
    const api = makeApi();
    const originalRename = fsSync.renameSync;
    let renames = 0;
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((...args) => {
      renames += 1;
      if (renames >= 3) throw new Error("disk unavailable");
      return originalRename(...args);
    });

    await expect(mergeDeliveredBookAudio(api as never, book, new Set([0]))).rejects.toMatchObject({ kind: "ambiguous" });
    rename.mockRestore();
    expect(api.sendAudio).toHaveBeenCalledTimes(1);

    resetBookProgressState();
    initBookProgressState(filePath);
    const recoveredBook = getBook(book.id);
    expect(recoveredBook?.telegramChapterAudioInFlightGroup).toBe(0);
    const ordinaryApi = makeApi();
    await expect(mergeDeliveredBookAudio(ordinaryApi as never, recoveredBook!)).rejects.toMatchObject({ kind: "ambiguous" });
    expect(ordinaryApi.sendAudio).not.toHaveBeenCalled();
    const confirmedApi = makeApi();
    await mergeDeliveredBookAudio(confirmedApi as never, recoveredBook!, new Set([0]));
    expect(confirmedApi.sendAudio).toHaveBeenCalledTimes(1);
  });

  it("persists the ambiguous sent group before returning when its sent checkpoint cannot flush", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    const api = makeApi();
    const originalRename = fsSync.renameSync;
    let renames = 0;
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((...args) => {
      renames += 1;
      if (renames === 2) throw new Error("disk full");
      return originalRename(...args);
    });

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    rename.mockRestore();

    expect(api.sendAudio).toHaveBeenCalledTimes(1);
    const canonical = JSON.parse(fsSync.readFileSync(filePath, "utf8")) as {
      books: Record<string, StoredBookState>;
    };
    expect(canonical.books[book.id]?.telegramChapterAudioSentGroups).toEqual([]);
    expect(canonical.books[book.id]?.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    expect(canonical.books[book.id]?.telegramChapterAudioInFlightGroup).toBe(0);

    resetBookProgressState();
    initBookProgressState(filePath);
    const recoveredBook = getBook(book.id);
    expect(recoveredBook?.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    const recoveredApi = makeApi();
    await expect(
      mergeDeliveredBookAudio(recoveredApi as never, recoveredBook!),
    ).rejects.toMatchObject({ kind: "ambiguous" });
    expect(recoveredApi.sendAudio).not.toHaveBeenCalled();
    await expect(
      mergeDeliveredBookAudio(recoveredApi as never, recoveredBook!, new Set([0])),
    ).resolves.toEqual({ complete: true });
    expect(recoveredApi.sendAudio).toHaveBeenCalledTimes(1);
  });

  it.each([1, 2, 10, 11])(
    "resends %i delivered chapter audios as separate media items",
    async (count) => {
      initBookProgressState(statePath());
      const book = makeBook(count);
      const api = makeApi();

      await mergeDeliveredBookAudio(api as never, book);

      expect(api.sendMediaGroup.mock.calls.map(([, media]) => media.length)).toEqual(
        count === 1 ? [] : count <= 10 ? [count] : [9, 2],
      );
      expect(api.sendAudio).toHaveBeenCalledTimes(count === 1 ? 1 : 0);
      const files =
        count === 1
          ? [api.sendAudio.mock.calls[0]?.[1]]
          : api.sendMediaGroup.mock.calls.flatMap(([, media]) => media.map((item) => item.media));
      expect(files).toEqual(book.telegramChapterAudio?.map(({ fileId }) => fileId));
      expect(api.getFile).not.toHaveBeenCalled();
    },
  );

  it("preserves per-chapter titles and performer metadata in the album", async () => {
    initBookProgressState(statePath());
    const book = makeBook(2);
    const api = makeApi();

    await expect(mergeDeliveredBookAudio(api as never, book)).resolves.toEqual({ complete: true });

    const media = api.sendMediaGroup.mock.calls[0]?.[1];
    expect(media?.[0]).toMatchObject({ type: "audio", title: "Chapter 1", performer: "Audiobook" });
    expect(media?.[1]).toMatchObject({ type: "audio", title: "Chapter 2", performer: "Audiobook" });
    expect(media?.[0]?.media).toBe("file-1");
    expect(media?.[1]?.media).toBe("file-2");
  });

  it("stops after an ambiguous group and leaves later groups retryable", async () => {
    initBookProgressState(statePath());
    const book = makeBook(21);
    const api = makeApi();
    api.sendMediaGroup.mockRejectedValueOnce(new Error("network response lost"));

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    expect(api.sendMediaGroup).toHaveBeenCalledTimes(1);
    expect(book.telegramChapterAudioSentGroups).toEqual([]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    expect(book.telegramChapterAudioInFlightGroup).toBe(0);

    await expect(mergeDeliveredBookAudio(api as never, book, new Set([0]))).resolves.toEqual({
      complete: true,
    });
    expect(api.sendMediaGroup).toHaveBeenCalledTimes(4);
    expect(book.telegramChapterAudioSentGroups).toEqual([0, 1, 2]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
  });

  it.each(["write", "rename"] as const)(
    "requires confirmation after an ambiguous response and failed %s checkpoint in the same process and after reload",
    async (failure) => {
      const filePath = statePath();
      initBookProgressState(filePath);
      const book = makeBook(1);
      const api = makeApi();
      api.sendAudio.mockRejectedValueOnce(new Error("response lost"));
      const originalWrite = fsSync.writeFileSync;
      const originalRename = fsSync.renameSync;
      let writes = 0;
      let renames = 0;
      const write = vi.spyOn(fsSync, "writeFileSync").mockImplementation((...args) => {
        writes += 1;
        if (failure === "write" && writes >= 2) throw new Error("disk unavailable");
        return originalWrite(...args);
      });
      const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((...args) => {
        renames += 1;
        if (failure === "rename" && renames >= 2) throw new Error("disk unavailable");
        return originalRename(...args);
      });

      await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
        kind: "ambiguous",
      });
      write.mockRestore();
      rename.mockRestore();

      expect(book.telegramChapterAudioInFlightGroup).toBe(0);
      expect(book.telegramChapterAudioAmbiguousGroups).toEqual([0]);
      const sameProcessApi = makeApi();
      await expect(mergeDeliveredBookAudio(sameProcessApi as never, book)).rejects.toMatchObject({
        kind: "ambiguous",
      });
      expect(sameProcessApi.sendAudio).not.toHaveBeenCalled();

      resetBookProgressState();
      initBookProgressState(filePath);
      const recoveredBook = getBook(book.id);
      expect(recoveredBook?.telegramChapterAudioInFlightGroup).toBe(0);
      const recoveredApi = makeApi();
      await expect(
        mergeDeliveredBookAudio(recoveredApi as never, recoveredBook!),
      ).rejects.toMatchObject({ kind: "ambiguous" });
      expect(recoveredApi.sendAudio).not.toHaveBeenCalled();
      await expect(
        mergeDeliveredBookAudio(recoveredApi as never, recoveredBook!, new Set([0])),
      ).resolves.toEqual({ complete: true });
      expect(recoveredApi.sendAudio).toHaveBeenCalledTimes(1);
    },
  );

  it("reports old ambiguity after sending safe groups while preserving their checkpoints", async () => {
    initBookProgressState(statePath());
    const book = makeBook(11);
    book.telegramChapterAudioAmbiguousGroups = [1];
    const api = makeApi();

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });

    expect(api.sendMediaGroup).toHaveBeenCalledTimes(1);
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([1]);
  });

  it("blocks automatic resend when a group has an ambiguous outcome", async () => {
    initBookProgressState(statePath());
    const book = makeBook(2);
    book.telegramChapterAudioAmbiguousGroups = [0];
    const api = makeApi();

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    expect(api.sendMediaGroup).not.toHaveBeenCalled();
  });

  it("reports unresolved ambiguity after explicitly retrying one group and does not resend its checkpoint", async () => {
    initBookProgressState(statePath());
    const book = makeBook(21);
    book.telegramChapterAudioAmbiguousGroups = [0, 2];
    const api = makeApi();

    await expect(mergeDeliveredBookAudio(api as never, book, new Set([0]))).rejects.toMatchObject({
      kind: "ambiguous",
    });

    expect(book.telegramChapterAudioSentGroups).toEqual([0, 1]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([2]);

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    expect(book.telegramChapterAudioSentGroups).toEqual([0, 1]);
    expect(api.sendMediaGroup).toHaveBeenCalledTimes(2);
  });

  it("does not send an explicitly retried group when its in-flight flush fails", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    book.telegramChapterAudioAmbiguousGroups = [0];
    saveBook(book);
    flushBookProgressState(true);
    const api = makeApi();
    vi.useFakeTimers();
    let writes = 0;
    let renames = 0;
    const originalWrite = fsSync.writeFileSync;
    const originalRename = fsSync.renameSync;
    const write = vi.spyOn(fsSync, "writeFileSync").mockImplementation((...args) => {
      writes += 1;
      if (writes >= 1) throw new Error("disk full");
      return originalWrite(...args);
    });
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((...args) => {
      renames += 1;
      return originalRename(...args);
    });

    await expect(mergeDeliveredBookAudio(api as never, book, new Set([0]))).rejects.toMatchObject({
      kind: "ambiguous",
    });
    expect(writes).toBe(2);
    expect(renames).toBe(0);
    rename.mockRestore();
    await vi.advanceTimersByTimeAsync(1_000);
    vi.useRealTimers();

    expect(api.sendAudio).not.toHaveBeenCalled();
    const canonical = JSON.parse(fsSync.readFileSync(filePath, "utf8")) as {
      books: Record<string, StoredBookState>;
    };
    expect(canonical.books[book.id]?.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    expect(canonical.books[book.id]?.telegramChapterAudioInFlightGroup).toBeUndefined();
  });

  it("stops before all later batches when a later pre-send checkpoint fails", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(21);
    book.telegramChapterAudioAmbiguousGroups = [2];
    saveBook(book);
    flushBookProgressState(true);
    const api = makeApi();
    const originalRename = fsSync.renameSync;
    let renames = 0;
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((...args) => {
      renames += 1;
      if (renames === 3) throw new Error("second batch pre-send checkpoint unavailable");
      return originalRename(...args);
    });

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "failed",
    });
    rename.mockRestore();

    expect(api.sendMediaGroup).toHaveBeenCalledTimes(1);
    expect(api.sendMediaGroup.mock.calls[0]?.[1].map((item) => item.media)).toEqual([
      "file-1",
      "file-2",
      "file-3",
      "file-4",
      "file-5",
      "file-6",
      "file-7",
      "file-8",
      "file-9",
      "file-10",
    ]);
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([2]);
    expect(book.telegramChapterAudioInFlightGroup).toBeUndefined();

    const durable = (
      JSON.parse(fsSync.readFileSync(filePath, "utf8")) as {
        books: Record<string, StoredBookState>;
      }
    ).books[book.id];
    expect(durable?.telegramChapterAudioSentGroups).toEqual([0]);
    expect(durable?.telegramChapterAudioAmbiguousGroups).toEqual([2]);
    expect(durable?.telegramChapterAudioInFlightGroup).toBeUndefined();
  });

  it("keeps a confirmed retry ambiguous and retryable after a failed checkpoint and reload", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    book.telegramChapterAudioAmbiguousGroups = [0];
    saveBook(book);
    flushBookProgressState(true);

    const api = makeApi();
    const originalRename = fsSync.renameSync;
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation(() => {
      throw new Error("disk full");
    });
    await expect(mergeDeliveredBookAudio(api as never, book, new Set([0]))).rejects.toMatchObject({
      kind: "ambiguous",
    });
    rename.mockRestore();

    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(book.telegramChapterAudioSentGroups).toEqual([]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([0]);

    resetBookProgressState();
    initBookProgressState(filePath);
    const recoveredBook = getBook(book.id);
    expect(recoveredBook?.telegramChapterAudioSentGroups).toBeUndefined();
    expect(recoveredBook?.telegramChapterAudioAmbiguousGroups).toEqual([0]);

    const recoveredApi = makeApi();
    await expect(
      mergeDeliveredBookAudio(recoveredApi as never, recoveredBook!),
    ).rejects.toMatchObject({ kind: "ambiguous" });
    expect(recoveredApi.sendAudio).not.toHaveBeenCalled();
    await expect(
      mergeDeliveredBookAudio(recoveredApi as never, recoveredBook!, new Set([0])),
    ).resolves.toEqual({ complete: true });
    expect(recoveredApi.sendAudio).toHaveBeenCalledTimes(1);
  });

  it("preserves ambiguity when persisting a confirmed retry after send fails", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    book.telegramChapterAudioAmbiguousGroups = [0];
    const api = makeApi();
    const originalRename = fsSync.renameSync;
    let renames = 0;
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((...args) => {
      renames += 1;
      if (renames === 3) throw new Error("disk full");
      return originalRename(...args);
    });

    await expect(mergeDeliveredBookAudio(api as never, book, new Set([0]))).rejects.toMatchObject({
      kind: "ambiguous",
    });
    rename.mockRestore();

    expect(api.sendAudio).toHaveBeenCalledTimes(1);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    expect(book.telegramChapterAudioInFlightGroup).toBe(0);
  });

  it("keeps an interrupted in-flight checkpoint until explicit recovery", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    book.telegramChapterAudioInFlightGroup = 0;
    book.telegramChapterAudioAmbiguousGroups = [0];
    saveBook(book);
    flushBookProgressState(true);
    await expect(mergeDeliveredBookAudio(makeApi() as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });

    expect(book.telegramChapterAudioInFlightGroup).toBe(0);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([0]);

    const durableBook = (
      JSON.parse(fsSync.readFileSync(filePath, "utf8")) as {
        books: Record<string, StoredBookState>;
      }
    ).books[book.id];
    expect(durableBook?.telegramChapterAudioInFlightGroup).toBe(0);
    expect(durableBook?.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    expect(fsSync.existsSync(`${filePath}.tmp`)).toBe(false);

    resetBookProgressState();
    initBookProgressState(filePath);
    const recoveredBook = getBook(book.id);
    expect(recoveredBook?.telegramChapterAudioInFlightGroup).toBe(0);
    expect(recoveredBook?.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    const api = makeApi();
    await expect(mergeDeliveredBookAudio(api as never, recoveredBook!)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(recoveredBook?.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    const confirmedApi = makeApi();
    await expect(
      mergeDeliveredBookAudio(confirmedApi as never, recoveredBook!, new Set([0])),
    ).resolves.toEqual({ complete: true });
    expect(confirmedApi.sendAudio).toHaveBeenCalledTimes(1);
  });

  it("explicitly retries an in-flight-only recovered group", async () => {
    initBookProgressState(statePath());
    const book = makeBook(1);
    book.telegramChapterAudioInFlightGroup = 0;
    const api = makeApi();

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    expect(api.sendAudio).not.toHaveBeenCalled();

    await expect(mergeDeliveredBookAudio(api as never, book, new Set([0]))).resolves.toEqual({
      complete: true,
    });

    expect(api.sendAudio).toHaveBeenCalledTimes(1);
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
  });

  it("keeps interrupted delivery ambiguous when the fresh pre-send checkpoint fails", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    book.telegramChapterAudioInFlightGroup = 0;
    book.telegramChapterAudioAmbiguousGroups = [0];
    saveBook(book);
    flushBookProgressState(true);
    const originalRename = fsSync.renameSync;
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation(() => {
      throw new Error("disk full");
    });

    await expect(
      mergeDeliveredBookAudio(makeApi() as never, book, new Set([0])),
    ).rejects.toMatchObject({ kind: "ambiguous" });
    rename.mockRestore();
    expect(book.telegramChapterAudioInFlightGroup).toBe(0);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([0]);
  });

  it("does not clear recovered ambiguity when its pre-send checkpoint cannot be persisted", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    book.telegramChapterAudioInFlightGroup = 0;
    book.telegramChapterAudioAmbiguousGroups = [0];
    saveBook(book);
    flushBookProgressState(true);
    const originalRename = fsSync.renameSync;
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation(() => {
      throw new Error("disk full");
    });

    const api = makeApi();
    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    rename.mockRestore();
    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(book.telegramChapterAudioInFlightGroup).toBe(0);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([0]);
  });

  it.each(["write", "rename"] as const)(
    "keeps the in-flight checkpoint when the %s operation fails",
    async (failure) => {
      const filePath = statePath();
      initBookProgressState(filePath);
      const book = makeBook(1);
      book.telegramChapterAudioInFlightGroup = 0;
      book.telegramChapterAudioAmbiguousGroups = [0];
      saveBook(book);
      flushBookProgressState(true);

      let writes = 0;
      let renames = 0;
      const originalWrite = fsSync.writeFileSync;
      const originalRename = fsSync.renameSync;
      const write = vi.spyOn(fsSync, "writeFileSync").mockImplementation((...args) => {
        writes += 1;
        if (failure === "write" && writes >= 2) throw new Error("disk full");
        return originalWrite(...args);
      });
      const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((...args) => {
        renames += 1;
        if (failure === "rename" && renames >= 1) throw new Error("disk full");
        return originalRename(...args);
      });

      await expect(mergeDeliveredBookAudio(makeApi() as never, book)).rejects.toMatchObject({
        kind: "ambiguous",
      });
      write.mockRestore();
      rename.mockRestore();

      const durableBook = (
        JSON.parse(fsSync.readFileSync(filePath, "utf8")) as {
          books: Record<string, StoredBookState>;
        }
      ).books[book.id];
      expect(durableBook?.telegramChapterAudioInFlightGroup).toBe(0);
      expect(durableBook?.telegramChapterAudioAmbiguousGroups).toEqual([0]);
      expect(fsSync.existsSync(`${filePath}.tmp`)).toBe(false);

      vi.useFakeTimers();
      saveBook(book);
      await vi.advanceTimersByTimeAsync(1_000);
      vi.useRealTimers();
      const afterScheduledWrite = JSON.parse(fsSync.readFileSync(filePath, "utf8")) as {
        books: Record<string, StoredBookState>;
      };
      expect(afterScheduledWrite.books[book.id]?.telegramChapterAudioInFlightGroup).toBe(0);

      resetBookProgressState();
      initBookProgressState(filePath);
      const recoveredBook = getBook(book.id);
      expect(recoveredBook?.telegramChapterAudioInFlightGroup).toBe(0);
      expect(recoveredBook?.telegramChapterAudioAmbiguousGroups).toEqual([0]);
      const api = makeApi();
      await expect(mergeDeliveredBookAudio(api as never, recoveredBook!)).rejects.toMatchObject({
        kind: "ambiguous",
      });
      expect(api.sendAudio).not.toHaveBeenCalled();
    },
  );

  it("does not schedule writes that can erase an interrupted in-flight checkpoint", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    book.telegramChapterAudioInFlightGroup = 0;
    book.telegramChapterAudioAmbiguousGroups = [0];
    saveBook(book);
    flushBookProgressState(true);
    const api = makeApi();
    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });

    const canonical = JSON.parse(fsSync.readFileSync(filePath, "utf8")) as {
      books: Record<string, StoredBookState>;
    };
    expect(canonical.books[book.id]?.telegramChapterAudioInFlightGroup).toBe(0);
    expect(canonical.books[book.id]?.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    expect(api.sendAudio).not.toHaveBeenCalled();

    resetBookProgressState();
    initBookProgressState(filePath);
    const recoveredBook = getBook(book.id);
    expect(recoveredBook?.telegramChapterAudioInFlightGroup).toBe(0);
    const recoveredApi = makeApi();
    await expect(
      mergeDeliveredBookAudio(recoveredApi as never, recoveredBook!),
    ).rejects.toMatchObject({ kind: "ambiguous" });
    expect(recoveredApi.sendAudio).not.toHaveBeenCalled();
    await expect(
      mergeDeliveredBookAudio(recoveredApi as never, recoveredBook!, new Set([0])),
    ).resolves.toEqual({ complete: true });
    expect(recoveredApi.sendAudio).toHaveBeenCalledTimes(1);
  });

  it("retries an explicitly confirmed ambiguous group only once", async () => {
    initBookProgressState(statePath());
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
    initBookProgressState(statePath());
    const book = makeBook(11);
    book.telegramChapterAudioSentGroups = [0];
    book.telegramChapterAudioAmbiguousGroups = [1];
    const api = makeApi();

    await mergeDeliveredBookAudio(api as never, book, new Set([1]));

    expect(
      api.sendMediaGroup.mock.calls.map(([, media]) => media.map((item) => item.media)),
    ).toEqual([["file-10", "file-11"]]);
    expect(book.telegramChapterAudioSentGroups).toEqual([0, 1]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
    expect(book.telegramChapterAudioInFlightGroup).toBeUndefined();
  });

  it("keeps a confirmed sent-and-ambiguous retry fail-closed when both post-send flushes fail", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(11);
    book.telegramChapterAudioSentGroups = [0, 1];
    book.telegramChapterAudioAmbiguousGroups = [1];
    saveBook(book);
    flushBookProgressState(true);
    const api = makeApi();
    let renames = 0;
    const originalRename = fsSync.renameSync;
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((...args) => {
      renames += 1;
      if (renames >= 3) throw new Error("disk unavailable");
      return originalRename(...args);
    });

    await expect(mergeDeliveredBookAudio(api as never, book, new Set([1]))).rejects.toMatchObject({
      kind: "ambiguous",
    });
    rename.mockRestore();

    expect(api.sendMediaGroup).toHaveBeenCalledTimes(1);
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([1]);
    expect(book.telegramChapterAudioInFlightGroup).toBe(1);
    const sameProcessApi = makeApi();
    await expect(mergeDeliveredBookAudio(sameProcessApi as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    expect(sameProcessApi.sendMediaGroup).not.toHaveBeenCalled();

    resetBookProgressState();
    initBookProgressState(filePath);
    const recoveredBook = getBook(book.id);
    expect(recoveredBook?.telegramChapterAudioSentGroups).toEqual([0]);
    expect(recoveredBook?.telegramChapterAudioAmbiguousGroups).toEqual([1]);
    const recoveryApi = makeApi();
    await expect(mergeDeliveredBookAudio(recoveryApi as never, recoveredBook!)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    expect(recoveryApi.sendMediaGroup).not.toHaveBeenCalled();
    await mergeDeliveredBookAudio(recoveryApi as never, recoveredBook!, new Set([1]));
    expect(recoveryApi.sendMediaGroup).toHaveBeenCalledTimes(1);
    expect(recoveredBook?.telegramChapterAudioSentGroups).toEqual([0, 1]);
  });

  it.each(["renamed then throws", "fails before rename"] as const)(
    "keeps confirmed retry confirmation-required after accepted send and both post-send flushes fail (%s)",
    async (firstFault) => {
      const filePath = statePath();
      initBookProgressState(filePath);
      const book = makeBook(11);
      book.telegramChapterAudioSentGroups = [0, 1];
      book.telegramChapterAudioAmbiguousGroups = [1];
      saveBook(book);
      flushBookProgressState(true);
      const api = makeApi();
      const originalRename = fsSync.renameSync;
      let renames = 0;
      let writes = 0;
      let sendAttempted = false;
      api.sendMediaGroup.mockImplementation(async (...args) => {
        sendAttempted = true;
        return { ok: true, result: [] } as never;
      });
      const originalWrite = fsSync.writeFileSync;
      const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((...args) => {
        renames += 1;
        if (sendAttempted && firstFault === "renamed then throws") {
          originalRename(...args);
          throw new Error("rename completed but reported failure");
        }
        return originalRename(...args);
      });
      const write = vi.spyOn(fsSync, "writeFileSync").mockImplementation((...args) => {
        writes += 1;
        if (sendAttempted && firstFault === "fails before rename")
          throw new Error("post-send write unavailable");
        return originalWrite(...args);
      });

      await expect(mergeDeliveredBookAudio(api as never, book, new Set([1]))).rejects.toMatchObject({
        kind: "ambiguous",
      });
      rename.mockRestore();
      write.mockRestore();
      expect(api.sendMediaGroup).toHaveBeenCalledTimes(1);

      resetBookProgressState();
      initBookProgressState(filePath);
      const recoveredBook = getBook(book.id);
      const durable = (
        JSON.parse(fsSync.readFileSync(filePath, "utf8")) as {
          books: Record<string, StoredBookState>;
        }
      ).books[book.id];
      expect(durable?.telegramChapterAudioSentGroups).toEqual([0]);
      expect(durable?.telegramChapterAudioAmbiguousGroups).toContain(1);
      expect(durable?.telegramChapterAudioInFlightGroup).toBe(1);
      const recoveryApi = makeApi();
      await expect(mergeDeliveredBookAudio(recoveryApi as never, recoveredBook!)).rejects.toMatchObject({
        kind: "ambiguous",
      });
      expect(recoveryApi.sendMediaGroup).not.toHaveBeenCalled();
      expect(recoveredBook?.telegramChapterAudioSentGroups).toEqual([0]);
      await mergeDeliveredBookAudio(recoveryApi as never, recoveredBook!, new Set([1]));
      expect(recoveryApi.sendMediaGroup).toHaveBeenCalledTimes(1);
      expect(recoveredBook?.telegramChapterAudioSentGroups).toEqual(
        [0, 1],
      );
    },
  );

  it("does not retry a sent and ambiguous interrupted group without confirmation", async () => {
    initBookProgressState(statePath());
    const book = makeBook(11);
    book.telegramChapterAudioSentGroups = [0];
    book.telegramChapterAudioAmbiguousGroups = [1];
    const api = makeApi();

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });

    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([1]);
  });

  it("retries an interrupted group after persisting both recovery checkpoints", async () => {
    initBookProgressState(statePath());
    const book = makeBook(21);
    book.telegramChapterAudioSentGroups = [0, 1];
    book.telegramChapterAudioInFlightGroup = 1;
    const api = makeApi();

    await mergeDeliveredBookAudio(api as never, book, new Set([1]));

    expect(
      api.sendMediaGroup.mock.calls.map(([, media]) => media.map((item) => item.media)),
    ).toEqual([
      [
        "file-11",
        "file-12",
        "file-13",
        "file-14",
        "file-15",
        "file-16",
        "file-17",
        "file-18",
        "file-19",
      ],
      ["file-20", "file-21"],
    ]);
    expect(book.telegramChapterAudioSentGroups).toEqual([0, 1, 2]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
    expect(book.telegramChapterAudioInFlightGroup).toBeUndefined();
  });

  it("retains all other sent checkpoints after confirming one ambiguous retry", async () => {
    initBookProgressState(statePath());
    const book = makeBook(31);
    book.telegramChapterAudioSentGroups = [0, 1, 3];
    book.telegramChapterAudioAmbiguousGroups = [1];
    const api = makeApi();

    await mergeDeliveredBookAudio(api as never, book, new Set([1]));

    expect(
      api.sendMediaGroup.mock.calls.map(([, media]) => media.map((item) => item.media)),
    ).toEqual([
      [
        "file-11",
        "file-12",
        "file-13",
        "file-14",
        "file-15",
        "file-16",
        "file-17",
        "file-18",
        "file-19",
        "file-20",
      ],
      [
        "file-21",
        "file-22",
        "file-23",
        "file-24",
        "file-25",
        "file-26",
        "file-27",
        "file-28",
        "file-29",
      ],
    ]);
    expect(book.telegramChapterAudioSentGroups).toEqual([0, 1, 2, 3]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
  });

  it("resumes automatically after a Grammy Bot API rejection is durably checkpointed", async () => {
    initBookProgressState(statePath());
    const book = makeBook(11);
    const api = makeApi();
    api.sendMediaGroup.mockResolvedValueOnce([]).mockRejectedValueOnce(makeGrammyError(400));

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "failed",
    });
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
    expect(book.telegramChapterAudioInFlightGroup).toBeUndefined();
    const filePath = statePath();
    resetBookProgressState();
    initBookProgressState(filePath);
    const recoveredBook = getBook(book.id);
    expect(recoveredBook?.telegramChapterAudioInFlightGroup).toBeUndefined();
    expect(recoveredBook?.telegramChapterAudioAmbiguousGroups).toEqual([]);
    await expect(mergeDeliveredBookAudio(api as never, recoveredBook!)).resolves.toEqual({
      complete: true,
    });
    expect(api.sendMediaGroup).toHaveBeenCalledTimes(3);
    expect(recoveredBook?.telegramChapterAudioSentGroups).toEqual([0, 1]);
    expect(recoveredBook?.telegramChapterAudioAmbiguousGroups).toEqual([]);
  });

  it("resumes after a confirmed retry receives a definite Grammy rejection", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    book.telegramChapterAudioAmbiguousGroups = [0];
    saveBook(book);
    flushBookProgressState(true);
    const api = makeApi();
    api.sendAudio.mockRejectedValueOnce(makeGrammyError(400));

    await expect(mergeDeliveredBookAudio(api as never, book, new Set([0]))).rejects.toMatchObject({
      kind: "failed",
    });

    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    expect(book.telegramChapterAudioInFlightGroup).toBe(0);
    resetBookProgressState();
    initBookProgressState(filePath);
    const recoveredBook = getBook(book.id);
    expect(recoveredBook?.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    expect(recoveredBook?.telegramChapterAudioInFlightGroup).toBe(0);
    const recoveredApi = makeApi();
    await expect(
      mergeDeliveredBookAudio(recoveredApi as never, recoveredBook!),
    ).rejects.toMatchObject({ kind: "ambiguous" });
    expect(recoveredApi.sendAudio).not.toHaveBeenCalled();
  });

  it("requires explicit confirmation after a durably recorded definite rejection", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    const api = makeApi();
    api.sendAudio.mockRejectedValueOnce(makeGrammyError(400));

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "failed",
    });
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
    expect(book.telegramChapterAudioInFlightGroup).toBeUndefined();
    resetBookProgressState();
    initBookProgressState(filePath);
    const recoveredBook = getBook(book.id);
    const recoveryApi = makeApi();
    await expect(mergeDeliveredBookAudio(recoveryApi as never, recoveredBook!)).resolves.toEqual({
      complete: true,
    });
    expect(recoveryApi.sendAudio).toHaveBeenCalledTimes(1);
  });

  it("retains the durable in-flight marker when a definite rejection cannot be checkpointed", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    saveBook(book);
    flushBookProgressState(true);
    const api = makeApi();
    api.sendAudio.mockRejectedValueOnce(Object.assign(new Error("rejected"), { error_code: 400 }));
    const originalRename = fsSync.renameSync;
    let renames = 0;
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((...args) => {
      renames += 1;
      if (renames === 2) throw new Error("disk unavailable");
      return originalRename(...args);
    });

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    rename.mockRestore();
    const canonical = JSON.parse(fsSync.readFileSync(filePath, "utf8")) as {
      books: Record<string, StoredBookState>;
    };
    expect(canonical.books[book.id]?.telegramChapterAudioInFlightGroup).toBe(0);

    resetBookProgressState();
    initBookProgressState(filePath);
    const recoveredBook = getBook(book.id);
    const recoveredApi = makeApi();
    await expect(
      mergeDeliveredBookAudio(recoveredApi as never, recoveredBook!),
    ).rejects.toMatchObject({ kind: "ambiguous" });
    expect(recoveredApi.sendAudio).not.toHaveBeenCalled();
    const originalSendAudio = recoveredApi.sendAudio.getMockImplementation();
    recoveredApi.sendAudio.mockImplementation(async (...args) => {
      const beforeSend = (
        JSON.parse(fsSync.readFileSync(filePath, "utf8")) as {
          books: Record<string, StoredBookState>;
        }
      ).books[book.id];
      expect(beforeSend?.telegramChapterAudioInFlightGroup).toBe(0);
      return originalSendAudio?.(...args);
    });
    await mergeDeliveredBookAudio(recoveredApi as never, recoveredBook!, new Set([0]));
    expect(recoveredApi.sendAudio).toHaveBeenCalledTimes(1);
  });

  it("treats a generic error with an error code as ambiguous after confirmed retry and reload", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    book.telegramChapterAudioAmbiguousGroups = [0];
    saveBook(book);
    flushBookProgressState(true);
    const api = makeApi();
    api.sendAudio.mockRejectedValueOnce(
      Object.assign(new Error("custom transport failure"), { error_code: 400 }),
    );

    await expect(mergeDeliveredBookAudio(api as never, book, new Set([0]))).rejects.toMatchObject({
      kind: "ambiguous",
    });
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    expect(book.telegramChapterAudioInFlightGroup).toBe(0);
    resetBookProgressState();
    initBookProgressState(filePath);
    const recoveredBook = getBook(book.id);
    expect(recoveredBook?.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    expect(recoveredBook?.telegramChapterAudioInFlightGroup).toBe(0);
    const recoveredApi = makeApi();
    await expect(
      mergeDeliveredBookAudio(recoveredApi as never, recoveredBook!),
    ).rejects.toMatchObject({ kind: "ambiguous" });
    expect(recoveredApi.sendAudio).not.toHaveBeenCalled();
  });

  it("retries all confirmed ambiguous groups while preserving acknowledged groups", async () => {
    initBookProgressState(statePath());
    const book = makeBook(31);
    book.telegramChapterAudioSentGroups = [0, 2];
    book.telegramChapterAudioAmbiguousGroups = [1, 3];
    const api = makeApi();

    await mergeDeliveredBookAudio(api as never, book, new Set([1, 3]));

    expect(
      api.sendMediaGroup.mock.calls.map(([, media]) => media.map((item) => item.media)),
    ).toEqual([
      Array.from({ length: 10 }, (_, index) => `file-${index + 11}`),
      ["file-30", "file-31"],
    ]);
    expect(book.telegramChapterAudioSentGroups).toEqual([0, 1, 2, 3]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
  });

  it("does not mark a group ambiguous when its pre-send checkpoint cannot be persisted", async () => {
    initBookProgressState(statePath());
    const book = makeBook(1);
    const api = makeApi();
    const directory = testDirectory;
    const originalPath = path.join(directory, "book-state.json");
    await fs.mkdir(directory, { recursive: true });
    await fs.mkdir(originalPath);

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "failed",
    });
    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
    expect(book.telegramChapterAudioInFlightGroup).toBeUndefined();
  });

  it("does not mark a never-persisted initial checkpoint as ambiguous", async () => {
    initBookProgressState(statePath());
    const book = makeBook(1);
    const api = makeApi();
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation(() => {
      throw new Error("disk unavailable");
    });

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "failed",
    });

    rename.mockRestore();
    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(book.telegramChapterAudioInFlightGroup).toBeUndefined();
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
  });

  it("keeps an ambiguous send checkpoint when recording its failed response also fails", async () => {
    const book = makeBook(1);
    const api = makeApi();
    initBookProgressState(statePath());
    api.sendAudio.mockRejectedValueOnce(new Error("response lost"));
    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    expect(book.telegramChapterAudioInFlightGroup).toBe(0);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([0]);
  });

  it("keeps a pre-send checkpoint failure retryable after persistence recovers because no request started", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    const api = makeApi();
    saveBook(book);
    flushBookProgressState(true);
    const originalRename = fsSync.renameSync;
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation(() => {
      throw new Error("disk full");
    });

    vi.useFakeTimers();
    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "failed",
    });
    rename.mockRestore();
    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
    expect(book.telegramChapterAudioInFlightGroup).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1_000);
    vi.useRealTimers();
    const canonical = JSON.parse(fsSync.readFileSync(filePath, "utf8")) as {
      books: Record<string, StoredBookState>;
    };
    expect(canonical.books[book.id]?.telegramChapterAudioSentGroups).toBeUndefined();
    expect(canonical.books[book.id]?.telegramChapterAudioInFlightGroup).toBeUndefined();
    // The failed pre-send write never reached Telegram, so recovery may safely send after a fresh checkpoint.
    resetBookProgressState();
    initBookProgressState(filePath);
    const recoveredBook = getBook(book.id);
    expect(recoveredBook?.telegramChapterAudioAmbiguousGroups).toBeUndefined();
    expect(recoveredBook?.telegramChapterAudioInFlightGroup).toBeUndefined();
    const recoveredApi = makeApi();
    await expect(mergeDeliveredBookAudio(recoveredApi as never, recoveredBook!)).resolves.toEqual({
      complete: true,
    });
    expect(recoveredApi.sendAudio).toHaveBeenCalledTimes(1);
  });

  it("aborts every batch when the first pre-send checkpoint fails", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(21);
    book.telegramChapterAudioSentGroups = [2];
    book.telegramChapterAudioAmbiguousGroups = [3];
    saveBook(book);
    flushBookProgressState(true);
    const api = makeApi();
    const originalRename = fsSync.renameSync;
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((...args) => {
      if (args[1] === filePath) throw new Error("disk full");
      return originalRename(...args);
    });

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "failed",
    });
    rename.mockRestore();

    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(book.telegramChapterAudioSentGroups).toEqual([2]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([3]);
    expect(book.telegramChapterAudioInFlightGroup).toBeUndefined();
    const durable = (
      JSON.parse(fsSync.readFileSync(filePath, "utf8")) as {
        books: Record<string, StoredBookState>;
      }
    ).books[book.id];
    expect(durable?.telegramChapterAudioSentGroups).toEqual([2]);
    expect(durable?.telegramChapterAudioAmbiguousGroups).toEqual([3]);
    expect(durable?.telegramChapterAudioInFlightGroup).toBeUndefined();
  });

  it("preserves the ambiguous in-flight group when the post-send checkpoint fails", async () => {
    initBookProgressState(statePath());
    const book = makeBook(1);
    const api = makeApi();
    const filePath = statePath();
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    initBookProgressState(statePath());
    let renames = 0;
    const originalRename = fsSync.renameSync;
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((...args) => {
      renames += 1;
      if (renames === 2) throw new Error("disk full");
      return originalRename(...args);
    });

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });
    rename.mockRestore();
    expect(api.sendAudio).toHaveBeenCalledTimes(1);
    expect(book.telegramChapterAudioInFlightGroup).toBe(0);
    expect(book.telegramChapterAudioSentGroups).toEqual([]);
  });

  it("returns successfully without resending already checkpointed groups", async () => {
    initBookProgressState(statePath());
    const book = makeBook(2);
    book.telegramChapterAudioSentGroups = [0];
    const api = makeApi();

    await mergeDeliveredBookAudio(api as never, book);

    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
  });

  it("uses the Telegram file id when the local OGG for a completed chapter is absent", async () => {
    initBookProgressState(statePath());
    const book = makeBook(2);
    const audioDir = path.join(getBookDataDir(book.id), "audio");
    await fs.mkdir(audioDir, { recursive: true });
    await fs.writeFile(fullChapterOggPath(getBookDataDir(book.id), 1), validOgg);
    const api = makeApi();

    await mergeDeliveredBookAudio(api as never, book);

    expect(api.sendMediaGroup.mock.calls[0]?.[1][0]?.media).toBe("file-1");
    expect(api.sendMediaGroup).toHaveBeenCalledTimes(1);
  });

  it("validates the complete delivery registry before sending any chapter", async () => {
    const book = makeBook(2);
    book.telegramChapterAudio = book.telegramChapterAudio?.slice(0, 1);
    const api = makeApi();

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toBeInstanceOf(
      BookMergeError,
    );
    expect(api.sendMediaGroup).not.toHaveBeenCalled();
  });

  it("uses the Telegram file_id string directly instead of treating it as upload bytes", async () => {
    initBookProgressState(statePath());
    const book = makeBook(2);
    const api = makeApi();

    await mergeDeliveredBookAudio(api as never, book);

    expect(api.sendMediaGroup.mock.calls[0]?.[1].map((item) => item.media)).toEqual([
      "file-1",
      "file-2",
    ]);
  });

  it("sends title, performer, and caption for a single-item group", async () => {
    initBookProgressState(statePath());
    const book = makeBook(1);
    const api = makeApi();

    await mergeDeliveredBookAudio(api as never, book);

    expect(api.sendAudio.mock.calls[0]?.[2]).toMatchObject({
      title: "Chapter 1",
      performer: "Audiobook",
      caption: expect.any(String),
      message_thread_id: book.threadId,
    });
  });

  it("reconstructs missing reusable file ids from the saved chapter OGG", async () => {
    initBookProgressState(statePath());
    const book = makeBook(2);
    book.telegramChapterAudioState = Object.fromEntries(
      book.telegramChapterAudio?.map(({ chapterIndex, messageId }) => [
        chapterIndex,
        { complete: true, messageId },
      ]) ?? [],
    );
    book.telegramChapterAudio = book.telegramChapterAudio?.map(({ chapterIndex, messageId }) => ({
      chapterIndex,
      messageId,
    }));
    const bookDir = getBookDataDir(book.id);
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    for (let index = 0; index < 2; index += 1) {
      await fs.writeFile(fullChapterOggPath(bookDir, index), validOgg);
    }
    const api = makeApi();

    await mergeDeliveredBookAudio(api as never, book);

    expect(api.sendMediaGroup.mock.calls[0]?.[1].map((item) => item.media)).toEqual([
      expect.objectContaining({ filename: expect.stringMatching(/\.m4a$/) }),
      expect.objectContaining({ filename: expect.stringMatching(/\.m4a$/) }),
    ]);
    expect(api.sendAudio).not.toHaveBeenCalled();
  });

  it("falls back to the stored Telegram file id when a completed chapter OGG is missing", async () => {
    initBookProgressState(statePath());
    const book = makeBook(2);
    book.telegramChapterAudioState = Object.fromEntries(book.chapters.map(({ index }) => [index, {
      complete: true,
      messageId: index + 1,
      fileId: `file-${index + 1}`,
    }]));
    book.telegramChapterAudio = book.telegramChapterAudio?.map(({ chapterIndex, messageId }) => ({
      chapterIndex,
      messageId,
      fileId: book.telegramChapterAudioState?.[chapterIndex]?.fileId,
    }));
    const audioDir = path.join(getBookDataDir(book.id), "audio");
    await fs.mkdir(audioDir, { recursive: true });
    await fs.writeFile(fullChapterOggPath(getBookDataDir(book.id), 1), validOgg);
    const api = makeApi();

    await mergeDeliveredBookAudio(api as never, book);

    expect(api.sendMediaGroup.mock.calls[0]?.[1][0]?.media).toBe("file-1");
    expect(api.sendMediaGroup).toHaveBeenCalledTimes(1);
  });

  it("backfills an already completed book in album batches without resending recorded groups", async () => {
    initBookProgressState(statePath());
    const book = makeBook(11);
    book.telegramChapterAudioSentGroups = [0];
    book.telegramChapterAudio = [{ chapterIndex: 9, messageId: 10, fileId: "file-10" }, { chapterIndex: 10, messageId: 11, fileId: "file-11" }];
    book.telegramChapterAudioState = {
      9: { complete: true, messageId: 10, fileId: "file-10" },
      10: { complete: true, messageId: 11, fileId: "file-11" },
    };
    const audioDir = path.join(getBookDataDir(book.id), "audio");
    await fs.mkdir(audioDir, { recursive: true });
    await Promise.all(book.chapters.slice(0, 9).map(({ index }) => fs.writeFile(fullChapterOggPath(getBookDataDir(book.id), index), validOgg)));
    const api = makeApi();

    await backfillCompletedBookAlbums(api as never, book);

    expect(api.sendMediaGroup.mock.calls).toHaveLength(1);
    expect(api.sendMediaGroup.mock.calls[0]?.[1]).toHaveLength(2);
    expect(api.sendMediaGroup.mock.calls[0]?.[1][0]?.media).toBe("file-10");
    expect(book.telegramChapterAudioSentGroups).toEqual([0, 1]);
  });

  it("backfills the last chapter as a two-item album instead of a single message", async () => {
    initBookProgressState(statePath());
    const book = makeBook(11);
    book.telegramChapterAudioSentGroups = [0];
    const api = makeApi();

    await backfillCompletedBookAlbums(api as never, book);

    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(api.sendMediaGroup.mock.calls.map(([, media]) => media.length)).toEqual([2]);
    expect(book.telegramChapterAudioSentGroups).toEqual([0, 1]);
  });

  it("backfills only the requested album group and stops", async () => {
    initBookProgressState(statePath());
    const book = makeBook(11);
    book.telegramChapterAudioSentGroups = [];
    const api = makeApi();

    await backfillCompletedBookAlbums(api as never, book, { group: 0 });

    expect(api.sendMediaGroup.mock.calls).toHaveLength(1);
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
  });

  it("does not leave a backfill group ambiguous after Telegram rejects it with HTTP 413", async () => {
    initBookProgressState(statePath());
    const book = makeBook(11);
    book.telegramChapterAudioSentGroups = [];
    const api = makeApi();
    api.sendMediaGroup.mockRejectedValueOnce(makeGrammyError(413));

    await expect(backfillCompletedBookAlbums(api as never, book, { group: 0 })).rejects.toMatchObject({ kind: "failed" });

    expect(book.telegramChapterAudioAmbiguousGroups ?? []).not.toContain(0);
    expect(book.telegramChapterAudioInFlightGroup).toBeUndefined();
  });

  it("clears a rejected group's markers only when the group has no journal entries", async () => {
    initBookProgressState(statePath());
    const book = makeBook(11);
    book.telegramChapterAudioSentGroups = [];
    book.telegramChapterAudioAmbiguousGroups = [0, 1];
    book.telegramChapterAudioInFlightGroup = 0;

    await clearRejectedBackfillGroup(book, 0);

    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([1]);
    expect(book.telegramChapterAudioInFlightGroup).toBeUndefined();
  });

  it("plans marking verified album groups delivered without writing", async () => {
    initBookProgressState(statePath());
    const book = makeBook(23);
    book.status = "paused";
    book.finalAlbumPhase = "album_needs_operator_check";
    book.finalAlbumUnknownGroup = 0;

    const result = markFinalAlbumGroupsDelivered(book, { groups: [0, 1, 2], confirm: false });

    expect(result).toEqual({ written: false, complete: true, groups: [{ group: 0, chapters: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] }, { group: 1, chapters: [10, 11, 12, 13, 14, 15, 16, 17, 18, 19] }, { group: 2, chapters: [20, 21, 22] }] });
    expect(book.finalAlbumSentGroups).toBeUndefined();
    expect(book.finalAlbumPhase).toBe("album_needs_operator_check");
  });

  it("marks every album group delivered with --confirm and completes the book", async () => {
    initBookProgressState(statePath());
    const book = makeBook(23);
    book.status = "paused";
    book.finalAlbumPhase = "album_needs_operator_check";
    book.finalAlbumUnknownGroup = 0;

    expect(markFinalAlbumGroupsDelivered(book, { groups: [2, 0, 1], confirm: true })).toMatchObject({ written: true, complete: true });

    expect(book.finalAlbumSentGroups).toEqual([0, 1, 2]);
    expect(book.finalAlbumUnknownGroup).toBeUndefined();
    expect(book.finalAlbumPhase).toBe("completed");
    expect(book.finalAlbumComplete).toBe(true);
    expect(book.status).toBe("done");
  });

  it("refuses to mark groups outside operator check, out of range, or without the unknown group", async () => {
    initBookProgressState(statePath());
    const book = makeBook(23);
    book.finalAlbumPhase = "album_needs_operator_check";
    book.finalAlbumUnknownGroup = 1;

    expect(() => markFinalAlbumGroupsDelivered(book, { groups: [0], confirm: true })).toThrow(BookMergeError);
    expect(() => markFinalAlbumGroupsDelivered(book, { groups: [1, 3], confirm: true })).toThrow(BookMergeError);
    book.finalAlbumPhase = "completed";
    expect(() => markFinalAlbumGroupsDelivered(book, { groups: [1], confirm: true })).toThrow(BookMergeError);
    expect(book.finalAlbumSentGroups).toBeUndefined();
  });

  it("resolves an unknown final album group as sent without sending it again", async () => {
    initBookProgressState(statePath());
    const book = makeBook(11);
    book.finalAlbumPhase = "album_needs_operator_check";
    book.finalAlbumSentGroups = [0];
    book.finalAlbumUnknownGroup = 1;

    await expect(resolveFinalAlbumGroup(book, { group: 1, outcome: "sent", confirm: true })).resolves.toMatchObject({ written: true });

    expect(book.finalAlbumSentGroups).toEqual([0, 1]);
    expect(book.finalAlbumUnknownGroup).toBeUndefined();
  });

  it("marks an unknown final album group as rejected when the operator confirms not-sent", async () => {
    initBookProgressState(statePath());
    const book = makeBook(11);
    book.finalAlbumPhase = "album_needs_operator_check";
    book.finalAlbumSentGroups = [0];
    book.finalAlbumUnknownGroup = 1;

    await resolveFinalAlbumGroup(book, { group: 1, outcome: "not-sent", confirm: true });

    expect(book.finalAlbumPhase).toBe("album_group_rejected");
    expect(book.finalAlbumRejectedGroup).toBe(1);
    expect(book.finalAlbumUnknownGroup).toBeUndefined();
    expect(book.finalAlbumSentGroups).toEqual([0]);
  });

  it("writes nothing without --confirm", async () => {
    initBookProgressState(statePath());
    const book = makeBook(11);
    book.finalAlbumPhase = "album_needs_operator_check";
    book.finalAlbumSentGroups = [0];
    book.finalAlbumUnknownGroup = 1;

    await expect(resolveFinalAlbumGroup(book, { group: 1, outcome: "sent", confirm: false })).resolves.toMatchObject({ written: false });

    expect(book.finalAlbumPhase).toBe("album_needs_operator_check");
    expect(book.finalAlbumSentGroups).toEqual([0]);
    expect(book.finalAlbumUnknownGroup).toBe(1);
  });

  it("refuses to resolve a group that is not the unknown group", async () => {
    initBookProgressState(statePath());
    const book = makeBook(11);
    book.finalAlbumPhase = "album_needs_operator_check";
    book.finalAlbumSentGroups = [0];
    book.finalAlbumUnknownGroup = 1;

    await expect(resolveFinalAlbumGroup(book, { group: 0, outcome: "sent", confirm: true })).rejects.toMatchObject({ kind: "invalid" });

    expect(book.finalAlbumUnknownGroup).toBe(1);
    expect(book.finalAlbumSentGroups).toEqual([0]);
  });

  it("refuses to clear a group that already has a journal entry", async () => {
    initBookProgressState(statePath());
    const book = makeBook(11);
    book.telegramChapterAudioAmbiguousGroups = [0];
    book.telegramChapterAudioInFlightGroup = 0;
    await fs.mkdir(getBookDataDir(book.id), { recursive: true });
    await fs.writeFile(path.join(getBookDataDir(book.id), "album-sends.json"), JSON.stringify({ bookId: book.id, sends: [{ group: 0, chapters: [0, 1], messageId: 501 }] }), "utf8");

    await expect(clearRejectedBackfillGroup(book, 0)).rejects.toMatchObject({ kind: "invalid" });

    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    expect(book.telegramChapterAudioInFlightGroup).toBe(0);
  });

  it("journals each successful album send and skips journaled groups on rerun", async () => {
    initBookProgressState(statePath());
    const book = makeBook(11);
    book.telegramChapterAudioSentGroups = [];
    const journalPath = path.join(getBookDataDir(book.id), "album-sends.json");
    const api = makeApi();
    api.sendMediaGroup
      .mockResolvedValueOnce([{ message_id: 501, media_group_id: "mg-1" }, { message_id: 502, media_group_id: "mg-1" }])
      .mockResolvedValueOnce([{ message_id: 601, media_group_id: "mg-2" }]);

    await backfillCompletedBookAlbums(api as never, book, { group: 0 });
    expect(JSON.parse(fsSync.readFileSync(journalPath, "utf8"))).toEqual({
      bookId: book.id,
      sends: [{ group: 0, chapters: expect.any(Array), messageId: 501, messageIds: [501, 502], mediaGroupId: "mg-1" }],
    });

    book.telegramChapterAudioSentGroups = [];
    await backfillCompletedBookAlbums(api as never, book, { group: 0 });
    expect(api.sendMediaGroup).toHaveBeenCalledTimes(1);

    await backfillCompletedBookAlbums(api as never, book);
    expect(api.sendMediaGroup).toHaveBeenCalledTimes(2);
    const sends = (JSON.parse(fsSync.readFileSync(journalPath, "utf8")) as { sends: { group: number }[] }).sends;
    expect(sends.map((send) => send.group)).toEqual([0, 1]);
  });

  it("uploads a saved OGG chapter inside an album as an M4A/AAC file", async () => {
    initBookProgressState(statePath());
    const book = makeBook(11);
    book.telegramChapterAudioSentGroups = [];
    const record = book.telegramChapterAudio?.[0];
    if (!record) throw new Error("Missing chapter audio fixture");
    delete record.fileId;
    const audioDir = path.join(getBookDataDir(book.id), "audio");
    await fs.mkdir(audioDir, { recursive: true });
    await fs.writeFile(fullChapterOggPath(getBookDataDir(book.id), 0), validOgg);
    const api = makeApi();

    await backfillCompletedBookAlbums(api as never, book, { group: 0 });

    const uploaded = api.sendMediaGroup.mock.calls[0]?.[1][0]?.media;
    expect(uploaded).toBeInstanceOf(InputFile);
    expect((uploaded as InputFile).filename).toMatch(/\.m4a$/);
  });

  it("falls back to a stored Telegram file id only when its chapter OGG is missing", async () => {
    initBookProgressState(statePath());
    const book = makeBook(9);
    book.telegramChapterAudioSentGroups = [];
    book.telegramChapterAudio = [];
    book.telegramChapterAudio = [{ chapterIndex: 8, messageId: 9, fileId: "reused-last" }];
    book.telegramChapterAudioState = { 8: { complete: true, messageId: 9, fileId: "reused-last" } };
    const audioDir = path.join(getBookDataDir(book.id), "audio");
    await fs.mkdir(audioDir, { recursive: true });
    await Promise.all(book.chapters.slice(0, 8).map(({ index }) => fs.writeFile(fullChapterOggPath(getBookDataDir(book.id), index), validOgg)));
    const api = makeApi();

    await backfillCompletedBookAlbums(api as never, book);

    expect(api.sendMediaGroup.mock.calls[0]?.[1]).toHaveLength(9);
    expect(api.sendMediaGroup.mock.calls[0]?.[1][8]?.media).toBe("reused-last");
  });

  it("preserves the ten-item album limit and separates adjacent groups", async () => {
    initBookProgressState(statePath());
    const book = makeBook(11);
    const api = makeApi();

    await mergeDeliveredBookAudio(api as never, book);

    expect(api.sendMediaGroup.mock.calls.map(([, media]) => media.length)).toEqual([9, 2]);
    expect(book.telegramChapterAudioSentGroups).toEqual([0, 1]);
  });

  it("blocks recovery when delivered audio lacks file id and saved OGG", async () => {
    initBookProgressState(statePath());
    const book = makeBook(1);
    book.telegramChapterAudioState = { 0: { complete: true, messageId: 991 } };
    book.telegramChapterAudio = [{ chapterIndex: 0, messageId: 991 }];
    const api = makeApi();

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "failed",
      message: expect.stringContaining("message 991"),
    });

    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    expect(book.telegramChapterAudio?.[0]?.messageId).toBe(991);
  });

  it("preserves prior ambiguity without marking a missing source as in-flight", async () => {
    initBookProgressState(statePath());
    const book = makeBook(1);
    book.telegramChapterAudioAmbiguousGroups = [0];
    book.telegramChapterAudioState = { 0: { complete: true, messageId: 991 } };
    book.telegramChapterAudio = [{ chapterIndex: 0, messageId: 991 }];

    await expect(mergeDeliveredBookAudio(makeApi() as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });

    expect(book.telegramChapterAudioInFlightGroup).toBeUndefined();
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    expect(getBook(book.id)?.telegramChapterAudioAmbiguousGroups).toBeUndefined();
  });

  it("keeps source-media failures definite before send unless prior ambiguity exists", async () => {
    initBookProgressState(statePath());
    const book = makeBook(1);
    book.telegramChapterAudio = [{ chapterIndex: 0, messageId: 991 }];
    book.telegramChapterAudioState = { 0: { complete: true, messageId: 991 } };
    const api = makeApi();

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "failed",
    });

    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(book.telegramChapterAudioInFlightGroup).toBeUndefined();
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
  });

  it("requires fresh confirmation after a confirmed retry is definitely rejected", async () => {
    initBookProgressState(statePath());
    const book = makeBook(1);
    book.telegramChapterAudioAmbiguousGroups = [0];
    const firstApi = makeApi();
    firstApi.sendAudio.mockRejectedValueOnce(makeGrammyError(400));

    await expect(
      mergeDeliveredBookAudio(firstApi as never, book, new Set([0])),
    ).rejects.toMatchObject({ kind: "failed" });
    const nextApi = makeApi();
    await expect(mergeDeliveredBookAudio(nextApi as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });

    expect(nextApi.sendAudio).not.toHaveBeenCalled();
  });

  it("does not treat a sent checkpoint as complete while its group remains ambiguous", async () => {
    initBookProgressState(statePath());
    const book = makeBook(1);
    book.telegramChapterAudioSentGroups = [0];
    book.telegramChapterAudioAmbiguousGroups = [0];
    const api = makeApi();

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });

    expect(api.sendAudio).not.toHaveBeenCalled();
  });

  it("checkpoints a successful confirmed retry so later calls complete without resending", async () => {
    const filePath = statePath();
    initBookProgressState(filePath);
    const book = makeBook(1);
    book.telegramChapterAudioAmbiguousGroups = [0];
    const retryApi = makeApi();

    await expect(
      mergeDeliveredBookAudio(retryApi as never, book, new Set([0])),
    ).resolves.toEqual({ complete: true });
    resetBookProgressState();
    initBookProgressState(filePath);
    const recoveredBook = getBook(book.id);
    const nextApi = makeApi();

    await expect(
      mergeDeliveredBookAudio(nextApi as never, recoveredBook!),
    ).resolves.toEqual({ complete: true });

    expect(retryApi.sendAudio).toHaveBeenCalledTimes(1);
    expect(nextApi.sendAudio).not.toHaveBeenCalled();
  });

  it("allows a fresh confirmed retry after a confirmed retry is definitely rejected", async () => {
    initBookProgressState(statePath());
    const book = makeBook(1);
    book.telegramChapterAudioAmbiguousGroups = [0];
    const rejectedApi = makeApi();
    rejectedApi.sendAudio.mockRejectedValueOnce(makeGrammyError(400));

    await expect(
      mergeDeliveredBookAudio(rejectedApi as never, book, new Set([0])),
    ).rejects.toMatchObject({ kind: "failed" });
    const confirmedApi = makeApi();

    await expect(
      mergeDeliveredBookAudio(confirmedApi as never, book, new Set([0])),
    ).resolves.toEqual({ complete: true });

    expect(rejectedApi.sendAudio).toHaveBeenCalledTimes(1);
    expect(confirmedApi.sendAudio).toHaveBeenCalledTimes(1);
    expect(book.telegramChapterAudioSentGroups).toEqual([0]);
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([]);
  });

  it("rejects a previously ambiguous group until explicitly confirmed", async () => {
    initBookProgressState(statePath());
    const book = makeBook(2);
    book.telegramChapterAudioAmbiguousGroups = [0];
    const api = makeApi();

    await expect(mergeDeliveredBookAudio(api as never, book)).rejects.toMatchObject({
      kind: "ambiguous",
    });

    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    expect(book.telegramChapterAudioAmbiguousGroups).toEqual([0]);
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

function makeGrammyError(errorCode: number): GrammyError {
  return new GrammyError(
    "Telegram rejected",
    { ok: false, error_code: errorCode, description: "rejected" },
    "sendAudio",
    {},
  );
}
