import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FifoSlotQueue } from "../../src/transcribe/job-queue.js";
import {
  handleTranscribeMedia,
  resumeInterruptedTranscriptions,
  resumeTranscriptionJob,
} from "../../src/transcribe/handler.js";
import { handleJobCallback } from "../../src/transcribe/job-status.js";
import {
  hasActiveTranscribeJobClaim,
  listTranscribeJobKeys,
  loadChunkTexts,
  readTranscribeJob,
  saveChunkText,
  saveTranscribeJob,
  transcribeJobCallbackId,
  transcribeJobKey,
  tryReadTranscribeJob,
  type TranscribeJob,
} from "../../src/transcribe/job-store.js";
import { t } from "../../src/i18n/index.js";

const CHAT_ID = -100123;
const THREAD_ID = 555;
const MESSAGE_ID = 7;
const STATUS_ID = 9;
const FILE_ID = "voice-file-id";
const KEY = transcribeJobKey(CHAT_ID, MESSAGE_ID, FILE_ID);
const CALLBACK_ID = transcribeJobCallbackId(KEY);

let home: string;
let previousHome: string | undefined;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "transcribe-botapi-test-"));
  previousHome = process.env.OPENCODE_TELEGRAM_HOME;
  process.env.OPENCODE_TELEGRAM_HOME = home;
});

afterEach(async () => {
  if (previousHome === undefined) delete process.env.OPENCODE_TELEGRAM_HOME;
  else process.env.OPENCODE_TELEGRAM_HOME = previousHome;
  await rm(home, { recursive: true, force: true });
});

function buttonData(options: unknown): string[] {
  const markup = (options as { reply_markup?: { inline_keyboard: { callback_data?: string }[][] } })
    .reply_markup;
  return (markup?.inline_keyboard ?? []).flat().map((button) => button.callback_data ?? "");
}

function voiceContext(): Context {
  return {
    message: {
      message_id: MESSAGE_ID,
      message_thread_id: THREAD_ID,
      chat: { id: CHAT_ID },
      voice: { file_id: FILE_ID, duration: 3, file_size: 1024 },
    },
    chat: { id: CHAT_ID },
    reply: vi.fn().mockResolvedValue({ message_id: STATUS_ID }),
    replyWithDocument: vi.fn().mockResolvedValue({ message_id: 10 }),
    api: {
      getFile: vi.fn().mockResolvedValue({ file_path: "voice/file.oga" }),
      deleteMessage: vi.fn().mockResolvedValue(true),
      editMessageText: vi.fn().mockResolvedValue(true),
    },
  } as unknown as Context;
}

function callbackContext(
  data: string,
  getFile = vi.fn().mockResolvedValue({ file_path: "voice/file.oga" }),
): Context {
  return {
    from: { id: 42 },
    callbackQuery: {
      data,
      message: { message_id: STATUS_ID, message_thread_id: THREAD_ID, chat: { id: CHAT_ID } },
    },
    answerCallbackQuery: vi.fn().mockResolvedValue(true),
    api: {
      getFile,
      editMessageText: vi.fn().mockResolvedValue(true),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 11 }),
      deleteMessage: vi.fn().mockResolvedValue(true),
      sendDocument: vi.fn(),
    },
  } as unknown as Context;
}

async function persistBotApiJob(overrides: Partial<TranscribeJob> = {}): Promise<TranscribeJob> {
  const job: TranscribeJob = {
    chatId: CHAT_ID,
    threadId: THREAD_ID,
    messageId: MESSAGE_ID,
    statusMessageId: STATUS_ID,
    originalFilename: "voice.ogg",
    sourcePath: "",
    sourceSize: 0,
    sourceHash: "",
    startedAt: Date.now(),
    fileId: FILE_ID,
    source: "botapi",
    phase: "transcribing",
    durationSeconds: 3,
    ...overrides,
  };
  await saveTranscribeJob(KEY, job);
  return job;
}

