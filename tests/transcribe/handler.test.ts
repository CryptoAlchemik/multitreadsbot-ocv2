import type { Context } from "grammy";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config, DEFAULT_MCP_DOWNLOAD_ROOT } from "../../src/config.js";
import { resetRuntimeLocale, setRuntimeLocale, t } from "../../src/i18n/index.js";
import { SttModelNotInstalledError } from "../../src/stt/client.js";
import { getSttQueueObserver } from "../../src/stt/queue-observer.js";
import { FifoSlotQueue } from "../../src/transcribe/job-queue.js";
import { McpDownloadTimeoutError, McpMediaServerError } from "../../src/transcribe/mcp-media.js";
import {
  getTranscribeMediaInput,
  handleTranscribeCallback,
  handleTranscribeMedia,
  handleLargeMediaConfirmation,
  isTranscribableDocument,
  resumeInterruptedTranscriptions,
  sendTranscriptReply,
} from "../../src/transcribe/handler.js";
import {
  __resetTranscriptStoreForTests,
  saveTranscript,
} from "../../src/transcribe/token-store.js";
import { LargeMediaConfirmationStore } from "../../src/transcribe/confirmation-store.js";
import {
  saveChunkText,
  saveTranscribeJob,
  transcribeJobKey,
  type TranscribeJob,
} from "../../src/transcribe/job-store.js";

const mocked = vi.hoisted(() => ({
  getTranscribeSettings: vi.fn(() => ({ chatId: -100123, threadId: 555 })),
  getSttSettings: vi.fn(() => ({ provider: "local", model: "small" })),
  runOneShotPrompt: vi.fn(),
}));
const execFileMock = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  execFile: execFileMock,
}));

vi.mock("../../src/settings/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/manager.js")>();
  return {
    ...actual,
    getTranscribeSettings: mocked.getTranscribeSettings,
    getSttSettings: mocked.getSttSettings,
  };
});

vi.mock("../../src/transcribe/mcp-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/transcribe/mcp-client.js")>()),
  discoverMediaDownloadAdapterFromEndpoint: vi.fn(async () => {
    throw new Error(
      "real media adapter discovery is not allowed in handler tests; inject discoverMediaAdapter",
    );
  }),
}));

vi.mock("../../src/opencode/one-shot.js", () => ({
  runOneShotPrompt: mocked.runOneShotPrompt,
}));

