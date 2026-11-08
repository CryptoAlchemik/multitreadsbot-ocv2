import type { Context } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRuntimeLocale, setRuntimeLocale, t } from "../../src/i18n/index.js";
import { SttModelNotInstalledError } from "../../src/stt/client.js";
import {
  getTranscribeMediaInput,
  handleTranscribeCallback,
  handleTranscribeMedia,
  isTranscribableDocument,
  sendTranscriptReply,
} from "../../src/transcribe/handler.js";
import {
  __resetTranscriptStoreForTests,
  saveTranscript,
} from "../../src/transcribe/token-store.js";

const mocked = vi.hoisted(() => ({
  getTranscribeSettings: vi.fn(() => ({ chatId: -100123, threadId: 555 })),
  getSttSettings: vi.fn(() => ({ provider: "local", model: "small" })),
  runOneShotPrompt: vi.fn(),
}));

vi.mock("../../src/settings/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/manager.js")>();
  return {
    ...actual,
    getTranscribeSettings: mocked.getTranscribeSettings,
    getSttSettings: mocked.getSttSettings,
  };
});

vi.mock("../../src/opencode/one-shot.js", () => ({
  runOneShotPrompt: mocked.runOneShotPrompt,
}));

function createMediaContext(message: Record<string, unknown>): Context {
  return {
    message: { message_id: 7, message_thread_id: 555, chat: { id: -100123 }, ...message },
    chat: { id: -100123 },
    reply: vi.fn().mockResolvedValue({ message_id: 9 }),
    replyWithDocument: vi.fn().mockResolvedValue({ message_id: 10 }),
    api: {
      getFile: vi.fn().mockResolvedValue({ file_path: "voice/file.oga" }),
      deleteMessage: vi.fn().mockResolvedValue(true),
      editMessageText: vi.fn().mockResolvedValue(true),
    },
  } as unknown as Context;
}

describe("transcribe media mapping", () => {
  it("maps a voice message to an ogg file with its exact duration", () => {
    const input = getTranscribeMediaInput(
      createMediaContext({ voice: { file_id: "v1", duration: 12, file_size: 300 } }),
    );

    expect(input).toEqual({
      fileId: "v1",
      fileSizeBytes: 300,
      durationSeconds: 12,
      filename: "voice.ogg",
    });
  });

  it("uses the original audio file name when present", () => {
    const input = getTranscribeMediaInput(
      createMediaContext({ audio: { file_id: "a1", duration: 5, file_name: "talk.mp3" } }),
    );

    expect(input?.filename).toBe("talk.mp3");
  });

  it("estimates a document duration from its size", () => {
    const input = getTranscribeMediaInput(
      createMediaContext({
        document: {
          file_id: "d1",
          file_size: 4000 * 60,
          mime_type: "audio/mpeg",
          file_name: "a.mp3",
        },
      }),
    );

    expect(input?.durationSeconds).toBe(60);
  });

  it("returns null for a document that is not audio or video", () => {
    const input = getTranscribeMediaInput(
      createMediaContext({
        document: { file_id: "d2", mime_type: "application/pdf", file_name: "a.pdf" },
      }),
    );

    expect(input).toBeNull();
  });
});

describe("isTranscribableDocument", () => {
  it.each([
    ["audio/ogg", "x.bin"],
    ["video/mp4", undefined],
    [undefined, "lecture.MOV"],
    ["application/octet-stream", "song.flac"],
  ])("accepts mime=%s name=%s", (mime, name) => {
    expect(isTranscribableDocument(mime, name)).toBe(true);
  });

  it("rejects non-media documents", () => {
    expect(isTranscribableDocument("application/pdf", "report.pdf")).toBe(false);
  });
});

