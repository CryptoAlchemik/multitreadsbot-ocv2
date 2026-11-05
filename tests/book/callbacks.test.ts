import type { Context } from "grammy";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { handleBookCallback } from "../../src/book/callbacks.js";
import { saveBook, resetBookProgressState, getBook } from "../../src/book/progress.js";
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
}));

import { runBookFlow, abortBookFlow } from "../../src/book/flow.js";

describe("book callbacks", () => {
  beforeEach(() => {
    resetBookProgressState();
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