function notInstalledText(model: string, installed: string[] | null = []): string {
  return t("stt.model.not_installed_for_transcribe", {
    model,
    installed: installed?.join(", ") || t("stt.model.installed_unknown"),
  });
}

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

  it("normalizes Telegram filenames before using them as display and document names", () => {
    const input = getTranscribeMediaInput(
      createMediaContext({
        audio: { file_id: "a1", duration: 5, file_name: "../../meeting\nsecret.mp3" },
      }),
    );

    expect(input?.filename).toBe("meeting_secret.mp3");
  });

  it("does not infer document duration from its compressed size", () => {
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

    expect(input?.durationSeconds).toBeUndefined();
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
    execFileMock.mockImplementation(
      (
        _file: string,
        _args: readonly string[],
        _options: unknown,
        callback: (error: Error | null, result: { stdout: string; stderr: string }) => void,
      ) => callback(null, { stdout: "30\n", stderr: "" }),
    );
    setRuntimeLocale("en");
    __resetTranscriptStoreForTests();
    mocked.getSttSettings.mockReturnValue({ provider: "local", model: "small" });
  });

  it("transcribes the replied-to message for /trans with the clean-up and summary buttons", async () => {
    const ctx = createMediaContext({ text: "/trans" });
    const replied = {
      message_id: 3,
      message_thread_id: 555,
      chat: { id: -100123 },
      voice: { file_id: "r1", file_size: 10, duration: 2 },
    };
    const transcribeAudio = vi.fn().mockResolvedValue({ text: "hello" });
    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      transcribeAudio,
      downloadFile: vi.fn().mockResolvedValue(Buffer.from("x")),
      sourceMessage: replied as never,
    });
    expect(ctx.api.getFile).toHaveBeenCalledWith("r1");
    expect(transcribeAudio).toHaveBeenCalledTimes(1);
    const options = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls.at(-1)![1];
    expect(options.reply_markup).toBeDefined();
  });

  it("refuses files that need confirmation for /trans", async () => {
    const ctx = createMediaContext({ text: "/trans" });
    const big = {
      message_id: 3,
      chat: { id: -100123 },
      video: { file_id: "b", file_size: 600 * 1024 * 1024, duration: 9 },
    };
    const transcribeAudio = vi.fn();
    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      transcribeAudio,
      sourceMessage: big as never,
    });
    expect(transcribeAudio).not.toHaveBeenCalled();
    expect((ctx.reply as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toBe(t("trans.too_large"));
  });

  it("uses MCP to download files over 20 MiB before transcription", async () => {
    const ctx = createMediaContext({
      audio: { file_id: "big", duration: 60, file_size: 21 * 1024 * 1024 },
    });
    const callTool = vi.fn(async () => ({
      content: [{ type: "text" as const, text: JSON.stringify({ state: "downloading" }) }],
    }));
    const transcribe = vi.fn().mockResolvedValue({ text: "large audio" });
    const readLargeMedia = vi.fn().mockResolvedValue(Buffer.from("audio"));
    const downloadedMediaPath = join(tmpdir(), `transcribe-large-${Date.now()}.mp3`);
    await writeFile(downloadedMediaPath, "audio");
    const downloadLargeMedia = vi.fn(
      async (
        tool: NonNullable<Parameters<typeof handleTranscribeMedia>[1]>["mcpCallTool"],
        entity: string,
        id: number,
        consume: (path: string) => Promise<unknown>,
      ) => {
        if (!tool) throw new Error("MCP tool caller was not provided");
        await tool({ name: "media_download_start", arguments: { entity, message_id: id } });
        await tool({ name: "media_download_status", arguments: { job_id: "test-job" } });
        return consume(downloadedMediaPath);
      },
    );

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      mcpCallTool: callTool,
      discoverMediaAdapter: async () => ({ kind: "legacy" as const }),
      readLargeMedia,
      downloadLargeMedia,
      transcribeAudio: transcribe,
    });

    expect(callTool).toHaveBeenCalledWith({
      name: "media_download_start",
      arguments: { entity: "-100123", message_id: 7 },
    });
    expect(transcribe).toHaveBeenCalledOnce();
    await rm(downloadedMediaPath, { force: true });
  });

  it("selects the discovered synchronous adapter for production MCP downloads", async () => {
    const ctx = createMediaContext({
      audio: { file_id: "big-sync", duration: 60, file_size: 21 * 1024 * 1024 },
    });
    const directory = await mkdtemp(join(tmpdir(), "transcribe-sync-adapter-"));
    const mediaPath = join(directory, "audio.ogg");
    await writeFile(mediaPath, "audio");
    const downloadLargeMedia = vi.fn(async (_call, _entity, _id, consume) => consume(mediaPath));
    const discoverAdapter = vi.fn(async () => ({ kind: "sync" as const }));

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      supportsLargeMedia: async () => true,
      downloadLargeMedia,
      discoverMediaAdapter: discoverAdapter,
      readLargeMedia: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio: vi.fn().mockResolvedValue({ text: "ok" }),
    });

    expect(discoverAdapter).toHaveBeenCalledOnce();
    expect(downloadLargeMedia).toHaveBeenCalledWith(
      expect.any(Function),
      "-100123",
      7,
      expect.any(Function),
      expect.any(Object),
      { kind: "sync" },
    );
    await rm(directory, { recursive: true, force: true });
  });

  it("selects the adapter through the injected discovery even when a call tool is injected", async () => {
    const ctx = createMediaContext({
      audio: { file_id: "big-injected", duration: 60, file_size: 21 * 1024 * 1024 },
    });
    const callTool = vi.fn();
    const directory = await mkdtemp(join(tmpdir(), "transcribe-injected-adapter-"));
    const mediaPath = join(directory, "audio.ogg");
    await writeFile(mediaPath, "audio");
    const downloadLargeMedia = vi.fn(async (_call, _entity, _id, consume) => consume(mediaPath));
    const discoverAdapter = vi.fn(async () => ({ kind: "sync" as const }));

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      supportsLargeMedia: async () => true,
      mcpCallTool: callTool,
      downloadLargeMedia,
      discoverMediaAdapter: discoverAdapter,
      readLargeMedia: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio: vi.fn().mockResolvedValue({ text: "ok" }),
    });

    expect(discoverAdapter).toHaveBeenCalledOnce();
    expect(downloadLargeMedia).toHaveBeenCalledWith(
      callTool,
      "-100123",
      7,
      expect.any(Function),
      expect.any(Object),
      { kind: "sync" },
    );
    await rm(directory, { recursive: true, force: true });
  });

  it("fails explicitly without a download when no media contract is discovered", async () => {
    const ctx = createMediaContext({
      audio: { file_id: "big-none", duration: 60, file_size: 21 * 1024 * 1024 },
    });
    const downloadLargeMedia = vi.fn();
    const discoverAdapter = vi.fn().mockRejectedValue(new Error("unsupported"));

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      supportsLargeMedia: async () => true,
      downloadLargeMedia,
      discoverMediaAdapter: discoverAdapter,
    });

    expect(downloadLargeMedia).not.toHaveBeenCalled();
  });

  it("admits only one bounded large-media source at a time", async () => {
    let releaseReply: (() => void) | undefined;
    const blockedReply = new Promise<void>((resolve) => {
      releaseReply = resolve;
    });
    const first = createMediaContext({
      audio: { file_id: "big-1", duration: 5, file_size: 21 * 1024 * 1024 },
    });
    first.reply = vi.fn(() => blockedReply);
    const second = createMediaContext({
      audio: { file_id: "big-2", duration: 5, file_size: 21 * 1024 * 1024 },
    });
    const largeMediaConcurrency = { acquire: vi.fn(() => undefined as (() => void) | undefined) };
    const release = vi.fn();
    let admitted = false;
    largeMediaConcurrency.acquire.mockImplementation(() => {
      if (admitted) return undefined;
      admitted = true;
      return release;
    });
    const discoverMediaAdapter = async () => ({ kind: "legacy" as const });
    const firstTask = handleTranscribeMedia(first, {
      isSttConfigured: () => true,
      largeMediaConcurrency,
      discoverMediaAdapter,
    });
    const secondTask = handleTranscribeMedia(second, {
      isSttConfigured: () => true,
      largeMediaConcurrency,
      discoverMediaAdapter,
    });
    await secondTask;
    expect(second.reply).toHaveBeenCalledWith(
      expect.stringContaining("Too many large transcriptions"),
    );
    releaseReply?.();
    await firstTask;
    expect(release).toHaveBeenCalledOnce();
  });

  it("reserves the full confirmed-download cap for unknown-size jobs", async () => {
    const storeDirectory = await mkdtemp(join(tmpdir(), "transcribe-unknown-reservation-"));
    const store = new LargeMediaConfirmationStore(join(storeDirectory, "confirm.sqlite"));
    const record = store.createPending({
      chatId: -100123,
      threadId: 555,
      messageId: 7,
      fileId: "unknown",
      filename: "audio.mp3",
      declaredSizeBytes: 0,
      now: Date.now(),
    });
    store.bindPromptMessage(record.token, 9);
    const acquire = vi.fn((_bytes?: number) => vi.fn());
    const context = {
      callbackQuery: {
        data: `tl:${record.token}`,
        message: {
          message_id: 9,
          message_thread_id: 555,
          chat: { id: -100123, type: "supergroup" },
        },
      },
      answerCallbackQuery: vi.fn(),
      editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
      reply: vi.fn().mockResolvedValue({ message_id: 10 }),
      api: {
        deleteMessage: vi.fn().mockResolvedValue(true),
        editMessageText: vi.fn().mockResolvedValue(true),
      },
    } as unknown as Context;
    try {
      await handleLargeMediaConfirmation(context, {
        confirmationStore: store,
        largeMediaConcurrency: { acquire },
        isSttConfigured: () => false,
      });
      expect(acquire).toHaveBeenCalledOnce();
      expect(acquire).toHaveReturnedWith(expect.any(Function));
      expect(store.get(record.token)?.declaredSizeBytes).toBe(0);
    } finally {
      store.close();
      await rm(storeDirectory, { recursive: true, force: true });
    }
  });

  it("keeps the direct Bot API download for files within 20 MiB", async () => {
    const ctx = createMediaContext({
      audio: { file_id: "normal", duration: 30, file_size: 20 * 1024 * 1024 },
    });
    const downloadFile = vi.fn().mockResolvedValue(Buffer.from("audio"));
    const mcpCallTool = vi.fn();
    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadFile,
      mcpCallTool,
      transcribeAudio: vi.fn().mockResolvedValue({ text: "regular audio" }),
    });
    expect(downloadFile).toHaveBeenCalledOnce();
    expect(mcpCallTool).not.toHaveBeenCalled();
  });

  it("rejects a direct download whose actual bytes exceed one GiB despite a smaller declaration", async () => {
    const ctx = createMediaContext({
      audio: { file_id: "dishonest-size", duration: 5, file_size: 100, file_name: "large.mp3" },
    });
    const transcribeAudio = vi.fn();
    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadFile: async () => Buffer.alloc(1024 * 1024 * 1024 + 1),
      transcribeAudio,
    });
    expect(transcribeAudio).not.toHaveBeenCalled();
  });

  it("prompts for confirmation instead of downloading unknown-size media", async () => {
    const ctx = createMediaContext({ voice: { file_id: "unknown", duration: 5 } });
    const transcribeAudio = vi.fn();
    const confirmationStore = new LargeMediaConfirmationStore(
      join(await mkdtemp(join(tmpdir(), "transcribe-unknown-confirm-old-")), "confirm.sqlite"),
    );
    const downloadFile = vi.fn();
    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadFile,
      confirmationStore,
      supportsLargeMedia: async () => true,
      transcribeAudio,
    });
    expect(downloadFile).not.toHaveBeenCalled();
    expect(transcribeAudio).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(
      expect.stringContaining("Press the button"),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
    confirmationStore.close();
  });

  it("fails the pending confirmation and removes its keyboard if prompt binding fails", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-prompt-bind-failure-"));
    const store = new LargeMediaConfirmationStore(join(directory, "confirm.sqlite"));
    const bindPromptMessage = vi.spyOn(store, "bindPromptMessage").mockImplementation(() => {
      throw new Error("sqlite bind failed");
    });
    const ctx = createMediaContext({
      audio: { file_id: "unknown", duration: 5, file_name: "recording.mp3" },
    });
    const reply = vi.fn().mockResolvedValue({ message_id: 99 });
    ctx.reply = reply;
    const editMessageReplyMarkup = vi.fn().mockResolvedValue(true);
    ctx.editMessageReplyMarkup = editMessageReplyMarkup;
    try {
      await expect(
        handleTranscribeMedia(ctx, {
          isSttConfigured: () => true,
          supportsLargeMedia: async () => true,
          confirmationStore: store,
        }),
      ).rejects.toThrow("sqlite bind failed");
      expect(reply).toHaveBeenCalledTimes(1);
      const callbackData = (
        reply.mock.calls[0]?.[1]?.reply_markup as {
          inline_keyboard: Array<Array<{ callback_data: string }>>;
        }
      ).inline_keyboard[0]?.[0]?.callback_data;
      const token = callbackData?.slice(3);
      expect(token).toBeDefined();
      expect(store.get(token ?? "")?.state).toBe("failed");
      expect(ctx.api.deleteMessage).toHaveBeenCalledWith(-100123, 99);
      expect(editMessageReplyMarkup).not.toHaveBeenCalled();
      expect(bindPromptMessage).toHaveBeenCalledOnce();
    } finally {
      bindPromptMessage.mockRestore();
      store.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("requires confirmation before attempting an unknown-size MCP download", async () => {
    const ctx = createMediaContext({ voice: { file_id: "unknown-size", duration: 5 } });
    const downloadLargeMedia = vi.fn();
    const storeDir = await mkdtemp(join(tmpdir(), "transcribe-unknown-confirm-"));
    const confirmationStore = new LargeMediaConfirmationStore(join(storeDir, "confirm.sqlite"));
    try {
      await handleTranscribeMedia(ctx, {
        isSttConfigured: () => true,
        supportsLargeMedia: async () => true,
        confirmationStore,
        downloadLargeMedia,
      });
      expect(downloadLargeMedia).not.toHaveBeenCalled();
      expect(ctx.reply).toHaveBeenCalledWith(
        expect.stringContaining("Press the button"),
        expect.objectContaining({ reply_markup: expect.anything() }),
      );
    } finally {
      confirmationStore.close();
      await rm(storeDir, { recursive: true, force: true });
    }
  });

  it("routes a known-size 512 MiB file through MCP", async () => {
    const ctx = createMediaContext({
      voice: { file_id: "boundary", duration: 5, file_size: 512 * 1024 * 1024 },
    });
    const downloadFile = vi.fn();
    const directory = await mkdtemp(join(tmpdir(), "transcribe-boundary-test-"));
    const mediaPath = join(directory, "media.ogg");
    await writeFile(mediaPath, "audio");
    const downloadLargeMedia = vi.fn(async (_call, _entity, _id, consume) => consume(mediaPath));

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      supportsLargeMedia: async () => true,
      downloadFile,
      downloadLargeMedia,
      discoverMediaAdapter: async () => ({ kind: "legacy" as const }),
      readLargeMedia: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio: vi.fn().mockResolvedValue({ text: "ok" }),
    });

    expect(downloadLargeMedia).toHaveBeenCalledOnce();
    expect(downloadFile).not.toHaveBeenCalled();
    await rm(directory, { recursive: true, force: true });
  });

  it("prompts before downloading a 513 MiB file when MCP advertises confirmation support", async () => {
    const storeDirectory = await mkdtemp(join(tmpdir(), "transcribe-confirmation-test-"));
    const confirmationStore = new LargeMediaConfirmationStore(
      join(storeDirectory, "confirmation.sqlite"),
    );
    const ctx = createMediaContext({
      audio: {
        file_id: "large-audio",
        duration: 700,
        file_size: 513 * 1024 * 1024,
        file_name: "recording.mp3",
      },
    });
    const downloadLargeMedia = vi.fn();
    try {
      await handleTranscribeMedia(ctx, {
        isSttConfigured: () => true,
        supportsLargeMedia: async () => true,
        confirmationStore,
        downloadLargeMedia,
      });
      expect(downloadLargeMedia).not.toHaveBeenCalled();
      const replyCall = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls.find(
        (call) => call[1]?.reply_markup,
      );
      expect(replyCall).toBeDefined();
      const pendingRecord = confirmationStore.get(
        (
          replyCall?.[1]?.reply_markup as {
            inline_keyboard?: Array<Array<{ callback_data?: string }>>;
          }
        ).inline_keyboard?.[0]?.[0]?.callback_data?.slice(3) ?? "",
      );
      expect(pendingRecord?.messageId).toBe(7);
      expect(ctx.reply).toHaveBeenCalledWith(
        expect.stringContaining("513 MiB"),
        expect.objectContaining({ reply_markup: expect.anything() }),
      );
    } finally {
      confirmationStore.close();
      await rm(storeDirectory, { recursive: true, force: true });
    }
  });

  it("rejects over one GiB without probing or downloading", async () => {
    const ctx = createMediaContext({
      audio: { file_id: "too-large", file_size: 1024 * 1024 * 1024 + 1, file_name: "large.mp3" },
    });
    const supportsLargeMedia = vi.fn();
    const downloadLargeMedia = vi.fn();
    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      supportsLargeMedia,
      downloadLargeMedia,
    });
    expect(supportsLargeMedia).not.toHaveBeenCalled();
    expect(downloadLargeMedia).not.toHaveBeenCalled();
  });

  it("asks for consent before attempting an unknown-size MCP download", async () => {
    const ctx = createMediaContext({ voice: { file_id: "boundary", duration: 5 } });
    const downloadFile = vi.fn();
    const downloadLargeMedia = vi.fn(async (_call, _entity, _id, consume) =>
      consume("/trusted/audio.ogg"),
    );
    const storeDirectory = await mkdtemp(join(tmpdir(), "transcribe-unknown-size-consent-"));
    const confirmationStore = new LargeMediaConfirmationStore(
      join(storeDirectory, "confirmations.sqlite"),
    );

    try {
      await handleTranscribeMedia(ctx, {
        isSttConfigured: () => true,
        supportsLargeMedia: async () => true,
        confirmationStore,
        downloadFile,
        downloadLargeMedia,
      });

      expect(downloadLargeMedia).not.toHaveBeenCalled();
      expect(downloadFile).not.toHaveBeenCalled();
      expect(ctx.reply).toHaveBeenCalledWith(
        expect.stringContaining("Press the button"),
        expect.objectContaining({ reply_markup: expect.anything() }),
      );
    } finally {
      confirmationStore.close();
      await rm(storeDirectory, { recursive: true, force: true });
    }
  });

  it("does not attempt an unknown-size MCP download before consent", async () => {
    const ctx = createMediaContext({ voice: { file_id: "oversize", duration: 5 } });
    const downloadFile = vi.fn();
    const transcribeAudio = vi.fn();
    const downloadLargeMedia = vi
      .fn()
      .mockRejectedValue(new McpMediaServerError("media_too_large"));
    const storeDirectory = await mkdtemp(join(tmpdir(), "transcribe-unknown-size-no-download-"));
    const confirmationStore = new LargeMediaConfirmationStore(
      join(storeDirectory, "confirmations.sqlite"),
    );

    try {
      await handleTranscribeMedia(ctx, {
        isSttConfigured: () => true,
        supportsLargeMedia: async () => true,
        confirmationStore,
        downloadFile,
        downloadLargeMedia,
        transcribeAudio,
      });

      expect(downloadLargeMedia).not.toHaveBeenCalled();
      expect(downloadFile).not.toHaveBeenCalled();
      expect(transcribeAudio).not.toHaveBeenCalled();
      expect(ctx.reply).toHaveBeenCalledWith(
        expect.stringContaining("Press the button"),
        expect.objectContaining({ reply_markup: expect.anything() }),
      );
    } finally {
      confirmationStore.close();
      await rm(storeDirectory, { recursive: true, force: true });
    }
  });

  it("rejects the downloaded confirmed source if its actual bytes exceed one GiB", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-confirmed-actual-cap-"));
    const store = new LargeMediaConfirmationStore(join(directory, "confirmations.sqlite"));
    const record = store.createPending({
      chatId: -100123,
      threadId: 555,
      messageId: 7,
      fileId: "unknown",
      filename: "audio.mp3",
      declaredSizeBytes: 0,
      now: Date.now(),
    });
    store.bindPromptMessage(record.token, 9);
    const path = join(directory, "oversized.mp3");
    const { open } = await import("node:fs/promises");
    const file = await open(path, "w");
    await file.truncate(1024 * 1024 * 1024 + 1);
    await file.close();
    const ctx = createMediaContext({
      audio: { file_id: "unknown", duration: 5, file_name: "audio.mp3" },
    });
    try {
      await handleTranscribeMedia(ctx, {
        isSttConfigured: () => true,
        confirmationStore: store,
        supportsLargeMedia: async () => true,
      });
      await expect(
        handleLargeMediaConfirmation(
          {
            callbackQuery: {
              data: `tl:${record.token}`,
              message: {
                message_id: 9,
                message_thread_id: 555,
                chat: { id: -100123, type: "supergroup" },
              },
            },
            answerCallbackQuery: vi.fn(),
            editMessageReplyMarkup: vi.fn(),
            reply: vi.fn().mockResolvedValue({ message_id: 10 }),
            api: { editMessageText: vi.fn(), deleteMessage: vi.fn() },
          } as unknown as Context,
          {
            confirmationStore: store,
            isSttConfigured: () => true,
            supportsLargeMedia: async () => true,
            downloadLargeMedia: async (_call, _entity, _id, consume) => consume(path),
            discoverMediaAdapter: async () => ({ kind: "legacy" as const }),
          },
        ),
      ).rejects.toThrow("local STT memory safety limit");
      expect(store.get(record.token)?.state).toBe("failed");
    } finally {
      store.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("replies to the file message in the same topic with the transcript and buttons", async () => {
    const ctx = createMediaContext({ voice: { file_id: "v1", duration: 3, file_size: 1024 } });
    const transcribe = vi.fn().mockResolvedValue({ text: "  hello there  " });

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadFile: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio: transcribe,
    });

    expect(transcribe).toHaveBeenCalledWith(expect.any(Buffer), "voice.ogg", {
      durationSeconds: 3,
      timeoutMs: 45_000,
    });
    expect(ctx.reply).toHaveBeenLastCalledWith(
      "voice.ogg\n\nhello there",
      expect.objectContaining({
        message_thread_id: 555,
        reply_parameters: { message_id: 7 },
        reply_markup: expect.anything(),
      }),
    );
  });

  it("prefixes the original filename in large-file transcript documents", async () => {
    const ctx = createMediaContext({
      document: {
        file_id: "video",
        file_size: 21 * 1024 * 1024,
        mime_type: "video/mp4",
        file_name: "meeting.mp4",
      },
    });
    const downloadLargeMedia = vi.fn(async (_call, _entity, _id, consume) => consume("/tmp/media"));

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      mcpDownloadRoot: "/var/opt/.mcp/mcp-telegram/downloads",
      discoverMediaAdapter: async () => ({ kind: "legacy" as const }),
      downloadLargeMedia,
      readLargeMedia: vi.fn().mockResolvedValue(Buffer.from("media")),
      extractAudio: vi.fn(async (_source, destination) =>
        writeFile(destination, Buffer.from("audio")),
      ),
      transcribeAudio: vi.fn().mockResolvedValue({ text: "the transcript" }),
    });

    expect(ctx.reply).toHaveBeenLastCalledWith(
      "meeting.mp4\n\nthe transcript",
      expect.objectContaining({
        message_thread_id: 555,
        reply_parameters: { message_id: 7 },
      }),
    );
  });

  it("anchors the processing status to the source message in its forum topic", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-status-test-"));
    const mediaPath = join(directory, "media.mp3");
    await writeFile(mediaPath, "media");
    const ctx = createMediaContext({
      audio: {
        file_id: "big",
        duration: 30,
        file_size: 21 * 1024 * 1024,
        file_name: "../../meeting\nsecret.mp3",
      },
    });

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadLargeMedia: vi.fn(async (_call, _entity, _id, consume) => consume(mediaPath)),
      discoverMediaAdapter: async () => ({ kind: "legacy" as const }),
      readLargeMedia: vi.fn().mockResolvedValue(Buffer.from("media")),
      transcribeAudio: vi.fn().mockResolvedValue({ text: "transcript" }),
    });

    expect(ctx.reply).toHaveBeenCalledWith("📝 Transcribing... meeting_secret.mp3", {
      message_thread_id: 555,
      reply_parameters: { message_id: 7 },
      reply_markup: expect.any(Object),
    });
    await rm(directory, { recursive: true, force: true });
  });

  it("edits the anchored status with a localized error and safe filename on failure", async () => {
    const ctx = createMediaContext({
      audio: {
        file_id: "big",
        duration: 30,
        file_size: 21 * 1024 * 1024,
        file_name: "../../meeting\nsecret.mp3",
      },
    });

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadLargeMedia: vi.fn().mockRejectedValue(new Error("download failed")),
      discoverMediaAdapter: async () => ({ kind: "legacy" as const }),
    });

    expect(ctx.api.editMessageText).toHaveBeenCalledWith(
      -100123,
      9,
      "🔴 Failed to transcribe the file: meeting_secret.mp3 — Transcription failed. Check the bot logs for details.",
    );
  });

  it("replies in the source topic when editing a generic failure status fails", async () => {
    const ctx = createMediaContext({ audio: { file_id: "a1", duration: 5, file_size: 100 } });
    ctx.api.editMessageText = vi.fn().mockRejectedValue(new Error("edit failed"));

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadFile: vi.fn().mockRejectedValue(new Error("download failed")),
    });

    expect(ctx.reply).toHaveBeenLastCalledWith(
      "🔴 Failed to transcribe the file: audio.mp3 — Transcription failed. Check the bot logs for details.",
      { message_thread_id: 555, reply_parameters: { message_id: 7 } },
    );
  });

  it("replies in the source topic when editing a missing-model status fails", async () => {
    const ctx = createMediaContext({ audio: { file_id: "a1", duration: 5, file_size: 100 } });
    ctx.api.editMessageText = vi.fn().mockRejectedValue(new Error("edit failed"));

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadFile: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio: vi.fn().mockRejectedValue(new SttModelNotInstalledError("missing-model")),
    });

    expect(ctx.reply).toHaveBeenLastCalledWith(notInstalledText("missing-model"), {
      message_thread_id: 555,
      reply_parameters: { message_id: 7 },
    });
  });

  it("does not send a duplicate reply when editing a missing-model status succeeds", async () => {
    const ctx = createMediaContext({ audio: { file_id: "a1", duration: 5, file_size: 100 } });

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadFile: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio: vi.fn().mockRejectedValue(new SttModelNotInstalledError("missing-model")),
    });

    expect(ctx.api.editMessageText).toHaveBeenCalledOnce();
    expect(ctx.reply).toHaveBeenCalledOnce();
  });

  it("shows the safe MCP server error and normalized source filename", async () => {
    const ctx = createMediaContext({
      audio: {
        file_id: "big",
        duration: 30,
        file_size: 21 * 1024 * 1024,
        file_name: "../../meeting\nsecret.mp3",
      },
    });

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadLargeMedia: vi.fn().mockRejectedValue(new McpMediaServerError("media_too_large")),
      discoverMediaAdapter: async () => ({ kind: "legacy" as const }),
    });

    expect(ctx.api.editMessageText).toHaveBeenCalledWith(
      -100123,
      9,
      expect.stringContaining("meeting_secret.mp3"),
    );
    expect((ctx.api.editMessageText as ReturnType<typeof vi.fn>).mock.calls[0]?.[2]).toContain(
      "512 MiB",
    );
    expect((ctx.api.editMessageText as ReturnType<typeof vi.fn>).mock.calls[0]?.[2]).not.toContain(
      "Error:",
    );
  });

  it("tells the user a large download timed out instead of the generic failure text", async () => {
    const ctx = createMediaContext({
      audio: { file_id: "big", duration: 30, file_size: 75 * 1024 * 1024, file_name: "long.aac" },
    });

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadLargeMedia: vi.fn().mockRejectedValue(new McpDownloadTimeoutError()),
      discoverMediaAdapter: async () => ({ kind: "sync" as const }),
    });

    const text = (ctx.api.editMessageText as ReturnType<typeof vi.fn>).mock.calls[0]?.[2] as string;
    expect(text).toContain("long.aac");
    expect(text).toContain("download");
    expect(text).not.toContain("Check the bot logs");
  });

  it("passes the known file size to the MCP download for timeout scaling", async () => {
    const ctx = createMediaContext({
      audio: { file_id: "big", duration: 30, file_size: 75 * 1024 * 1024, file_name: "long.aac" },
    });
    const downloadLargeMedia = vi.fn().mockRejectedValue(new McpDownloadTimeoutError());

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadLargeMedia,
      discoverMediaAdapter: async () => ({ kind: "sync" as const }),
    });

    expect(downloadLargeMedia.mock.calls[0]?.[4]).toMatchObject({
      expectedBytes: 75 * 1024 * 1024,
    });
  });

  it("uses the shared MCP artifact root by default for large media", async () => {
    const ctx = createMediaContext({
      audio: { file_id: "big-audio", file_size: 21 * 1024 * 1024, duration: 30 },
    });
    const downloadLargeMedia = vi.fn(async (_call, _entity, _id, _consume, options) => {
      return options.downloadRoot;
    });
    expect(DEFAULT_MCP_DOWNLOAD_ROOT).toBe("/var/opt/.mcp/mcp-telegram/downloads");
    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      supportsLargeMedia: async () => true,
      downloadLargeMedia,
      discoverMediaAdapter: async () => ({ kind: "legacy" as const }),
      readLargeMedia: vi.fn().mockResolvedValue(Buffer.from("media")),
      transcribeAudio: vi.fn().mockResolvedValue({ text: "transcript" }),
    });

    expect(downloadLargeMedia).toHaveBeenCalledWith(
      expect.any(Function),
      "-100123",
      7,
      expect.any(Function),
      expect.objectContaining({
        downloadRoot: config.transcribe.mcpDownloadRoot,
      }),
      { kind: "legacy" },
    );
  });

  it("keeps Google duration limits for large audio before submitting STT", async () => {
    mocked.getSttSettings.mockReturnValue({
      provider: "google",
      google: { model: "gemini-3.5-transcribe", mode: "verbatim" },
    });
    const ctx = createMediaContext({
      audio: { file_id: "big-audio", file_size: 21 * 1024 * 1024, duration: 601 },
    });
    const directory = await mkdtemp(join(tmpdir(), "transcribe-google-test-"));
    const path = join(directory, "audio.mp3");
    await writeFile(path, Buffer.alloc(0));
    execFileMock.mockImplementation(
      (
        _file: string,
        _args: readonly string[],
        _options: unknown,
        callback: (error: Error | null, result: { stdout: string; stderr: string }) => void,
      ) => callback(null, { stdout: "601\n", stderr: "" }),
    );
    const callTool = vi.fn(async () => ({ content: [] }));
    const transcribeAudio = vi.fn();
    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      mcpCallTool: callTool,
      mcpDownloadRoot: "/trusted/downloads",
      discoverMediaAdapter: async () => ({ kind: "legacy" as const }),
      downloadLargeMedia: vi.fn(async (_call, _entity, _id, consume) => consume(path)),
      transcribeAudio,
    });
    expect(callTool).not.toHaveBeenCalled();
    expect(transcribeAudio).not.toHaveBeenCalled();
    await rm(directory, { recursive: true, force: true });
  });

  it("rejects large Google audio payloads above 14 MiB after download", async () => {
    mocked.getSttSettings.mockReturnValue({
      provider: "google",
      google: { model: "gemini-3.5-transcribe", mode: "verbatim" },
    });
    const ctx = createMediaContext({
      audio: { file_id: "big-audio", file_size: 21 * 1024 * 1024, duration: 100 },
    });
    const transcribeAudio = vi.fn();
    const directory = await mkdtemp(join(tmpdir(), "transcribe-google-test-"));
    const path = join(directory, "audio.mp3");
    await writeFile(path, Buffer.alloc(14 * 1024 * 1024 + 1));
    const downloadLargeMedia = vi.fn(async (_call, _entity, _id, consume) => consume(path));
    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadLargeMedia,
      discoverMediaAdapter: async () => ({ kind: "legacy" as const }),
      mcpCallTool: vi.fn(),
      readLargeMedia: vi.fn().mockResolvedValue(Buffer.alloc(0)),
      transcribeAudio,
    });
    expect(transcribeAudio).not.toHaveBeenCalled();
    await rm(directory, { recursive: true, force: true });
  });

  it("returns the localized tooLong message for a Google voice over 600 seconds before any request", async () => {
    mocked.getSttSettings.mockReturnValue({
      provider: "google",
      model: "small",
      google: { model: "gemini-3.5-transcribe", mode: "verbatim" },
    } as never);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const ctx = createMediaContext({ voice: { file_id: "v1", duration: 601, file_size: 1024 } });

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
    expect(ctx.api.editMessageText).toHaveBeenCalledWith(
      -100123,
      9,
      t("stt.google.tooLong"),
      expect.anything(),
    );
  });

  it("points the user to /whisper_model when the service reports the model is not installed", async () => {
    const ctx = createMediaContext({ voice: { file_id: "v1", duration: 3, file_size: 1024 } });
    const transcribe = vi.fn().mockRejectedValue(new SttModelNotInstalledError("medium"));

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadFile: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio: transcribe,
    });

    expect(ctx.api.editMessageText).toHaveBeenCalledWith(
      -100123,
      9,
      notInstalledText("medium", null),
    );
    const [, , text] = (ctx.api.editMessageText as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(text).toContain("/whisper_model");
    expect(text).not.toContain("HTTP");
  });

  it("names the requested model and the installed models in the not-installed message", async () => {
    const ctx = createMediaContext({ voice: { file_id: "v1", duration: 3, file_size: 1024 } });

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadFile: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio: vi
        .fn()
        .mockRejectedValue(new SttModelNotInstalledError("small", ["medium", "large-v3-turbo"])),
    });

    expect(ctx.api.editMessageText).toHaveBeenCalledWith(
      -100123,
      9,
      notInstalledText("small", ["medium", "large-v3-turbo"]),
    );
    const [, , text] = (ctx.api.editMessageText as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(text).toContain("small");
    expect(text).toContain("medium, large-v3-turbo");
  });

  it("says the installed models are unknown when the service status is unavailable", async () => {
    const ctx = createMediaContext({ voice: { file_id: "v1", duration: 3, file_size: 1024 } });

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadFile: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio: vi.fn().mockRejectedValue(new SttModelNotInstalledError("small", null)),
    });

    expect(ctx.api.editMessageText).toHaveBeenCalledWith(
      -100123,
      9,
      notInstalledText("small", null),
    );
  });

  it("replies in the source topic when the status message could not be created", async () => {
    const ctx = createMediaContext({ voice: { file_id: "v1", duration: 3, file_size: 1024 } });
    ctx.reply = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValue({ message_id: 10 });

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadFile: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio: vi.fn().mockRejectedValue(new SttModelNotInstalledError("medium")),
    });

    expect(ctx.api.editMessageText).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(notInstalledText("medium", null), {
      message_thread_id: 555,
      reply_parameters: { message_id: 7 },
    });
  });

  it("reports an empty transcription", async () => {
    const ctx = createMediaContext({ voice: { file_id: "v1", duration: 3, file_size: 1024 } });

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadFile: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio: vi.fn().mockResolvedValue({ text: "   " }),
    });

    expect(ctx.reply).toHaveBeenCalledWith(
      "voice.ogg\n\n📝 No speech detected in the file.",
      expect.objectContaining({ reply_parameters: { message_id: 7 } }),
    );
    expect(ctx.api.deleteMessage).toHaveBeenCalledWith(-100123, 9);
  });

  it("does not treat an empty-result reply delivery failure as an STT failure", async () => {
    const ctx = createMediaContext({ voice: { file_id: "v1", duration: 3, file_size: 1024 } });
    ctx.reply = vi
      .fn()
      .mockResolvedValueOnce({ message_id: 9 })
      .mockRejectedValueOnce(new Error("reply failed"));

    await expect(
      handleTranscribeMedia(ctx, {
        isSttConfigured: () => true,
        downloadFile: vi.fn().mockResolvedValue(Buffer.from("audio")),
        transcribeAudio: vi.fn().mockResolvedValue({ text: "   " }),
      }),
    ).rejects.toThrow("reply failed");

    expect(ctx.api.editMessageText).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledTimes(2);
  });
});