describe("handleTranscribeMedia", () => {
  beforeEach(() => {
    setRuntimeLocale("en");
    __resetTranscriptStoreForTests();
  });

  it("rejects files over 20 MB without downloading", async () => {
    const ctx = createMediaContext({
      audio: { file_id: "big", duration: 60, file_size: 21 * 1024 * 1024 },
    });
    const downloadFile = vi.fn();

    await handleTranscribeMedia(ctx, { isSttConfigured: () => true, downloadFile });

    expect(downloadFile).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("20 MB"));
  });

  it("replies to the file message in the same topic with the transcript and buttons", async () => {
    const ctx = createMediaContext({ voice: { file_id: "v1", duration: 3 } });
    const transcribe = vi.fn().mockResolvedValue({ text: "  hello there  " });

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadFile: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio: transcribe,
    });

    expect(transcribe).toHaveBeenCalledWith(expect.any(Buffer), "voice.ogg", {
      durationSeconds: 3,
      timeoutMs: 36_000,
    });
    expect(ctx.reply).toHaveBeenLastCalledWith(
      "hello there",
      expect.objectContaining({
        message_thread_id: 555,
        reply_parameters: { message_id: 7 },
        reply_markup: expect.anything(),
      }),
    );
  });

  it("returns the localized tooLong message for a Google voice over 600 seconds before any request", async () => {
    mocked.getSttSettings.mockReturnValue({
      provider: "google",
      model: "small",
      google: { model: "gemini-3.5-transcribe", mode: "verbatim" },
    } as never);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const ctx = createMediaContext({ voice: { file_id: "v1", duration: 601 } });

    try {
      await handleTranscribeMedia(ctx, {
        isSttConfigured: () => true,
        downloadFile: vi.fn().mockResolvedValue(Buffer.from("audio")),
      });
    } finally {
      mocked.getSttSettings.mockReturnValue({ provider: "local", model: "small" });
      fetchSpy.mockRestore();
    }

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(ctx.api.editMessageText).toHaveBeenCalledWith(-100123, 9, t("stt.google.tooLong"));
  });

  it("points the user to /whisper_model when the service reports the model is not installed", async () => {
    const ctx = createMediaContext({ voice: { file_id: "v1", duration: 3 } });
    const transcribe = vi.fn().mockRejectedValue(new SttModelNotInstalledError("medium"));

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadFile: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio: transcribe,
    });

    expect(ctx.api.editMessageText).toHaveBeenCalledWith(
      -100123,
      9,
      t("stt.model.not_installed_for_transcribe"),
    );
    const [, , text] = (ctx.api.editMessageText as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(text).toContain("/whisper_model");
    expect(text).not.toContain("HTTP");
  });

  it("reports an empty transcription", async () => {
    const ctx = createMediaContext({ voice: { file_id: "v1", duration: 3 } });

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadFile: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio: vi.fn().mockResolvedValue({ text: "   " }),
    });

    expect(ctx.reply).toHaveBeenCalledWith("📝 No speech detected in the file.", expect.anything());
  });
});

describe("sendTranscriptReply", () => {
  beforeEach(() => {
    setRuntimeLocale("en");
    __resetTranscriptStoreForTests();
  });

  it("sends long transcripts as a transcript.txt document", async () => {
    const ctx = createMediaContext({ audio: { file_id: "a", duration: 1 } });
    const longText = "x".repeat(4001);

    await sendTranscriptReply(ctx, longText);

    expect(ctx.replyWithDocument).toHaveBeenCalledOnce();
    expect(ctx.reply).not.toHaveBeenCalled();
  });
});

describe("handleTranscribeCallback", () => {
  beforeEach(() => {
    setRuntimeLocale("en");
    __resetTranscriptStoreForTests();
    mocked.runOneShotPrompt.mockReset();
  });

  function createCallbackContext(data: string): Context {
    return {
      callbackQuery: { data, message: { message_thread_id: 555 } },
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
      reply: vi.fn().mockResolvedValue({ message_id: 1 }),
      replyWithDocument: vi.fn().mockResolvedValue({ message_id: 2 }),
    } as unknown as Context;
  }

  it("returns false for callbacks outside the transcribe prefix", async () => {
    expect(await handleTranscribeCallback(createCallbackContext("devops:check"))).toBe(false);
  });

  it("shows an alert for an expired transcript token", async () => {
    const ctx = createCallbackContext("tr:fix:missing");

    expect(await handleTranscribeCallback(ctx)).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: "This transcript has expired. Send the file again.",
      show_alert: true,
    });
  });

  it("runs the clean-up prompt on the stored transcript and posts the result", async () => {
    const token = saveTranscript("raw text");
    mocked.runOneShotPrompt.mockResolvedValue("Cleaned text.");
    const ctx = createCallbackContext(`tr:fix:${token}`);

    await handleTranscribeCallback(ctx);

    expect(mocked.runOneShotPrompt).toHaveBeenCalledOnce();
    expect(mocked.runOneShotPrompt.mock.calls[0][0].prompt).toContain("raw text");
    expect(ctx.reply).toHaveBeenCalledWith(
      "Cleaned text.",
      expect.objectContaining({ message_thread_id: 555 }),
    );
  });

  it("reports an empty model result", async () => {
    const token = saveTranscript("raw text");
    mocked.runOneShotPrompt.mockResolvedValue("   ");
    const ctx = createCallbackContext(`tr:sum:${token}`);

    await handleTranscribeCallback(ctx);

    expect(ctx.reply).toHaveBeenCalledWith(
      "🔴 The model returned an empty result.",
      expect.anything(),
    );
  });

  it("reports a model failure without exposing a stack trace", async () => {
    const token = saveTranscript("raw text");
    mocked.runOneShotPrompt.mockRejectedValue(new Error("upstream down"));
    const ctx = createCallbackContext(`tr:fix:${token}`);

    await handleTranscribeCallback(ctx);

    expect(ctx.reply).toHaveBeenCalledWith(
      "🔴 Failed to process the transcript: upstream down",
      expect.anything(),
    );
  });
});

afterEach(() => {
  resetRuntimeLocale();
});