describe("Bot API (<= 20 MB) transcription jobs", () => {
  it("writes a downloading manifest and then a transcribing one, holding the claim throughout", async () => {
    const phases: string[] = [];
    let claimedDuringTranscribe = false;
    const downloadFile = vi.fn(async () => {
      phases.push((await readTranscribeJob(KEY)).phase ?? "none");
      return Buffer.from("audio");
    });
    const transcribeAudio = vi.fn(async () => {
      phases.push((await readTranscribeJob(KEY)).phase ?? "none");
      claimedDuringTranscribe = await hasActiveTranscribeJobClaim(KEY);
      return { text: "hello" };
    });

    await handleTranscribeMedia(voiceContext(), {
      isSttConfigured: () => true,
      downloadFile,
      transcribeAudio,
    });

    expect(phases).toEqual(["downloading", "transcribing"]);
    expect(claimedDuringTranscribe).toBe(true);
    expect(await hasActiveTranscribeJobClaim(KEY)).toBe(false);
  });

  it("keeps Status and Retry on the status message and on the final transcript, and stores the text as chunk 0", async () => {
    const ctx = voiceContext();

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadFile: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio: vi.fn().mockResolvedValue({ text: "hello" }),
    });

    const creation = vi.mocked(ctx.reply).mock.calls[0];
    expect(buttonData(creation?.[1])).toEqual(
      expect.arrayContaining([`tj:s:${CALLBACK_ID}`, `tj:r:${CALLBACK_ID}`]),
    );
    const final = vi.mocked(ctx.reply).mock.calls.at(-1);
    const finalButtons = buttonData(final?.[1]);
    expect(finalButtons).toEqual(
      expect.arrayContaining([`tj:s:${CALLBACK_ID}`, `tj:r:${CALLBACK_ID}`]),
    );
    expect(finalButtons.some((data) => data.startsWith("tr:sum:"))).toBe(true);
    await expect(loadChunkTexts(KEY)).resolves.toEqual({ 0: "hello" });
    await expect(readTranscribeJob(KEY)).resolves.toMatchObject({
      phase: "done",
      source: "botapi",
      chunkTotal: 1,
    });
  });

  it("marks a failed small job as failed and keeps Retry on the error message", async () => {
    const ctx = voiceContext();

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      downloadFile: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio: vi.fn().mockRejectedValue(new Error("boom")),
    });

    const lastEdit = vi.mocked(ctx.api.editMessageText).mock.calls.at(-1);
    expect(buttonData(lastEdit?.[3])).toEqual(expect.arrayContaining([`tj:r:${CALLBACK_ID}`]));
    await expect(readTranscribeJob(KEY)).resolves.toMatchObject({
      phase: "failed",
      lastError: "failed",
    });
  });

  it("re-delivers a finished small job from its chunk on Retry without fetching or transcribing", async () => {
    await persistBotApiJob({ phase: "done", chunkTotal: 1, chars: 5, finishedAt: Date.now() });
    await saveChunkText(KEY, 0, "hello");
    const ctx = callbackContext(`tj:r:${CALLBACK_ID}`);
    const transcribeAudio = vi.fn();

    expect(
      await handleJobCallback(ctx, {
        resume: (api, key, job) =>
          resumeTranscriptionJob(api, key, job, {
            largeJobQueue: new FifoSlotQueue(),
            transcribeAudio,
          }),
      }),
    ).toBe(true);

    expect(ctx.api.getFile).not.toHaveBeenCalled();
    expect(transcribeAudio).not.toHaveBeenCalled();
    expect(ctx.api.sendMessage).toHaveBeenCalledWith(
      CHAT_ID,
      expect.stringContaining("hello"),
      expect.anything(),
    );
  });

  it("answers the resend-the-file popup when an unfinished small job cannot be fetched again", async () => {
    await persistBotApiJob();
    const ctx = callbackContext(
      `tj:r:${CALLBACK_ID}`,
      vi.fn().mockRejectedValue(new Error("file is too big")),
    );
    const resume = vi.fn();

    expect(await handleJobCallback(ctx, { resume })).toBe(true);

    expect(resume).not.toHaveBeenCalled();
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ text: t("transcribe.job.source_missing") }),
    );
    expect(await hasActiveTranscribeJobClaim(KEY)).toBe(false);
  });

  it("re-fetches an unfinished small job by its file id on Retry and runs the shared resume", async () => {
    const job = await persistBotApiJob();
    const ctx = callbackContext(`tj:r:${CALLBACK_ID}`);
    const resume = vi.fn().mockResolvedValue(undefined);

    expect(await handleJobCallback(ctx, { resume })).toBe(true);

    expect(ctx.api.getFile).toHaveBeenCalledWith(FILE_ID);
    expect(resume).toHaveBeenCalledWith(ctx.api, KEY, expect.objectContaining(job), {});
  });

  it("re-fetches by file id, transcribes once with the saved duration and delivers with the keyboard", async () => {
    await persistBotApiJob();
    const api = callbackContext("").api;
    const downloadFile = vi.fn().mockResolvedValue(Buffer.from("audio"));
    const transcribeAudio = vi.fn().mockResolvedValue({ text: "resumed text" });

    await resumeTranscriptionJob(api, KEY, await readTranscribeJob(KEY), {
      largeJobQueue: new FifoSlotQueue(),
      downloadFile,
      transcribeAudio,
    });

    expect(api.getFile).toHaveBeenCalledWith(FILE_ID);
    expect(downloadFile).toHaveBeenCalledWith(
      expect.stringContaining("voice/file.oga"),
      0,
      expect.any(Number),
    );
    expect(transcribeAudio).toHaveBeenCalledWith(expect.any(Buffer), "voice.ogg", {
      durationSeconds: 3,
      timeoutMs: expect.any(Number),
    });
    const [, text, options] = vi.mocked(api.sendMessage).mock.calls[0] as unknown as [
      number,
      string,
      unknown,
    ];
    expect(text).toContain("resumed text");
    expect(buttonData(options)).toEqual(expect.arrayContaining([`tj:s:${CALLBACK_ID}`]));
    await expect(readTranscribeJob(KEY)).resolves.toMatchObject({ phase: "done" });
    await expect(loadChunkTexts(KEY)).resolves.toEqual({ 0: "resumed text" });
  });

  it("startup recovery resumes an unfinished small job instead of marking it interrupted", async () => {
    await persistBotApiJob({ phase: "downloading" });
    const api = callbackContext("").api;
    const transcribeAudio = vi.fn().mockResolvedValue({ text: "after restart" });

    await resumeInterruptedTranscriptions(api, {
      largeJobQueue: new FifoSlotQueue(),
      downloadFile: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio,
    } as never);

    expect(api.editMessageText).not.toHaveBeenCalledWith(
      CHAT_ID,
      STATUS_ID,
      t("transcribe.large_interrupted"),
    );
    expect(api.sendMessage).toHaveBeenCalledWith(
      CHAT_ID,
      expect.stringContaining("after restart"),
      expect.anything(),
    );
  });

  it("a failed Retry edits the status with a localized error and keeps the Retry keyboard", async () => {
    const job = await persistBotApiJob();
    const api = callbackContext("").api;

    await expect(
      resumeTranscriptionJob(api, KEY, job, {
        largeJobQueue: new FifoSlotQueue(),
        downloadFile: vi.fn().mockRejectedValue(new Error("network down")),
        transcribeAudio: vi.fn(),
      }),
    ).rejects.toThrow("network down");

    const lastEdit = vi.mocked(api.editMessageText).mock.calls.at(-1);
    expect(lastEdit?.[2]).toContain("voice.ogg");
    expect(buttonData(lastEdit?.[3])).toEqual(expect.arrayContaining([`tj:r:${CALLBACK_ID}`]));
    await expect(readTranscribeJob(KEY)).resolves.toMatchObject({ phase: "failed" });
  });
});