describe("sendTranscriptReply", () => {
  beforeEach(() => {
    setRuntimeLocale("en");
    __resetTranscriptStoreForTests();
  });

  it("sends long transcripts as a source-replying document with the filename first", async () => {
    const ctx = createMediaContext({ audio: { file_id: "a", duration: 1 } });
    const longText = "x".repeat(4001);

    await sendTranscriptReply(ctx, longText, "recording.mp3");

    expect(ctx.replyWithDocument).toHaveBeenCalledOnce();
    const [document, options] = (ctx.replyWithDocument as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(document.filename).toBe("recording.mp3.txt");
    expect(options).toMatchObject({ message_thread_id: 555, reply_parameters: { message_id: 7 } });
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
      callbackQuery: {
        data,
        message: {
          message_id: 12,
          message_thread_id: 555,
          reply_to_message: { message_id: 1 },
        },
      },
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
      "transcript\n\nCleaned text.",
      expect.objectContaining({ message_thread_id: 555, reply_parameters: { message_id: 1 } }),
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

describe("transcription queue and cleanup", () => {
  beforeEach(() => {
    execFileMock.mockImplementation(
      (
        _file: string,
        _args: readonly string[],
        _options: unknown,
        callback: (error: Error | null, result: { stdout: string; stderr: string }) => void,
      ) => callback(null, { stdout: "30\n", stderr: "" }),
    );
    setRuntimeLocale("en");
    __resetTranscriptStoreForTests();
    mocked.getSttSettings.mockReturnValue({ provider: "local", model: "small" });
  });

  it("shows the shared whisper queue position in the status message", async () => {
    const ctx = createMediaContext({ voice: { file_id: "v1", duration: 5, file_size: 300 } });
    const transcribeAudio = vi.fn(async () => {
      getSttQueueObserver()?.({ state: "queued", position: 2, total: 3 });
      await new Promise((resolve) => setTimeout(resolve, 0));
      return { text: "hello" };
    });

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadFile: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio,
    });

    expect(ctx.api.editMessageText).toHaveBeenCalledWith(
      -100123,
      9,
      expect.stringContaining("2/3"),
      expect.anything(),
    );
    expect(ctx.api.deleteMessage).toHaveBeenCalledWith(-100123, 9);
  });

  it("waits in a shared FIFO queue for a large file instead of rejecting it", async () => {
    const first = createMediaContext({
      audio: { file_id: "big-1", duration: 5, file_size: 21 * 1024 * 1024 },
    });
    const second = createMediaContext({
      audio: { file_id: "big-2", duration: 5, file_size: 21 * 1024 * 1024 },
    });
    const order: string[] = [];
    let releaseFirst: () => void = () => {};
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const downloadLargeMedia = vi.fn(async (_call, _entity, id: number) => {
      order.push(`start-${id}`);
      if (order.length === 1) await firstGate;
      order.push(`end-${id}`);
      return { text: "done" };
    });
    const deps = {
      isSttConfigured: () => true,
      discoverMediaAdapter: async () => ({ kind: "legacy" as const }),
      downloadLargeMedia,
    };
    (first.message as { message_id: number }).message_id = 1;
    (second.message as { message_id: number }).message_id = 2;

    const firstTask = handleTranscribeMedia(first, deps);
    await vi.waitFor(() => expect(order).toEqual(["start-1"]));
    const secondTask = handleTranscribeMedia(second, deps);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(order).toEqual(["start-1"]);
    expect(second.api.editMessageText).toHaveBeenCalledWith(
      -100123,
      9,
      expect.stringContaining("2/2"),
      expect.objectContaining({ reply_markup: expect.any(Object) }),
    );
    expect(second.reply).not.toHaveBeenCalledWith(expect.stringContaining("Too many"));

    releaseFirst();
    await Promise.all([firstTask, secondTask]);
    expect(order).toEqual(["start-1", "end-1", "start-2", "end-2"]);
  });

  describe("server-side original", () => {
    async function setup() {
      const root = realpathSync(await mkdtemp(join(tmpdir(), "transcribe-cleanup-root-")));
      const scratch = await mkdtemp(join(tmpdir(), "transcribe-cleanup-copy-"));
      const original = join(root, "telegram_1_7_abc");
      const copy = join(scratch, "media.ogg");
      await writeFile(original, "audio");
      await writeFile(copy, "audio");
      const downloadLargeMedia = vi.fn(
        async (
          _call,
          _entity,
          _id,
          consume: (path: string) => Promise<unknown>,
          options: { onOriginalPath?: (path: string) => void },
        ) => {
          options.onOriginalPath?.(original);
          return consume(copy);
        },
      );
      return { root, scratch, original, downloadLargeMedia };
    }

    it("is removed right after the transcript is delivered", async () => {
      const { root, scratch, original, downloadLargeMedia } = await setup();
      const ctx = createMediaContext({
        audio: { file_id: "big", duration: 60, file_size: 21 * 1024 * 1024 },
      });
      try {
        await handleTranscribeMedia(ctx, {
          isSttConfigured: () => true,
          largeJobQueue: new FifoSlotQueue(),
          discoverMediaAdapter: async () => ({ kind: "legacy" as const }),
          mcpDownloadRoot: root,
          downloadLargeMedia,
          readLargeMedia: vi.fn().mockResolvedValue(Buffer.from("audio")),
          transcribeAudio: vi.fn().mockResolvedValue({ text: "ok" }),
        });
        expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("ok"), expect.anything());
        expect(existsSync(original)).toBe(false);
      } finally {
        await rm(root, { recursive: true, force: true });
        await rm(scratch, { recursive: true, force: true });
      }
    });

    it("is kept when the transcription fails", async () => {
      const { root, scratch, original, downloadLargeMedia } = await setup();
      const ctx = createMediaContext({
        audio: { file_id: "big", duration: 60, file_size: 21 * 1024 * 1024 },
      });
      try {
        await handleTranscribeMedia(ctx, {
          isSttConfigured: () => true,
          discoverMediaAdapter: async () => ({ kind: "legacy" as const }),
          mcpDownloadRoot: root,
          downloadLargeMedia,
          readLargeMedia: vi.fn().mockResolvedValue(Buffer.from("audio")),
          transcribeAudio: vi.fn().mockRejectedValue(new Error("boom")),
        });
        expect(existsSync(original)).toBe(true);
      } finally {
        await rm(root, { recursive: true, force: true });
        await rm(scratch, { recursive: true, force: true });
      }
    });
  });
});

describe("durable transcription recovery", () => {
  let home: string;
  let previousHome: string | undefined;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "transcribe-recovery-test-"));
    previousHome = process.env.OPENCODE_TELEGRAM_HOME;
    process.env.OPENCODE_TELEGRAM_HOME = home;
  });

  afterEach(async () => {
    if (previousHome === undefined) delete process.env.OPENCODE_TELEGRAM_HOME;
    else process.env.OPENCODE_TELEGRAM_HOME = previousHome;
    await rm(home, { recursive: true, force: true });
  });

  async function persistedJob(startedAt = Date.now()) {
    const sourcePath = join(home, "private-audio.mp3");
    await writeFile(sourcePath, "verified source audio");
    const { createHash } = await import("node:crypto");
    const job: TranscribeJob = {
      chatId: -100123,
      threadId: 555,
      messageId: 7,
      statusMessageId: 9,
      originalFilename: "meeting.mp3",
      sourcePath,
      sourceSize: Buffer.byteLength("verified source audio"),
      sourceHash: createHash("sha256").update("verified source audio").digest("hex"),
      startedAt,
    };
    const key = transcribeJobKey(job.chatId, job.messageId, "stable-file-id");
    await saveTranscribeJob(key, job);
    return { job, key, sourcePath };
  }

  it("resumes only missing chunks and delivers to the saved chat and thread", async () => {
    const { key } = await persistedJob();
    await saveChunkText(key, 0, "first chunk");
    const api = {
      editMessageText: vi.fn().mockResolvedValue(true),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 11 }),
      sendDocument: vi.fn(),
      deleteMessage: vi.fn().mockResolvedValue(true),
    };
    const transcribeSpy = vi.spyOn(
      await import("../../src/transcribe/audio-transcription.js"),
      "transcribeDownloadedMedia",
    );
    transcribeSpy.mockResolvedValue({ text: "first chunk second chunk" });

    await resumeInterruptedTranscriptions(api as never, { largeJobQueue: new FifoSlotQueue() });

    expect(api.sendMessage).toHaveBeenCalledWith(
      -100123,
      expect.stringContaining("meeting.mp3"),
      expect.objectContaining({
        message_thread_id: 555,
        reply_parameters: { message_id: 7 },
      }),
    );
    expect(api.editMessageText).toHaveBeenCalledWith(
      -100123,
      9,
      expect.stringContaining("Transcribing"),
      expect.objectContaining({ reply_markup: expect.any(Object) }),
    );
    expect(transcribeSpy.mock.calls[0]?.[3].completedChunks).toEqual({ 0: "first chunk" });
    transcribeSpy.mockRestore();
  });

  it.each(["missing source"] as const)("marks a %s as interrupted", async (kind) => {
    const { sourcePath } = await persistedJob(Date.now());
    if (kind === "missing source") await rm(sourcePath);
    const api = {
      editMessageText: vi.fn().mockResolvedValue(true),
      sendMessage: vi.fn(),
      sendDocument: vi.fn(),
      deleteMessage: vi.fn().mockResolvedValue(true),
    };

    await resumeInterruptedTranscriptions(api as never, { largeJobQueue: new FifoSlotQueue() });

    expect(api.editMessageText).toHaveBeenCalledWith(-100123, 9, t("transcribe.large_interrupted"));
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it("allows concurrent recovery passes to deliver a job only once", async () => {
    const { key } = await persistedJob();
    let unblock: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    const api = {
      editMessageText: vi.fn().mockResolvedValue(true),
      sendMessage: vi.fn(async () => {
        await gate;
        return { message_id: 11 };
      }),
      sendDocument: vi.fn(),
      deleteMessage: vi.fn().mockResolvedValue(true),
    };
    const transcribeSpy = vi.spyOn(
      await import("../../src/transcribe/audio-transcription.js"),
      "transcribeDownloadedMedia",
    );
    transcribeSpy.mockResolvedValue({ text: "transcript" });
    const first = resumeInterruptedTranscriptions(api as never, {
      largeJobQueue: new FifoSlotQueue(),
    });
    await vi.waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    const second = resumeInterruptedTranscriptions(api as never, {
      largeJobQueue: new FifoSlotQueue(),
    });
    await second;
    unblock();
    await first;

    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    expect(transcribeSpy).toHaveBeenCalledTimes(1);
    expect(
      await import("../../src/transcribe/job-store.js").then(({ tryReadTranscribeJob }) =>
        tryReadTranscribeJob(key),
      ),
    ).toMatchObject({ phase: "done" });
    transcribeSpy.mockRestore();
  });
});

