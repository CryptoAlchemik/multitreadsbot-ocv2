import type { Context } from "grammy";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { handleBookCallback } from "../../src/book/callbacks.js";
import { saveBook, resetBookProgressState, getBook, initBookProgressState, flushBookProgressState } from "../../src/book/progress.js";
import fsSync from "node:fs";
import { GEMINI_TTS_MODELS, GEMINI_TTS_VOICES } from "../../src/tts/selection.js";

vi.mock("../../src/book/samples.js", () => ({
  getSamplesStatus: vi.fn(),
  ensureVoiceSamplesSent: vi.fn(),
}));

import { ensureVoiceSamplesSent, getSamplesStatus } from "../../src/book/samples.js";

vi.mock("../../src/book/flow.js", () => ({
  runBookFlow: vi.fn(),
  abortBookFlow: vi.fn(),
  isBookFlowRunning: vi.fn().mockReturnValue(false),
  reserveBookFlow: vi.fn().mockReturnValue(new AbortController()),
  releaseBookFlowReservation: vi.fn(),
  runReservedBookFlow: vi.fn().mockResolvedValue(undefined),
}));

import { runBookFlow, abortBookFlow, reserveBookFlow, runReservedBookFlow } from "../../src/book/flow.js";

describe("book callbacks", () => {
  beforeEach(() => {
    resetBookProgressState();
    vi.mocked(reserveBookFlow).mockReturnValue(new AbortController());
    vi.mocked(runReservedBookFlow).mockResolvedValue(undefined);
    vi.mocked(getSamplesStatus).mockResolvedValue({ userId: 42, sentVoices: [], missingVoices: [] });
    vi.mocked(ensureVoiceSamplesSent).mockResolvedValue({
      sent: ["Kore"],
      skipped: [],
      failed: [],
      dmBlocked: false,
    });
  });

  function makeContext(data?: string, fromId = 42) {
    return {
      callbackQuery: data ? { data, message: { message_id: 10 } } : undefined,
      from: { id: fromId },
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
      api: {
        editMessageText: vi.fn().mockResolvedValue(true),
        editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
      },
    } as unknown as Context;
  }

  it("ignores non-book callbacks", async () => {
    const ctx = makeContext("tr:fix:abc");
    const handled = await handleBookCallback(ctx);
    expect(handled).toBe(false);
  });

  it("rejects foreign users with alert", async () => {
    saveBook({
      id: "b1",
      chatId: 100,
      threadId: 200,
      userId: 42,
      title: "My Book",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    const ctx = makeContext("book:b1:start", 999); // foreign user 999 != 42
    const handled = await handleBookCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledTimes(1);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true }),
    );
    expect(runBookFlow).not.toHaveBeenCalled();
  });

  it("rejects stale / non-existent books with alert exactly once", async () => {
    const ctx = makeContext("book:non_existent:start", 42);
    const handled = await handleBookCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledTimes(1);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true }),
    );
    expect(runBookFlow).not.toHaveBeenCalled();
  });

  it("answers plain callback exactly once for valid user", async () => {
    saveBook({
      id: "b1",
      chatId: 100,
      threadId: 200,
      userId: 42,
      title: "My Book",
      format: "txt",
      sourcePath: "",
      voice: null,
      menuMessageId: 10,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    const ctx = makeContext("book:b1:start", 42);
    const handled = await handleBookCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledTimes(1);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith();
    expect(runBookFlow).toHaveBeenCalled();
  });

  it("rejects skip while final album groups are being published", async () => {
    saveBook({
      id: "b-album",
      chatId: 100,
      threadId: 200,
      userId: 42,
      title: "My Book",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: Array.from({ length: 11 }, (_, index) => ({
        index,
        title: `Chapter ${index + 1}`,
        charCount: 30,
        status: index < 9 ? "done" as const : "pending" as const,
      })),
      nextChapterIndex: 9,
      awaitingContinue: true,
      finalAlbumPhase: "publishing_final_album",
      finalAlbumSentGroups: [0],
      updatedAt: Date.now(),
    });

    await handleBookCallback(makeContext("book:b-album:skip", 42));

    expect(getBook("b-album")?.nextChapterIndex).toBe(9);
    expect(getBook("b-album")?.finalAlbumSentGroups).toEqual([0]);
    expect(runBookFlow).not.toHaveBeenCalled();
  });

  it("does not run a manual album retry unless its explicit request is durably recorded", async () => {
    const statePath = `${process.env.OPENCODE_SCRATCH_DIR ?? "/var/opt/opencode-scratch"}/book-retry-callback-state-${process.pid}.json`;
    initBookProgressState(statePath);
    saveBook({
      id: "b-retry-ambiguous", chatId: 100, threadId: 200, userId: 42,
      title: "My Book", format: "txt", sourcePath: "", voice: null,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 30, status: "done" }],
      nextChapterIndex: 1, awaitingContinue: true, status: "paused", autoContinue: false,
      finalAlbumPhase: "album_delivery_ambiguous", finalAlbumSentGroups: [0], updatedAt: Date.now(),
    });
    flushBookProgressState();
    const renameSync = fsSync.renameSync;
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (String(oldPath).endsWith(".tmp") && String(newPath) === statePath) throw new Error("disk full");
      return renameSync(oldPath, newPath);
    });

    const ctx = makeContext("book:b-retry-ambiguous:retry");
    await handleBookCallback(ctx);

    expect(runReservedBookFlow).not.toHaveBeenCalled();
    expect(runBookFlow).not.toHaveBeenCalled();
    expect(getBook("b-retry-ambiguous")?.finalAlbumPhase).toBe("album_delivery_ambiguous");
    expect(getBook("b-retry-ambiguous")?.finalAlbumSentGroups).toEqual([0]);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    vi.restoreAllMocks();
  });

  it("samples button sends only missing voices and does not force resend", async () => {
    vi.mocked(getSamplesStatus).mockResolvedValue({
      userId: 42,
      sentVoices: ["Kore"],
      missingVoices: ["Puck"],
    });
    saveBook({
      id: "b2",
      chatId: 100,
      threadId: 200,
      userId: 42,
      title: "My Book",
      format: "txt",
      sourcePath: "",
      voice: { provider: "gemini", model: GEMINI_TTS_MODELS[0], voice: "Kore" },
      menuMessageId: 10,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    await handleBookCallback(makeContext("book:b2:s", 42));

    // Exactly three arguments: no `force` option, so delivered voices are never resent.
    expect(ensureVoiceSamplesSent).toHaveBeenCalledWith(expect.anything(), 42, GEMINI_TTS_MODELS[0]);
  });

  it("updates model when m:<idx> is pressed", async () => {
    saveBook({
      id: "b1",
      chatId: 100,
      threadId: 200,
      userId: 42,
      title: "My Book",
      format: "txt",
      sourcePath: "",
      voice: null,
      menuMessageId: 10,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    const ctx = makeContext("book:b1:m:1", 42);
    const handled = await handleBookCallback(ctx);
    expect(handled).toBe(true);

    const updated = getBook("b1");
    expect(updated?.voice?.model).toBe(GEMINI_TTS_MODELS[1]);
  });

  it("updates voice when v:<idx> is pressed", async () => {
    saveBook({
      id: "b1",
      chatId: 100,
      threadId: 200,
      userId: 42,
      title: "My Book",
      format: "txt",
      sourcePath: "",
      voice: null,
      menuMessageId: 10,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    const ctx = makeContext("book:b1:v:2", 42);
    const handled = await handleBookCallback(ctx);
    expect(handled).toBe(true);

    const updated = getBook("b1");
    expect(updated?.voice?.voice).toBe(GEMINI_TTS_VOICES[2]);
  });

  it("toggles intermediate-part sending and persists it", async () => {
    saveBook({
      id: "b1",
      chatId: 100,
      threadId: 200,
      userId: 42,
      title: "My Book",
      format: "txt",
      sourcePath: "",
      voice: null,
      menuMessageId: 10,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    await handleBookCallback(makeContext("book:b1:p", 42));
    expect(getBook("b1")?.sendIntermediateParts).toBe(true);

    await handleBookCallback(makeContext("book:b1:p", 42));
    expect(getBook("b1")?.sendIntermediateParts).toBe(false);
  });

  it("handles start, next, stop, auto, skip actions", async () => {
    saveBook({
      id: "b1",
      chatId: 100,
      threadId: 200,
      userId: 42,
      title: "My Book",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [
        { index: 0, title: "Ch 1", charCount: 100, status: "pending" },
        { index: 1, title: "Ch 2", charCount: 100, status: "pending" },
      ],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    // Start
    await handleBookCallback(makeContext("book:b1:start", 42));
    expect(runBookFlow).toHaveBeenCalledWith(expect.anything(), "b1");

    // Stop
    await handleBookCallback(makeContext("book:b1:stop", 42));
    expect(abortBookFlow).toHaveBeenCalledWith("b1");

    // Next
    await handleBookCallback(makeContext("book:b1:next", 42));
    expect(runBookFlow).toHaveBeenCalledTimes(2);

    // Auto
    await handleBookCallback(makeContext("book:b1:auto", 42));
    expect(getBook("b1")?.autoContinue).toBe(true);

    // Skip
    await handleBookCallback(makeContext("book:b1:skip", 42));
    expect(getBook("b1")?.nextChapterIndex).toBe(1);
  });
});
