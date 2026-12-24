import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { Context } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { transcribeDownloadedMedia } from "../../src/transcribe/audio-transcription.js";
import { FifoSlotQueue } from "../../src/transcribe/job-queue.js";
import {
  resumeInterruptedTranscriptions,
  resumeTranscriptionJob,
} from "../../src/transcribe/handler.js";
import {
  loadChunkTexts,
  readTranscribeJob,
  saveChunkText,
  saveTranscribeJob,
  transcribeJobCallbackId,
  transcribeJobKey,
  type TranscribeJob,
} from "../../src/transcribe/job-store.js";

vi.mock("../../src/transcribe/audio-transcription.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/transcribe/audio-transcription.js")>()),
  transcribeDownloadedMedia: vi.fn(),
}));

const CHAT_ID = -100123;
const THREAD_ID = 555;
const MESSAGE_ID = 7;
const STATUS_ID = 9;
const FILE_ID = "stable-file-id";
const SOURCE_BYTES = "verified source audio";
const DAY_MS = 24 * 60 * 60 * 1000;

let home: string;
let previousHome: string | undefined;
let sourcePath: string;
let key: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "transcribe-resume-test-"));
  previousHome = process.env.OPENCODE_TELEGRAM_HOME;
  process.env.OPENCODE_TELEGRAM_HOME = home;
  sourcePath = join(home, "private-audio.mp3");
  await writeFile(sourcePath, SOURCE_BYTES);
  key = transcribeJobKey(CHAT_ID, MESSAGE_ID, FILE_ID);
  vi.mocked(transcribeDownloadedMedia).mockReset();
});

afterEach(async () => {
  if (previousHome === undefined) delete process.env.OPENCODE_TELEGRAM_HOME;
  else process.env.OPENCODE_TELEGRAM_HOME = previousHome;
  await rm(home, { recursive: true, force: true });
});

function makeApi() {
  return {
    editMessageText: vi.fn().mockResolvedValue(true),
    sendMessage: vi.fn().mockResolvedValue({ message_id: 11 }),
    sendDocument: vi.fn().mockResolvedValue({ message_id: 12 }),
    deleteMessage: vi.fn().mockResolvedValue(true),
  };
}

function asApi(api: ReturnType<typeof makeApi>): Context["api"] {
  return api as unknown as Context["api"];
}

async function persistJob(overrides: Partial<TranscribeJob> = {}): Promise<TranscribeJob> {
  const job: TranscribeJob = {
    chatId: CHAT_ID,
    threadId: THREAD_ID,
    messageId: MESSAGE_ID,
    statusMessageId: STATUS_ID,
    originalFilename: "meeting.mp3",
    sourcePath,
    sourceSize: Buffer.byteLength(SOURCE_BYTES),
    sourceHash: createHash("sha256").update(SOURCE_BYTES).digest("hex"),
    startedAt: Date.now(),
    fileId: FILE_ID,
    phase: "transcribing",
    ...overrides,
  };
  await saveTranscribeJob(key, job);
  return job;
}

function buttonData(options: unknown): string[] {
  const markup = (options as { reply_markup?: { inline_keyboard: { callback_data?: string }[][] } })
    .reply_markup;
  return (markup?.inline_keyboard ?? []).flat().map((button) => button.callback_data ?? "");
}

function resumeDeps(extra: Record<string, unknown> = {}) {
  return {
    largeJobQueue: new FifoSlotQueue(),
    transcribeAudio: vi.fn(),
    mcpTelegramUrl: "http://127.0.0.1:1/mcp",
    discoverMediaAdapter: vi.fn().mockResolvedValue({ kind: "sync" }),
    mcpCallTool: vi.fn(),
    ...extra,
  } as never;
}