describe("durable state for every MCP-downloaded job", () => {
  let home: string;
  let previousHome: string | undefined;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "transcribe-durable-test-"));
    previousHome = process.env.OPENCODE_TELEGRAM_HOME;
    process.env.OPENCODE_TELEGRAM_HOME = home;
    setRuntimeLocale("en");
    mocked.getSttSettings.mockReturnValue({ provider: "local", model: "small" });
  });

  afterEach(async () => {
    if (previousHome === undefined) delete process.env.OPENCODE_TELEGRAM_HOME;
    else process.env.OPENCODE_TELEGRAM_HOME = previousHome;
    await rm(home, { recursive: true, force: true });
  });

  function mcpAudioContext() {
    return createMediaContext({
      audio: {
        file_id: "mid-file",
        duration: 120,
        file_size: 77 * 1024 * 1024,
        file_name: "m.mp3",
      },
    });
  }

  async function readJobs(): Promise<TranscribeJob[]> {
    const { listTranscribeJobKeys, readTranscribeJob } =
      await import("../../src/transcribe/job-store.js");
    const keys = await listTranscribeJobKeys();
    return Promise.all(keys.map((key) => readTranscribeJob(key)));
  }

  it("writes a durable manifest with phase and fileId for a 77 MB MCP job without confirmation", async () => {
    const ctx = mcpAudioContext();
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mid-"));
    const mediaPath = join(directory, "m.mp3");
    await writeFile(mediaPath, "audio bytes");
    const seen: TranscribeJob[] = [];
    const downloadLargeMedia = vi.fn(async (_call, _entity, _id, consume) => {
      seen.push(...(await readJobs()));
      return consume(mediaPath);
    });

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      largeJobQueue: new FifoSlotQueue(),
      supportsLargeMedia: async () => true,
      downloadLargeMedia,
      discoverMediaAdapter: async () => ({ kind: "sync" as const }),
      readLargeMedia: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio: vi.fn().mockResolvedValue({ text: "ok" }),
    });

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ phase: "downloading", fileId: "mid-file" });
    await rm(directory, { recursive: true, force: true });
  });

  it("writes chunk files through the resumable chunked path for the non-confirmed MCP job", async () => {
    const ctx = mcpAudioContext();
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mid-chunks-"));
    const mediaPath = join(directory, "m.mp3");
    await writeFile(mediaPath, "audio bytes");
    const downloadLargeMedia = vi.fn(async (_call, _entity, _id, consume) => consume(mediaPath));
    const transcribeSpy = vi.spyOn(
      await import("../../src/transcribe/audio-transcription.js"),
      "transcribeDownloadedMedia",
    );
    let savedChunk = "";
    transcribeSpy.mockImplementation(async (_path, _name, _options, deps) => {
      await deps?.onChunkComplete?.(0, "chunk zero", 2);
      const { listTranscribeJobKeys: listKeys } = await import("../../src/transcribe/job-store.js");
      const [activeKey] = await listKeys();
      savedChunk = await readFile(
        join(home, "transcribe-jobs", activeKey ?? "", "chunk-0.txt"),
        "utf8",
      );
      return { text: "chunk zero" };
    });

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      largeJobQueue: new FifoSlotQueue(),
      supportsLargeMedia: async () => true,
      downloadLargeMedia,
      discoverMediaAdapter: async () => ({ kind: "sync" as const }),
      readLargeMedia: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio: vi.fn().mockResolvedValue({ text: "ok" }),
    });

    expect(savedChunk).toBe("chunk zero");
    transcribeSpy.mockRestore();
    await rm(directory, { recursive: true, force: true });
  });

  it("records failed phase and lastError in the manifest when the MCP job fails", async () => {
    const ctx = mcpAudioContext();
    const seen: TranscribeJob[] = [];
    const downloadLargeMedia = vi.fn(async () => {
      throw new McpDownloadTimeoutError();
    });
    const { listTranscribeJobKeys, readTranscribeJob } =
      await import("../../src/transcribe/job-store.js");

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      largeJobQueue: new FifoSlotQueue(),
      supportsLargeMedia: async () => true,
      downloadLargeMedia,
      discoverMediaAdapter: async () => ({ kind: "sync" as const }),
      readLargeMedia: vi.fn(),
      transcribeAudio: vi.fn(),
    });

    for (const key of await listTranscribeJobKeys()) seen.push(await readTranscribeJob(key));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ phase: "failed", lastError: "timeout" });
  });

  it("keeps Status and Retry buttons on the status message during a durable MCP job", async () => {
    const ctx = mcpAudioContext();
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mid-kbd-"));
    const mediaPath = join(directory, "m.mp3");
    await writeFile(mediaPath, "audio bytes");
    const downloadLargeMedia = vi.fn(async (_call, _entity, _id, consume) => consume(mediaPath));
    const transcribeAudio = vi.fn(async (_audio, _name, _options) => ({ text: "ok" }));

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      largeJobQueue: new FifoSlotQueue(),
      supportsLargeMedia: async () => true,
      downloadLargeMedia,
      discoverMediaAdapter: async () => ({ kind: "sync" as const }),
      readLargeMedia: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio,
    });

    const { listTranscribeJobKeys, tryReadTranscribeJob } =
      await import("../../src/transcribe/job-store.js");
    const [finishedKey] = await listTranscribeJobKeys();
    expect(finishedKey && (await tryReadTranscribeJob(finishedKey))?.phase).toBe("done");
    const creation = ctx.reply.mock.calls.find((call) => String(call[0]).startsWith("📝"));
    expect(creation?.[1]).toMatchObject({
      reply_markup: { inline_keyboard: [[expect.any(Object), expect.any(Object)]] },
    });
    await rm(directory, { recursive: true, force: true });
  });

  it("passes the Status and Retry keyboard on progress edits and clears it when the job finishes", async () => {
    const ctx = mcpAudioContext();
    const directory = await mkdtemp(join(tmpdir(), "transcribe-mid-progress-"));
    const mediaPath = join(directory, "m.mp3");
    await writeFile(mediaPath, "audio bytes");
    const downloadLargeMedia = vi.fn(async (_call, _entity, _id, consume) => consume(mediaPath));
    const transcribeSpy = vi.spyOn(
      await import("../../src/transcribe/audio-transcription.js"),
      "transcribeDownloadedMedia",
    );
    transcribeSpy.mockImplementation(async (_path, _name, _options, deps) => {
      deps?.onProgress?.(1, 2);
      return { text: "done" };
    });

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      largeJobQueue: new FifoSlotQueue(),
      supportsLargeMedia: async () => true,
      downloadLargeMedia,
      discoverMediaAdapter: async () => ({ kind: "sync" as const }),
      readLargeMedia: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio: vi.fn(),
    });

    const progressEdits = ctx.api.editMessageText.mock.calls.filter(
      (call) => String(call[2]).includes("1/2") || String(call[2]).includes("1 / 2"),
    );
    expect(progressEdits.length).toBeGreaterThan(0);
    for (const call of progressEdits) {
      expect(call[3]).toMatchObject({
        reply_markup: { inline_keyboard: [[expect.any(Object), expect.any(Object)]] },
      });
    }
    transcribeSpy.mockRestore();
    await rm(directory, { recursive: true, force: true });
  });

  it("does not restart a failed job silently on every bot start", async () => {
    const { key, sourcePath } = await persistedJobForRecovery({
      phase: "failed",
      lastError: "failed",
    });
    const api = {
      editMessageText: vi.fn().mockResolvedValue(true),
      sendMessage: vi.fn(),
      sendDocument: vi.fn(),
      deleteMessage: vi.fn().mockResolvedValue(true),
    };
    const transcribeSpy = vi.spyOn(
      await import("../../src/transcribe/audio-transcription.js"),
      "transcribeDownloadedMedia",
    );

    await resumeInterruptedTranscriptions(api as never, { largeJobQueue: new FifoSlotQueue() });

    expect(transcribeSpy).not.toHaveBeenCalled();
    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(api.editMessageText).toHaveBeenCalledWith(-100123, 9, t("transcribe.large_interrupted"));
    expect(await tryReadJob(key)).toBeDefined();
    expect(existsSync(sourcePath)).toBe(true);
    transcribeSpy.mockRestore();
  });

  it("edits the original status message on recovery and removes it on success", async () => {
    await persistedJobForRecovery();
    const api = {
      editMessageText: vi.fn().mockResolvedValue(true),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 11 }),
      sendDocument: vi.fn(),
      deleteMessage: vi.fn().mockResolvedValue(true),
    };
    const transcribeSpy = vi.spyOn(
      await import("../../src/transcribe/audio-transcription.js"),
      "transcribeDownloadedMedia",
    );
    transcribeSpy.mockResolvedValue({ text: "transcript" });

    await resumeInterruptedTranscriptions(api as never, { largeJobQueue: new FifoSlotQueue() });

    for (const call of api.editMessageText.mock.calls) expect(call[1]).toBe(9);
    expect(api.deleteMessage).toHaveBeenCalledWith(-100123, 9);
    transcribeSpy.mockRestore();
  });

  it("runs a resumed job through the large job queue and the STT queue observer", async () => {
    await persistedJobForRecovery();
    const queue = new FifoSlotQueue();
    const acquire = vi.spyOn(queue, "acquire");
    const api = {
      editMessageText: vi.fn().mockResolvedValue(true),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 11 }),
      sendDocument: vi.fn(),
      deleteMessage: vi.fn().mockResolvedValue(true),
    };
    const transcribeSpy = vi.spyOn(
      await import("../../src/transcribe/audio-transcription.js"),
      "transcribeDownloadedMedia",
    );
    transcribeSpy.mockResolvedValue({ text: "transcript" });

    await resumeInterruptedTranscriptions(api as never, { largeJobQueue: queue });

    expect(acquire).toHaveBeenCalledOnce();
    expect(transcribeSpy.mock.calls[0]?.[0]).toBeDefined();
    transcribeSpy.mockRestore();
  });

  it("logs a successful resume at info level", async () => {
    await persistedJobForRecovery();
    const { logger } = await import("../../src/utils/logger.js");
    const info = vi.spyOn(logger, "info");
    const api = {
      editMessageText: vi.fn().mockResolvedValue(true),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 11 }),
      sendDocument: vi.fn(),
      deleteMessage: vi.fn().mockResolvedValue(true),
    };
    const transcribeSpy = vi.spyOn(
      await import("../../src/transcribe/audio-transcription.js"),
      "transcribeDownloadedMedia",
    );
    transcribeSpy.mockResolvedValue({ text: "transcript" });

    await resumeInterruptedTranscriptions(api as never, { largeJobQueue: new FifoSlotQueue() });

    expect(info).toHaveBeenCalledWith(expect.stringContaining("Resumed durable transcription"));
    info.mockRestore();
    transcribeSpy.mockRestore();
  });

  async function tryReadJob(key: string) {
    const { tryReadTranscribeJob } = await import("../../src/transcribe/job-store.js");
    return tryReadTranscribeJob(key);
  }

  async function persistedJobForRecovery(extra: Partial<TranscribeJob> = {}) {
    const sourcePath = join(home, "recovery-audio.mp3");
    await writeFile(sourcePath, "verified source audio");
    const { createHash } = await import("node:crypto");
    const job: TranscribeJob = {
      chatId: -100123,
      threadId: 555,
      messageId: 7,
      statusMessageId: 9,
      originalFilename: "meeting.mp3",
      sourcePath,
      sourceSize: Buffer.byteLength("verified source audio"),
      sourceHash: createHash("sha256").update("verified source audio").digest("hex"),
      startedAt: Date.now(),
      fileId: "mid-file",
      ...extra,
    };
    const key = transcribeJobKey(job.chatId, job.messageId, "mid-file");
    await saveTranscribeJob(key, job);
    return { job, key, sourcePath };
  }
});

afterEach(() => {
  resetRuntimeLocale();
});
