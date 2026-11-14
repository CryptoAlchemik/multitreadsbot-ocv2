import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { InputFile } from "grammy";
import { spawn } from "node:child_process";
import { MAX_TELEGRAM_AUDIO_BYTES } from "../../src/book/audio-join.js";
import { config } from "../../src/config.js";
import { en } from "../../src/i18n/en.js";
import { validateOggFile } from "../../src/book/telegram-audio-merge.js";
import { validateTelegramAudioRecords } from "../../src/book/telegram-audio-records.js";
import { releaseBookFlowReservation, reserveBookFlow } from "../../src/book/flow.js";

function configuredFfmpegPath(): string {
  return process.env.FFMPEG_PATH || "ffmpeg";
}

const REAL_OGG_FIXTURE = await fs.readFile(new URL("../fixtures/audiobook-validation.ogg", import.meta.url));
const mocks = vi.hoisted(() => ({ merge: vi.fn(), loggerError: vi.fn(), loggerWarn: vi.fn() }));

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

vi.mock("../../src/utils/logger.js", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: mocks.loggerWarn, error: mocks.loggerError } }));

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
    expect(answerCallbackQuery).toHaveBeenCalledTimes(1);
    expect(answerCallbackQuery).toHaveBeenCalledWith();
  });

  it("acknowledges the merge callback before starting the merge work", async () => {
    saveBook({
      id: "book1", chatId: -1001, threadId: 88, userId: 7, title: "Test", format: "txt", sourcePath: "",
      voice: null, chapters: [{ index: 0, title: "One", charCount: 10, status: "done" }], nextChapterIndex: 1,
      awaitingContinue: false, updatedAt: Date.now(), status: "done", finalAlbumPhase: "completed",
      telegramChapterAudio: [{ chapterIndex: 0, messageId: 22, fileId: "audio-id" }],
    });
    const events: string[] = [];
    let finishMerge: (() => void) | undefined;
    const answerCallbackQuery = vi.fn(async () => { events.push("ack"); });
    mocks.merge.mockImplementationOnce(async () => {
      events.push("merge-start");
      await new Promise<void>((resolve) => { finishMerge = resolve; });
    });
    const ctx = {
      callbackQuery: { data: "book:book1:merge", message: { message_id: 22, chat: { id: -1001 }, message_thread_id: 88 } },
      from: { id: 7 }, api: { answerCallbackQuery }, answerCallbackQuery,
    };

    const callback = handleBookCallback(ctx as never);
    await vi.waitFor(() => expect(events).toContain("merge-start"));
    expect(events).toEqual(["ack", "merge-start"]);
    finishMerge?.();
    await callback;
    expect(answerCallbackQuery).toHaveBeenCalledTimes(1);
  });

  it("continues the merge and reports the outcome if callback acknowledgement fails", async () => {
    saveBook({
      id: "book1", chatId: -1001, threadId: 88, userId: 7, title: "Test", format: "txt", sourcePath: "",
      voice: null, chapters: [{ index: 0, title: "One", charCount: 10, status: "done" }], nextChapterIndex: 1,
      awaitingContinue: false, updatedAt: Date.now(), status: "done", finalAlbumPhase: "completed",
      telegramChapterAudio: [{ chapterIndex: 0, messageId: 22, fileId: "audio-id" }],
    });
    const answerCallbackQuery = vi.fn().mockRejectedValue(new Error("callback expired"));
    const sendMessage = vi.fn().mockResolvedValue(undefined);
    mocks.merge.mockRejectedValueOnce(new Error("download failed"));
    const ctx = {
      callbackQuery: { data: "book:book1:merge", message: { message_id: 22, chat: { id: -1001 }, message_thread_id: 88 } },
      from: { id: 7 }, api: { answerCallbackQuery, sendMessage }, answerCallbackQuery,
    };

    await expect(handleBookCallback(ctx as never)).resolves.toBe(true);

    expect(answerCallbackQuery).toHaveBeenCalledTimes(1);
    expect(answerCallbackQuery).toHaveBeenCalledWith();
    expect(mocks.merge).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledOnce();
    expect(sendMessage).toHaveBeenCalledWith(-1001, en["book.merge.failed"], { message_thread_id: 88 });
  });

  it("answers a failed merge once after its localized topic notification succeeds", async () => {
    saveBook({
      id: "book1", chatId: -1001, threadId: 88, userId: 7, title: "Test", format: "txt", sourcePath: "",
      voice: null, chapters: [{ index: 0, title: "One", charCount: 10, status: "done" }], nextChapterIndex: 1,
      awaitingContinue: false, updatedAt: Date.now(), status: "done", finalAlbumPhase: "completed",
      telegramChapterAudio: [{ chapterIndex: 0, messageId: 22, fileId: "audio-id" }],
    });
    mocks.merge.mockRejectedValueOnce(new Error("download failed"));
    const answerCallbackQuery = vi.fn().mockResolvedValue(undefined);
    const sendMessage = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      callbackQuery: { data: "book:book1:merge", message: { message_id: 22, chat: { id: -1001 }, message_thread_id: 88 } },
      from: { id: 7 }, api: { answerCallbackQuery, sendMessage }, answerCallbackQuery,
    };

    await handleBookCallback(ctx as never);

    expect(answerCallbackQuery).toHaveBeenCalledTimes(1);
    expect(answerCallbackQuery).toHaveBeenCalledWith();
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(-1001, en["book.merge.failed"], { message_thread_id: 88 });
  });

  it("keeps the single callback acknowledgement when merge notification fails", async () => {
    saveBook({
      id: "book1", chatId: -1001, threadId: 88, userId: 7, title: "Test", format: "txt", sourcePath: "",
      voice: null, chapters: [{ index: 0, title: "One", charCount: 10, status: "done" }], nextChapterIndex: 1,
      awaitingContinue: false, updatedAt: Date.now(), status: "done", finalAlbumPhase: "completed",
      telegramChapterAudio: [{ chapterIndex: 0, messageId: 22, fileId: "audio-id" }],
    });
    mocks.merge.mockRejectedValueOnce(new Error("download failed"));
    const answerCallbackQuery = vi.fn().mockResolvedValue(undefined);
    const sendMessage = vi.fn().mockRejectedValue(new Error("notification failed"));
    const ctx = {
      callbackQuery: { data: "book:book1:merge", message: { message_id: 22, chat: { id: -1001 }, message_thread_id: 88 } },
      from: { id: 7 }, api: { answerCallbackQuery, sendMessage }, answerCallbackQuery,
    };

    await handleBookCallback(ctx as never);

    expect(answerCallbackQuery).toHaveBeenCalledTimes(1);
    expect(answerCallbackQuery).toHaveBeenCalledWith();
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(mocks.loggerWarn).toHaveBeenCalledWith("[BookCallback] Could not notify topic about audiobook merge outcome", expect.any(Error));
  });

  it("answers a concurrent merge callback once with the localized busy alert", async () => {
    saveBook({
      id: "book1", chatId: -1001, threadId: 88, userId: 7, title: "Test", format: "txt", sourcePath: "",
      voice: null, chapters: [{ index: 0, title: "One", charCount: 10, status: "done" }], nextChapterIndex: 1,
      awaitingContinue: false, updatedAt: Date.now(), status: "done", finalAlbumPhase: "completed",
      telegramChapterAudio: [{ chapterIndex: 0, messageId: 22, fileId: "audio-id" }],
    });
    let finishFirstMerge: (() => void) | undefined;
    mocks.merge.mockImplementationOnce(() => new Promise<void>((resolve) => { finishFirstMerge = resolve; }));
    const firstAnswer = vi.fn().mockResolvedValue(undefined);
    const secondAnswer = vi.fn().mockResolvedValue(undefined);
    const makeContext = (answerCallbackQuery: typeof firstAnswer) => ({
      callbackQuery: { data: "book:book1:merge", message: { message_id: 22, chat: { id: -1001 }, message_thread_id: 88 } },
      from: { id: 7 }, api: { answerCallbackQuery }, answerCallbackQuery,
    });

    const firstMerge = handleBookCallback(makeContext(firstAnswer) as never);
    await vi.waitFor(() => expect(mocks.merge).toHaveBeenCalledTimes(1));
    await handleBookCallback(makeContext(secondAnswer) as never);
    finishFirstMerge?.();
    await firstMerge;

    expect(firstAnswer).toHaveBeenCalledTimes(1);
    expect(firstAnswer).toHaveBeenCalledWith();
    expect(secondAnswer).toHaveBeenCalledTimes(1);
    expect(secondAnswer).toHaveBeenCalledWith({ text: en["book.merge.busy"], show_alert: true });
  });

  it("answers busy when a regular book flow already owns the reservation", async () => {
    saveBook({
      id: "book1", chatId: -1001, threadId: 88, userId: 7, title: "Test", format: "txt", sourcePath: "",
      voice: null, chapters: [{ index: 0, title: "One", charCount: 10, status: "done" }], nextChapterIndex: 1,
      awaitingContinue: false, updatedAt: Date.now(), status: "done", finalAlbumPhase: "completed",
      telegramChapterAudio: [{ chapterIndex: 0, messageId: 22, fileId: "audio-id" }],
    });
    const reservation = reserveBookFlow("book1");
    const answerCallbackQuery = vi.fn().mockResolvedValue(undefined);
    const sendMessage = vi.fn();
    const ctx = {
      callbackQuery: { data: "book:book1:merge", message: { message_id: 22, chat: { id: -1001 }, message_thread_id: 88 } },
      from: { id: 7 }, api: { answerCallbackQuery, sendMessage }, answerCallbackQuery,
    };

    await handleBookCallback(ctx as never);
    if (reservation) releaseBookFlowReservation("book1", reservation);

    expect(answerCallbackQuery).toHaveBeenCalledTimes(1);
    expect(answerCallbackQuery).toHaveBeenCalledWith({ text: en["book.merge.busy"], show_alert: true });
    expect(mocks.merge).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("answers busy if a book-flow reservation cannot be acquired", async () => {
    saveBook({
      id: "book1", chatId: -1001, threadId: 88, userId: 7, title: "Test", format: "txt", sourcePath: "",
      voice: null, chapters: [{ index: 0, title: "One", charCount: 10, status: "done" }], nextChapterIndex: 1,
      awaitingContinue: false, updatedAt: Date.now(), status: "done", finalAlbumPhase: "completed",
      telegramChapterAudio: [{ chapterIndex: 0, messageId: 22, fileId: "audio-id" }],
    });
    const answerCallbackQuery = vi.fn().mockResolvedValue(undefined);
    const sendMessage = vi.fn();
    const ctx = {
      callbackQuery: { data: "book:book1:merge", message: { message_id: 22, chat: { id: -1001 }, message_thread_id: 88 } },
      from: { id: 7 }, api: { answerCallbackQuery, sendMessage }, answerCallbackQuery,
    };
    const reserveSpy = vi.spyOn(await import("../../src/book/flow.js"), "reserveBookFlow").mockReturnValueOnce(undefined);

    await handleBookCallback(ctx as never);
    reserveSpy.mockRestore();

    expect(answerCallbackQuery).toHaveBeenCalledTimes(1);
    expect(answerCallbackQuery).toHaveBeenCalledWith({ text: en["book.merge.busy"], show_alert: true });
    expect(mocks.merge).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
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

  it("validates the encoded file without reading the complete output into memory", async () => {
    const audio = validTestOgg();
    const api = makeMergeApi();
    const dependencies = mergeDependencies(audio);
    dependencies.encode = async (_inputs, output) => fs.writeFile(output, validTestOgg());
    dependencies.validateAudio = async (buffer) => buffer.length === audio.length;
    const readSpy = vi.spyOn(fs, "readFile");
    try {
      await expect(actualMerge.mergeDeliveredBookAudio(api as never, completeBook() as never, dependencies as never)).resolves.toBeUndefined();
      expect(dependencies.validateAudioFile).toHaveBeenCalledOnce();
      expect(readSpy.mock.calls.some(([filePath]) => filePath === dependencies.validateAudioFile.mock.calls[0]?.[0])).toBe(false);
      expect(api.sendAudio.mock.calls[0]?.[1]).toBeInstanceOf(InputFile);
    } finally {
      readSpy.mockRestore();
    }
  });

  it.each(["payload", "truncation"])("rejects OGG %s damage despite valid-looking page headers", async (damage) => {
    const audio = REAL_OGG_FIXTURE;
    const corrupted = damage === "payload" ? Buffer.from(audio) : audio.subarray(0, Math.floor(audio.length / 2));
    if (damage === "payload") corrupted[Math.floor(corrupted.length / 2)] ^= 0xff;
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ogg-corruption-test-"));
    const filePath = path.join(directory, "corrupt.ogg");
    const dependencies = mergeDependencies(validTestOgg());
    dependencies.spawnProcess = (args) => spawn(configuredFfmpegPath(), [...args], { stdio: ["pipe", "ignore", "pipe"] }) as never;
    await fs.writeFile(filePath, corrupted);
    try {
      await expect(validateOggFile(filePath, dependencies as never)).resolves.toBe(false);
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  });

  it("uses FFMPEG_PATH for decoding the validation fixture", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ffmpeg-decoder-config-test-"));
    const realFfmpeg = configuredFfmpegPath();
    const wrapper = path.join(directory, "configured-ffmpeg");
    const marker = path.join(directory, "called");
    await fs.writeFile(wrapper, `#!/usr/bin/env node\nconst { spawnSync } = require("node:child_process");\nrequire("node:fs").appendFileSync(${JSON.stringify(marker)}, "called\\n");\nconst result = spawnSync(${JSON.stringify(realFfmpeg)}, process.argv.slice(2), { stdio: "inherit" });\nprocess.exit(result.status ?? 1);\n`);
    await fs.chmod(wrapper, 0o755);
    const filePath = path.join(directory, "valid.ogg");
    const dependencies = mergeDependencies(validTestOgg());
    dependencies.spawnProcess = (args) => spawn(configuredFfmpegPath(), [...args], { stdio: ["pipe", "ignore", "pipe"] }) as never;
    await fs.writeFile(filePath, REAL_OGG_FIXTURE);
    vi.stubEnv("FFMPEG_PATH", wrapper);
    try {
      await expect(validateOggFile(filePath, dependencies as never)).resolves.toBe(true);
      expect(await fs.readFile(marker, "utf8")).toContain("called");
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  });

  it("uses configured ffmpeg for production merge encoding and validation", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ffmpeg-production-config-test-"));
    const realFfmpeg = config.tts.ffmpegPath;
    const wrapper = path.join(directory, "configured-ffmpeg");
    const marker = path.join(directory, "calls");
    await fs.writeFile(wrapper, `#!/usr/bin/env node\nconst { spawnSync } = require("node:child_process");\nconst fs = require("node:fs");\nfs.appendFileSync(${JSON.stringify(marker)}, process.argv.includes("-filter_complex") ? "encode\\n" : "validate\\n");\nconst args = process.argv.slice(2);\nif (args.includes("-filter_complex")) { fs.copyFileSync(${JSON.stringify(new URL("../fixtures/audiobook-validation.ogg", import.meta.url).pathname)}, args[args.length - 1]); process.exit(0); }\nconst result = spawnSync(${JSON.stringify(realFfmpeg)}, args, { stdio: "inherit" });\nprocess.exit(result.status ?? 1);\n`);
    await fs.chmod(wrapper, 0o755);
    vi.stubEnv("FFMPEG_PATH", wrapper);
    config.tts.ffmpegPath = wrapper;
    const api = makeMergeApi();
    const dependencies = actualMerge.defaultMergeDependencies();
    dependencies.requestFile = async () => ({
      statusCode: 200,
      headers: { "content-length": String(REAL_OGG_FIXTURE.length) },
      body: Object.assign({ async *[Symbol.asyncIterator]() { yield REAL_OGG_FIXTURE; } }, { destroy: vi.fn() }),
    }) as never;
    dependencies.maxChapters = 1;
    dependencies.probeDuration = async () => 30;
    try {
      await actualMerge.mergeDeliveredBookAudio(api as never, completeBook() as never, dependencies as never);
      expect((await fs.readFile(marker, "utf8")).trim().split("\n")).toEqual(["encode", "validate"]);
      expect(api.sendAudio).toHaveBeenCalledOnce();
    } finally {
      config.tts.ffmpegPath = realFfmpeg;
      await fs.rm(directory, { recursive: true, force: true });
    }
  });

  it("applies a configured ffmpeg timeout to production probe before Telegram upload", async () => {
    const api = makeMergeApi();
    const dependencies = actualMerge.defaultMergeDependencies();
    const child = fakeChildProcess();
    dependencies.requestFile = async () => ({
      statusCode: 200,
      headers: { "content-length": String(REAL_OGG_FIXTURE.length) },
      body: Object.assign({ async *[Symbol.asyncIterator]() { yield REAL_OGG_FIXTURE; } }, { destroy: vi.fn() }),
    }) as never;
    dependencies.maxChapters = 1;
    dependencies.ffmpegTimeoutMs = 5;
    dependencies.validateAudio = async () => true;
    dependencies.spawnProcess = () => child as never;

    await expect(actualMerge.mergeDeliveredBookAudio(api as never, completeBook() as never, dependencies as never))
      .rejects.toMatchObject({ kind: "invalid" });

    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    expect(api.sendAudio).not.toHaveBeenCalled();
  });

  it("rejects output larger than the Telegram limit before file validation or upload", async () => {
    const audio = validTestOgg();
    const api = makeMergeApi();
    const dependencies = mergeDependencies(audio);
    dependencies.encode = async (_inputs, output) => fs.writeFile(output, Buffer.alloc(MAX_TELEGRAM_AUDIO_BYTES + 1));

    await expect(actualMerge.mergeDeliveredBookAudio(api as never, completeBook() as never, dependencies as never))
      .rejects.toMatchObject({ kind: "too_large" });
    expect(dependencies.validateAudioFile).not.toHaveBeenCalled();
    expect(api.sendAudio).not.toHaveBeenCalled();
    expect((await fs.readdir(os.tmpdir())).filter((name) => name.startsWith("book-merge-"))).toEqual([]);
  });

  it("refuses a second book merge while one merge is holding the process-wide slot", async () => {
    const firstBook = completeBook();
    const secondBook = { ...completeBook(), id: "merge-test-two", threadId: 24 };
    saveBook({ ...storedBook(firstBook), status: "done", finalAlbumPhase: "completed" });
    saveBook({ ...storedBook(secondBook), status: "done", finalAlbumPhase: "completed" });
    const releaseFirst = deferred<void>();
    mocks.merge.mockImplementationOnce(async () => releaseFirst.promise);
    const firstApi = makeCallbackApi(-1001, 23, 5);
    const secondApi = makeCallbackApi(-1001, 24, 6);

    const firstCallback = handleBookCallback(mergeCallbackContext(firstBook.id, 7, firstApi) as never);
    await vi.waitFor(() => expect(mocks.merge).toHaveBeenCalledTimes(1));
    const secondCallback = handleBookCallback(mergeCallbackContext(secondBook.id, 7, secondApi) as never);
    await vi.waitFor(() => expect(secondApi.answerCallbackQuery).toHaveBeenCalledWith({ text: expect.any(String), show_alert: true }));
    await secondCallback;

    expect(mocks.merge).toHaveBeenCalledTimes(1);
    expect(secondApi.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    releaseFirst.resolve();
    await firstCallback;
  });

  it("releases the process-wide merge slot after a failed merge", async () => {
    const firstBook = completeBook();
    const secondBook = { ...completeBook(), id: "merge-test-two", threadId: 24 };
    saveBook({ ...storedBook(firstBook), status: "done", finalAlbumPhase: "completed" });
    saveBook({ ...storedBook(secondBook), status: "done", finalAlbumPhase: "completed" });
    mocks.merge.mockRejectedValueOnce(new Error("encoder failed"));
    const firstApi = makeCallbackApi(-1001, 23, 5);
    const secondApi = makeCallbackApi(-1001, 24, 6);

    const firstCallback = handleBookCallback(mergeCallbackContext(firstBook.id, 7, firstApi) as never);
    await vi.waitFor(() => expect(mocks.merge).toHaveBeenCalledTimes(1));
    await firstCallback;
    await handleBookCallback(mergeCallbackContext(secondBook.id, 7, secondApi) as never);

    expect(mocks.merge).toHaveBeenCalledTimes(2);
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
  const validateAudioFile = vi.fn(async () => true);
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
    validateAudioFile,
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

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((accept) => { resolve = accept; });
  return { promise, resolve };
}

function storedBook(book: ReturnType<typeof completeBook>) {
  return {
    id: book.id,
    chatId: book.chatId,
    threadId: book.threadId,
    userId: 7,
    title: book.title,
    format: "txt" as const,
    sourcePath: "",
    voice: null,
    chapters: book.chapters.map((chapter) => ({ ...chapter, charCount: 10, status: "done" as const })),
    nextChapterIndex: book.chapters.length,
    awaitingContinue: false,
    updatedAt: Date.now(),
    status: "done" as const,
    finalAlbumPhase: "completed" as const,
    telegramChapterAudio: book.telegramChapterAudio,
  };
}

function makeCallbackApi(chatId: number, threadId: number, messageId: number) {
  const answerCallbackQuery = vi.fn().mockResolvedValue(undefined);
  return {
    api: {
      answerCallbackQuery,
      sendMessage: vi.fn().mockResolvedValue(undefined),
    },
    answerCallbackQuery,
    callbackQuery: {
      data: `book:merge-test:merge`,
      message: { message_id: messageId, chat: { id: chatId }, message_thread_id: threadId },
    },
    from: { id: 7 },
  };
}

function mergeCallbackContext(bookId: string, userId: number, apiParts: ReturnType<typeof makeCallbackApi>) {
  return {
    ...apiParts,
    callbackQuery: {
      ...apiParts.callbackQuery,
      data: `book:${bookId}:merge`,
    },
    from: { id: userId },
  };
}
