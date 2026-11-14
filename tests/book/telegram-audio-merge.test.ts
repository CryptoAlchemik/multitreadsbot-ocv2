import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import { validateTelegramAudioRecords } from "../../src/book/telegram-audio-records.js";

const mocks = vi.hoisted(() => ({ merge: vi.fn(), loggerError: vi.fn() }));

vi.mock("../../src/book/telegram-audio-merge.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../src/book/telegram-audio-merge.js")>(),
  mergeDeliveredBookAudio: mocks.merge,
}));

const actualMerge = await vi.importActual<typeof import("../../src/book/telegram-audio-merge.js")>("../../src/book/telegram-audio-merge.js");

import { handleBookCallback } from "../../src/book/callbacks.js";
import { resetBookProgressState, saveBook } from "../../src/book/progress.js";
import {
  BOOK_MERGE_LIMITS,
  type BookMergeDependencies,
  BookMergeError,
  downloadTelegramAudio,
  runFfmpegProcess,
} from "../../src/book/telegram-audio-merge.js";

vi.mock("../../src/utils/logger.js", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: mocks.loggerError } }));

describe("one-file audiobook callback", () => {
  afterEach(() => {
    resetBookProgressState();
    vi.clearAllMocks();
  });

  it("does not merge records missing any chapter", () => {
    expect(validateTelegramAudioRecords([{ chapterIndex: 0, messageId: 11, fileId: "file" }], undefined, 2)).toBeNull();
  });

  it("requires the owner and the exact book topic before merging", async () => {
    saveBook({
      id: "book1", chatId: -1001, threadId: 88, userId: 7, title: "Test", format: "txt", sourcePath: "",
      voice: null, chapters: [{ index: 0, title: "One", charCount: 10, status: "done" }], nextChapterIndex: 1,
      awaitingContinue: false, updatedAt: Date.now(), status: "done", finalAlbumPhase: "completed",
      telegramChapterAudio: [{ chapterIndex: 0, messageId: 22, fileId: "audio-id" }],
    });
    const answerCallbackQuery = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      callbackQuery: { data: "book:book1:merge", message: { message_id: 22, chat: { id: -1001 }, message_thread_id: 88 } },
      from: { id: 9 }, api: { answerCallbackQuery }, answerCallbackQuery,
    };

    await handleBookCallback(ctx as never);

    expect(mocks.merge).not.toHaveBeenCalled();
    expect(answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
  });

  it("merges once in the book thread for the owner", async () => {
    saveBook({
      id: "book1", chatId: -1001, threadId: 88, userId: 7, title: "Test", format: "txt", sourcePath: "",
      voice: null, chapters: [{ index: 0, title: "One", charCount: 10, status: "done" }], nextChapterIndex: 1,
      awaitingContinue: false, updatedAt: Date.now(), status: "done", finalAlbumPhase: "completed",
      telegramChapterAudio: [{ chapterIndex: 0, messageId: 22, fileId: "audio-id" }],
    });
    mocks.merge.mockResolvedValueOnce(undefined);
    const answerCallbackQuery = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      callbackQuery: { data: "book:book1:merge", message: { message_id: 22, chat: { id: -1001 }, message_thread_id: 88 } },
      from: { id: 7 }, api: { answerCallbackQuery }, answerCallbackQuery,
    };

    await handleBookCallback(ctx as never);

    expect(mocks.merge).toHaveBeenCalledTimes(1);
    expect(mocks.merge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: "book1" }));
  });

  it("does not reject when both merge and localized error notification fail", async () => {
    saveBook({
      id: "book1", chatId: -1001, threadId: 88, userId: 7, title: "Test", format: "txt", sourcePath: "",
      voice: null, chapters: [{ index: 0, title: "One", charCount: 10, status: "done" }], nextChapterIndex: 1,
      awaitingContinue: false, updatedAt: Date.now(), status: "done", finalAlbumPhase: "completed",
      telegramChapterAudio: [{ chapterIndex: 0, messageId: 22, fileId: "audio-id" }],
    });
    mocks.merge.mockRejectedValueOnce(new Error("download failed"));
    const answerCallbackQuery = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      callbackQuery: { data: "book:book1:merge", message: { message_id: 22, chat: { id: -1001 }, message_thread_id: 88 } },
      from: { id: 7 }, api: { answerCallbackQuery, sendMessage: vi.fn().mockRejectedValue(new Error("notification failed")) }, answerCallbackQuery,
    };

    await expect(handleBookCallback(ctx as never)).resolves.toBe(true);
    expect(mocks.loggerError).toHaveBeenCalledWith("[BookCallback] One-file audiobook merge failed", expect.any(Error));
  });

  it("rejects a declared oversized file before reading its body", async () => {
    const body = { destroy: vi.fn(), async *[Symbol.asyncIterator]() {} };
    const api = { getFile: vi.fn().mockResolvedValue({ file_path: "audio/file.ogg" }) };
    const response = {
      statusCode: 200,
      headers: { "content-length": "52428801" },
      body,
    };

    await expect(downloadTelegramAudio(api as never, "file", async () => response as never)).rejects.toBeInstanceOf(BookMergeError);
    expect(body.destroy).toHaveBeenCalledOnce();
  });

  it("enforces a streaming byte limit when the response has no content length", async () => {
    const response = {
      statusCode: 200,
      headers: {},
      body: Object.assign({
        async *[Symbol.asyncIterator]() {
          yield Buffer.alloc(16);
          yield Buffer.alloc(16);
        },
      }, { destroy: vi.fn() }),
    };

    await expect(downloadTelegramAudio(
      { getFile: vi.fn().mockResolvedValue({ file_path: "audio/file.ogg" }) } as never,
      "file",
      async () => response as never,
      20,
    )).rejects.toBeInstanceOf(BookMergeError);
    expect(response.body.destroy).toHaveBeenCalledOnce();
  });

  it("destroys a response body when its stream fails", async () => {
    const body = Object.assign({
      async *[Symbol.asyncIterator]() {
        yield Buffer.alloc(4);
        throw new Error("socket failed");
      },
    }, { destroy: vi.fn() });
    const response = { statusCode: 200, headers: {}, body };

    await expect(downloadTelegramAudio(
      { getFile: vi.fn().mockResolvedValue({ file_path: "audio/file.ogg" }) } as never,
      "file",
      async () => response as never,
      20,
    )).rejects.toThrow("socket failed");
    expect(body.destroy).toHaveBeenCalledOnce();
  });

  it("preserves the download error when destroying the response body throws", async () => {
    const body = Object.assign({
      async *[Symbol.asyncIterator]() {
        throw new Error("original stream failure");
      },
    }, { destroy: vi.fn(() => { throw new Error("destroy failed"); }) });
    const response = { statusCode: 200, headers: {}, body };

    await expect(downloadTelegramAudio(
      { getFile: vi.fn().mockResolvedValue({ file_path: "audio/file.ogg" }) } as never,
      "file",
      async () => response as never,
      20,
    )).rejects.toThrow("original stream failure");
  });

  it("refuses incomplete durable delivery state even if a stale file ID exists", () => {
    expect(validateTelegramAudioRecords(
      [{ chapterIndex: 0, messageId: 1, fileId: "stale" }],
      { 0: { complete: false } },
      1,
    )).toBeNull();
  });

  it("settles ffmpeg timeout even when kill never produces a close event", async () => {
    const child = fakeChildProcess();
    const pending = runFfmpegProcess([], { spawnProcess: () => child, timeoutMs: 1 });

    await expect(pending).rejects.toMatchObject({ kind: "invalid" });
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  });

  it("settles once on spawn error and ignores a later close", async () => {
    const child = fakeChildProcess();
    const pending = runFfmpegProcess([], { spawnProcess: () => child, timeoutMs: 1000 });
    child.emit("error", new Error("spawn failed"));
    child.emit("close", 0);

    await expect(pending).rejects.toThrow("spawn failed");
  });

  it("settles on timeout even when killing the child throws", async () => {
    const child = fakeChildProcess();
    child.kill.mockImplementation(() => { throw new Error("already exited"); });
    const pending = runFfmpegProcess([], { spawnProcess: () => child, timeoutMs: 1 });

    await expect(pending).rejects.toMatchObject({ kind: "invalid" });
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  });

  it("settles on close and does not kill a completed ffmpeg process", async () => {
    const child = fakeChildProcess();
    const pending = runFfmpegProcess([], { spawnProcess: () => child, timeoutMs: 1000 });
    child.emit("close", 0);

    await expect(pending).resolves.toBe("");
    expect(child.kill).not.toHaveBeenCalled();
  });

  it("cleans the real merge directory and does not retry an ambiguous upload", async () => {
    const audio = validTestOgg();
    const api = makeMergeApi();
    const dependencies = mergeDependencies(audio);
    dependencies.encode = async (_inputs, output) => fs.writeFile(output, validTestOgg());
    api.sendAudio.mockRejectedValue(new Error("network response lost"));

    await expect(actualMerge.mergeDeliveredBookAudio(api as never, completeBook() as never, dependencies as never))
      .rejects.toMatchObject({ kind: "ambiguous" });

    expect(api.sendAudio).toHaveBeenCalledOnce();
    expect((await fs.readdir(os.tmpdir())).filter((name) => name.startsWith("book-merge-"))).toEqual([]);
  });

  it("cleans temporary files after a real orchestration ffmpeg failure", async () => {
    const audio = validTestOgg();
    const dependencies = mergeDependencies(audio);
    dependencies.encode = async () => { throw new BookMergeError("invalid", "ffmpeg failed"); };
    const api = makeMergeApi();

    await expect(actualMerge.mergeDeliveredBookAudio(api as never, completeBook() as never, dependencies as never))
      .rejects.toMatchObject({ kind: "invalid" });

    expect((await fs.readdir(os.tmpdir())).filter((name) => name.startsWith("book-merge-")).sort()).toEqual([]);
    expect(api.sendAudio).not.toHaveBeenCalled();
  });

  it("cleans temporary files when real orchestration times out without a close event", async () => {
    const audio = validTestOgg();
    const api = makeMergeApi();
    const dependencies = mergeDependencies(audio);
    dependencies.ffmpegTimeoutMs = 1;
    dependencies.encode = async () => {
      await runFfmpegProcess([], { spawnProcess: () => fakeChildProcess(), timeoutMs: 1 });
    };

    await expect(actualMerge.mergeDeliveredBookAudio(api as never, completeBook() as never, dependencies as never))
      .rejects.toMatchObject({ kind: "invalid" });
    expect((await fs.readdir(os.tmpdir())).filter((name) => name.startsWith("book-merge-")).sort()).toEqual([]);
    expect(api.sendAudio).not.toHaveBeenCalled();
  });

  it("enforces aggregate input and duration limits before encoding", async () => {
    const audio = validTestOgg();
    const api = makeMergeApi();
    const book = completeBook();
    book.chapters.push({ index: 1, title: "Second" });
    book.telegramChapterAudio.push({ chapterIndex: 1, messageId: 6, fileId: "audio-id-2" });
    const dependencies = mergeDependencies(audio);
    dependencies.maxInputBytes = audio.length + audio.length - 1;
    dependencies.probeDuration = async () => 30;

    await expect(actualMerge.mergeDeliveredBookAudio(api as never, book as never, dependencies as never))
      .rejects.toMatchObject({ kind: "too_large" });
    expect(dependencies.requestFile).toHaveBeenCalledTimes(2);
    expect(dependencies.spawnProcess).not.toHaveBeenCalled();
    expect((await fs.readdir(os.tmpdir())).filter((name) => name.startsWith("book-merge-"))).toEqual([]);
  });

  it("enforces decoded duration and output limits and cleans up", async () => {
    const audio = validTestOgg();
    const api = makeMergeApi();
    const durationDependencies = mergeDependencies(audio);
    durationDependencies.probeDuration = async () => 601;
    await expect(actualMerge.mergeDeliveredBookAudio(api as never, completeBook() as never, durationDependencies as never))
      .rejects.toMatchObject({ kind: "too_large" });

    const outputDependencies = mergeDependencies(audio);
    outputDependencies.maxOutputBytes = 20;
    outputDependencies.encode = async (_inputs, output) => fs.writeFile(output, Buffer.alloc(21));
    await expect(actualMerge.mergeDeliveredBookAudio(api as never, completeBook() as never, outputDependencies as never))
      .rejects.toMatchObject({ kind: "too_large" });
    expect(api.sendAudio).not.toHaveBeenCalled();
    expect((await fs.readdir(os.tmpdir())).filter((name) => name.startsWith("book-merge-"))).toEqual([]);
  });

  it("sends successful merge output only to the same chat and topic", async () => {
    const audio = validTestOgg();
    const api = makeMergeApi();
    const dependencies = mergeDependencies(audio);
    dependencies.encode = async (_inputs, output) => fs.writeFile(output, validTestOgg());

    await expect(actualMerge.mergeDeliveredBookAudio(api as never, completeBook() as never, dependencies as never)).resolves.toBeUndefined();
    expect(api.sendAudio).toHaveBeenCalledOnce();
    expect(api.sendAudio.mock.calls[0]?.[0]).toBe(-1001);
    expect(api.sendAudio.mock.calls[0]?.[2]).toMatchObject({ message_thread_id: 23 });
    expect((await fs.readdir(os.tmpdir())).filter((name) => name.startsWith("book-merge-"))).toEqual([]);
  });
});