describe("MCP job claim", () => {
  it("holds the job claim while a non-confirmed MCP download is transcribed", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-claim-"));
    const mediaPath = join(directory, "m.mp3");
    await writeFile(mediaPath, "audio bytes");
    const ctx = {
      message: {
        message_id: MESSAGE_ID,
        message_thread_id: THREAD_ID,
        chat: { id: CHAT_ID },
        audio: {
          file_id: "mid-file",
          duration: 120,
          file_size: 77 * 1024 * 1024,
          file_name: "m.mp3",
        },
      },
      chat: { id: CHAT_ID },
      reply: vi.fn().mockResolvedValue({ message_id: STATUS_ID }),
      api: {
        getFile: vi.fn(),
        deleteMessage: vi.fn().mockResolvedValue(true),
        editMessageText: vi.fn().mockResolvedValue(true),
      },
    } as unknown as Context;
    let claimed = false;
    const transcribeAudio = vi.fn(async () => {
      claimed = await hasActiveTranscribeJobClaim(
        transcribeJobKey(CHAT_ID, MESSAGE_ID, "mid-file"),
      );
      return { text: "ok" };
    });

    await handleTranscribeMedia(ctx, {
      isSttConfigured: () => true,
      largeJobQueue: new FifoSlotQueue(),
      supportsLargeMedia: async () => true,
      downloadLargeMedia: vi.fn(async (_call, _entity, _id, consume) => consume(mediaPath)),
      discoverMediaAdapter: async () => ({ kind: "sync" as const }),
      readLargeMedia: vi.fn().mockResolvedValue(Buffer.from("audio")),
      transcribeAudio,
    });

    expect(claimed).toBe(true);
    await rm(directory, { recursive: true, force: true });
  });
});