describe("durable job resume", () => {
  it("re-delivers a done job from its chunk files with no STT or download and keeps Status and Retry on the message", async () => {
    const job = await persistJob({
      phase: "done",
      chunkTotal: 2,
      chars: 11,
      finishedAt: Date.now(),
    });
    await saveChunkText(key, 0, "hello");
    await saveChunkText(key, 1, "world");
    const api = makeApi();
    const downloadLargeMedia = vi.fn();

    await resumeTranscriptionJob(asApi(api), key, job, resumeDeps({ downloadLargeMedia }));

    expect(downloadLargeMedia).not.toHaveBeenCalled();
    expect(transcribeDownloadedMedia).not.toHaveBeenCalled();
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    const [, text, options] = api.sendMessage.mock.calls[0] as [number, string, unknown];
    expect(text).toContain("hello world");
    const id = transcribeJobCallbackId(key);
    expect(buttonData(options)).toEqual(expect.arrayContaining([`tj:s:${id}`, `tj:r:${id}`]));
    await expect(readTranscribeJob(key)).resolves.toMatchObject({ phase: "done" });
  });

  it("Retry for a done job with a missing chunk re-downloads the source by fileId instead of failing", async () => {
    const job = await persistJob({
      phase: "done",
      chunkTotal: 2,
      chars: 5,
      finishedAt: Date.now(),
    });
    await saveChunkText(key, 0, "hello");
    await rm(sourcePath);
    const downloadLargeMedia = vi.fn().mockRejectedValue(new Error("stop"));

    await expect(
      resumeTranscriptionJob(asApi(makeApi()), key, job, resumeDeps({ downloadLargeMedia })),
    ).rejects.toThrow("stop");

    expect(downloadLargeMedia).toHaveBeenCalledWith(
      expect.any(Function),
      String(CHAT_ID),
      MESSAGE_ID,
      expect.any(Function),
      expect.objectContaining({ downloadRoot: expect.any(String) }),
      expect.anything(),
    );
    expect(transcribeDownloadedMedia).not.toHaveBeenCalled();
  });

  it("Retry with a missing source of an interrupted job re-downloads it through MCP", async () => {
    const job = await persistJob();
    await rm(sourcePath);
    const downloadLargeMedia = vi.fn().mockRejectedValue(new Error("stop"));

    await expect(
      resumeTranscriptionJob(asApi(makeApi()), key, job, resumeDeps({ downloadLargeMedia })),
    ).rejects.toThrow("stop");

    expect(downloadLargeMedia).toHaveBeenCalledTimes(1);
    expect(downloadLargeMedia.mock.calls[0]?.[1]).toBe(String(CHAT_ID));
    expect(downloadLargeMedia.mock.calls[0]?.[2]).toBe(MESSAGE_ID);
  });

  it("a finished job is stored as done with its chunk and keeps Status and Retry on the final message", async () => {
    const job = await persistJob();
    vi.mocked(transcribeDownloadedMedia).mockResolvedValue({ text: "hello world" } as never);
    const api = makeApi();

    await resumeTranscriptionJob(asApi(api), key, job, resumeDeps());

    expect(api.deleteMessage).toHaveBeenCalledWith(CHAT_ID, STATUS_ID);
    const [, , options] = api.sendMessage.mock.calls[0] as [number, string, unknown];
    expect(buttonData(options)).toEqual(
      expect.arrayContaining([`tj:s:${transcribeJobCallbackId(key)}`]),
    );
    const done = await readTranscribeJob(key);
    expect(done).toMatchObject({ phase: "done", chars: 11 });
    expect(typeof done.finishedAt).toBe("number");
    await expect(loadChunkTexts(key)).resolves.toEqual({ 0: "hello world" });
  });

  it("startup recovery resumes a job older than 24 hours instead of marking it expired", async () => {
    await persistJob({ startedAt: Date.now() - 30 * DAY_MS });
    vi.mocked(transcribeDownloadedMedia).mockResolvedValue({ text: "old but resumed" } as never);
    const api = makeApi();

    await resumeInterruptedTranscriptions(asApi(api), resumeDeps());

    expect(api.sendMessage).toHaveBeenCalledWith(
      CHAT_ID,
      expect.stringContaining("old but resumed"),
      expect.anything(),
    );
  });

  it("startup recovery does not re-send a done job on every restart", async () => {
    await persistJob({ phase: "done", chunkTotal: 1, chars: 5, finishedAt: Date.now() });
    await saveChunkText(key, 0, "hello");
    const api = makeApi();

    await resumeInterruptedTranscriptions(asApi(api), resumeDeps());

    expect(api.sendMessage).not.toHaveBeenCalled();
  });
});