function fakeChildProcess(): EventEmitter & {
  readonly stdin: EventEmitter & { end: (data?: Buffer) => void };
  readonly stderr: EventEmitter;
  readonly kill: ReturnType<typeof vi.fn>;
} {
  const child = new EventEmitter() as EventEmitter & {
    stdin: EventEmitter & { end: (data?: Buffer) => void };
    stderr: EventEmitter;
    kill: ReturnType<typeof vi.fn>;
  };
  child.stdin = Object.assign(new EventEmitter(), { end: vi.fn() });
  child.stderr = new EventEmitter();
  child.kill = vi.fn().mockReturnValue(true);
  return child;
}

function validTestOgg(): Buffer {
  const ogg = Buffer.alloc(28);
  ogg.write("OggS", 0, "ascii");
  ogg[4] = 0;
  return ogg;
}

function completeBook(): {
  id: string;
  chatId: number;
  threadId: number;
  title: string;
  chapters: { index: number; title: string }[];
  telegramChapterAudio: { chapterIndex: number; messageId: number; fileId: string }[];
} {
  return {
    id: "merge-test",
    chatId: -1001,
    threadId: 23,
    title: "Book",
    chapters: [{ index: 0, title: "Chapter" }],
    telegramChapterAudio: [{ chapterIndex: 0, messageId: 5, fileId: "audio-id" }],
  };
}

function mergeDependencies(audio: Buffer): BookMergeDependencies {
  return {
    ...BOOK_MERGE_LIMITS,
    requestFile: vi.fn(async () => ({
      statusCode: 200,
      headers: { "content-length": String(audio.length) },
      body: Object.assign({ async *[Symbol.asyncIterator]() { yield audio; } }, { destroy: vi.fn() }),
    })),
    spawnProcess: vi.fn(() => fakeChildProcess()),
    maxDurationSec: 600,
    validateAudio: async () => true,
    ffmpegTimeoutMs: 120_000,
    probeDuration: async () => 60,
    encode: async (_inputs, output) => fs.writeFile(output, validTestOgg()),
  };
}

function makeMergeApi() {
  return {
    getFile: vi.fn().mockResolvedValue({ file_path: "audio/test.ogg" }),
    sendAudio: vi.fn().mockResolvedValue({ message_id: 99 }),
  };
}
