import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  initBookProgressState,
  flushBookProgressState,
  resetBookProgressState,
  saveBook,
  getBook,
  type StoredBookState,
} from "../../src/book/progress.js";

function readDurableBook(file: string, bookId: string): Record<string, unknown> {
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { books: Record<string, Record<string, unknown>> };
  const book = parsed.books[bookId];
  if (!book) throw new Error(`book ${bookId} missing on disk`);
  return book;
}

function writeCliAlbumDecision(file: string, bookId: string, patch: Record<string, unknown>, removed: string[]): void {
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { books: Record<string, Record<string, unknown>> };
  const book = parsed.books[bookId];
  if (!book) throw new Error(`book ${bookId} missing on disk`);
  Object.assign(book, patch);
  for (const key of removed) delete book[key];
  fs.writeFileSync(file, JSON.stringify(parsed, null, 2), "utf8");
}

describe("book progress keeps album resolution written by another process", () => {
  let tmpFile: string;

  const makeBook = (): StoredBookState => ({
    id: "album-book",
    chatId: 100,
    threadId: 18049,
    userId: 42,
    title: "Album Book",
    format: "txt",
    sourcePath: "",
    voice: null,
    chapters: [],
    nextChapterIndex: 0,
    awaitingContinue: true,
    status: "paused",
    autoContinue: false,
    finalAlbumPhase: "album_needs_operator_check",
    finalAlbumUnknownGroup: 0,
    updatedAt: Date.now(),
  });

  beforeEach(() => {
    resetBookProgressState();
    tmpFile = path.join(
      os.tmpdir(),
      `book-album-resolution-${Date.now()}-${Math.random().toString(36).slice(2)}.json`,
    );
  });

  afterEach(() => {
    resetBookProgressState();
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {}
  });

  it("does not revert a CLI album rejection when the running bot persists stale memory", () => {
    initBookProgressState(tmpFile);
    saveBook(makeBook());
    flushBookProgressState(true);

    resetBookProgressState();
    initBookProgressState(tmpFile);
    writeCliAlbumDecision(
      tmpFile,
      "album-book",
      { finalAlbumPhase: "album_group_rejected", finalAlbumRejectedGroup: 0 },
      ["finalAlbumUnknownGroup"],
    );

    saveBook(getBook("album-book") as StoredBookState);
    flushBookProgressState(true);

    const durable = readDurableBook(tmpFile, "album-book");
    expect(durable.finalAlbumPhase).toBe("album_group_rejected");
    expect(durable.finalAlbumRejectedGroup).toBe(0);
    expect(durable.finalAlbumUnknownGroup).toBeUndefined();
    expect(getBook("album-book")?.finalAlbumPhase).toBe("album_group_rejected");
  });

  it("does not revert a CLI book-mark-delivered completion when the running bot persists stale memory", () => {
    initBookProgressState(tmpFile);
    saveBook(makeBook());
    flushBookProgressState(true);

    resetBookProgressState();
    initBookProgressState(tmpFile);
    writeCliAlbumDecision(
      tmpFile,
      "album-book",
      { finalAlbumPhase: "completed", finalAlbumSentGroups: [0], finalAlbumComplete: true, status: "done" },
      ["finalAlbumUnknownGroup"],
    );

    saveBook(getBook("album-book") as StoredBookState);
    flushBookProgressState(true);

    const durable = readDurableBook(tmpFile, "album-book");
    expect(durable).toMatchObject({ finalAlbumPhase: "completed", finalAlbumSentGroups: [0], finalAlbumComplete: true, status: "done" });
    expect(durable.finalAlbumUnknownGroup).toBeUndefined();
  });

  it("still persists an album change made by the bot itself", () => {
    initBookProgressState(tmpFile);
    saveBook(makeBook());
    flushBookProgressState(true);

    resetBookProgressState();
    initBookProgressState(tmpFile);
    const book = getBook("album-book") as StoredBookState;
    book.finalAlbumPhase = "album_group_rejected";
    book.finalAlbumRejectedGroup = 1;
    delete book.finalAlbumUnknownGroup;
    saveBook(book);
    flushBookProgressState(true);

    const durable = readDurableBook(tmpFile, "album-book");
    expect(durable.finalAlbumPhase).toBe("album_group_rejected");
    expect(durable.finalAlbumRejectedGroup).toBe(1);
    expect(durable.finalAlbumUnknownGroup).toBeUndefined();
  });
});
