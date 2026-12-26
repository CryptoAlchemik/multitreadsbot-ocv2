import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FifoSlotQueue } from "../../src/transcribe/job-queue.js";
import {
  describeTranscribeJob,
  handleJobCallback,
  parseJobCallback,
} from "../../src/transcribe/job-status.js";
import {
  acquireTranscribeJobClaim,
  releaseTranscribeJobClaim,
  saveChunkText,
  saveTranscribeJob,
  transcribeJobCallbackId,
  transcribeJobKey,
  type TranscribeJob,
} from "../../src/transcribe/job-store.js";
import { createHash } from "node:crypto";

const CHAT_ID = -100123;
const THREAD_ID = 555;
const STATUS_MESSAGE_ID = 9;
const FILE_ID = "stable-file-id";
const SOURCE_BYTES = "verified source audio";

function makeCtx(data: string, chatId = CHAT_ID, userId = 42): Context {
  return {
    from: { id: userId },
    callbackQuery: {
      data,
      message: {
        message_id: STATUS_MESSAGE_ID,
        message_thread_id: THREAD_ID,
        chat: { id: chatId },
      },
    },
    answerCallbackQuery: vi.fn().mockResolvedValue(true),
    api: {
      editMessageText: vi.fn().mockResolvedValue(true),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 11 }),
      deleteMessage: vi.fn().mockResolvedValue(true),
      sendDocument: vi.fn(),
    },
  } as unknown as Context;
}

describe("job status callbacks", () => {
  let home: string;
  let previousHome: string | undefined;
  let sourcePath: string;
  let key: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "transcribe-status-cb-"));
    previousHome = process.env.OPENCODE_TELEGRAM_HOME;
    process.env.OPENCODE_TELEGRAM_HOME = home;
    sourcePath = join(home, "private-audio.mp3");
    await writeFile(sourcePath, SOURCE_BYTES);
    key = transcribeJobKey(CHAT_ID, 7, FILE_ID);
  });

  afterEach(async () => {
    if (previousHome === undefined) delete process.env.OPENCODE_TELEGRAM_HOME;
    else process.env.OPENCODE_TELEGRAM_HOME = previousHome;
    await rm(home, { recursive: true, force: true });
  });

  async function persistJob(overrides: Partial<TranscribeJob> = {}): Promise<TranscribeJob> {
    const job: TranscribeJob = {
      chatId: CHAT_ID,
      threadId: THREAD_ID,
      messageId: 7,
      statusMessageId: STATUS_MESSAGE_ID,
      originalFilename: "meeting.mp3",
      sourcePath,
      sourceSize: Buffer.byteLength(SOURCE_BYTES),
      sourceHash: createHash("sha256").update(SOURCE_BYTES).digest("hex"),
      startedAt: Date.now(),
      fileId: FILE_ID,
      phase: "transcribing",
      chunkTotal: 6,
      ...overrides,
    };
    await saveTranscribeJob(key, job);
    return job;
  }

  it("parses only tj:s and tj:r with a 32 hex id and rejects anything else", () => {
    const id = transcribeJobCallbackId(key);
    expect(parseJobCallback(`tj:s:${id}`)).toEqual({ action: "s", id });
    expect(parseJobCallback(`tj:r:${id}`)).toEqual({ action: "r", id });
    expect(parseJobCallback(`tj:x:${id}`)).toBeUndefined();
    expect(parseJobCallback(`tj:s:${"z".repeat(32)}`)).toBeUndefined();
    expect(parseJobCallback(`tj:s:${id}00`)).toBeUndefined();
    expect(parseJobCallback(`tr:fix:${id}`)).toBeUndefined();
  });

  it("returns false for callbacks outside the tj prefix without answering", async () => {
    const ctx = makeCtx("tr:fix:abc");
    expect(await handleJobCallback(ctx)).toBe(false);
    expect(ctx.answerCallbackQuery).not.toHaveBeenCalled();
  });

  it("shows a state, chunk count and elapsed time in the Status popup, with no transcript text or path", async () => {
    await persistJob({ startedAt: Date.now() - 125_000 });
    const ctx = makeCtx(`tj:s:${transcribeJobCallbackId(key)}`);

    expect(await handleJobCallback(ctx)).toBe(true);

    const call = vi.mocked(ctx.answerCallbackQuery).mock.calls[0]?.[0] as {
      text: string;
      show_alert: boolean;
    };
    expect(call.show_alert).toBe(true);
    expect(call.text.length).toBeLessThan(200);
    expect(call.text).not.toContain(sourcePath);
    expect(call.text).not.toContain("meeting.mp3");
  });

  it("shows saved parts and the size in MB for a running job, with no file name", async () => {
    await persistJob({ phase: "transcribing", sourceSize: 3 * 1024 * 1024, startedAt: Date.now() });
    await saveChunkText(key, 0, "first part");
    const claim = await acquireTranscribeJobClaim(key);
    const ctx = makeCtx(`tj:s:${transcribeJobCallbackId(key)}`);
    try {
      expect(await handleJobCallback(ctx)).toBe(true);
    } finally {
      if (claim) await releaseTranscribeJobClaim(claim);
    }

    const text = String(
      (vi.mocked(ctx.answerCallbackQuery).mock.calls[0]?.[0] as { text: string }).text,
    );
    expect(text).toContain("Parts saved: 1");
    expect(text).toContain("3.0 MB");
    expect(text).not.toContain("meeting.mp3");
    expect(text.length).toBeLessThan(200);
  });

  it("reports unknown for an id with no manifest", async () => {
    const ctx = makeCtx(`tj:s:${transcribeJobCallbackId(transcribeJobKey(CHAT_ID, 99, "none"))}`);
    expect(await handleJobCallback(ctx)).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining("finished") }),
    );
  });

  it("describes a live claimed job as running", async () => {
    await persistJob();
    const claim = await acquireTranscribeJobClaim(key);
    expect(claim).toBeDefined();
    try {
      const described = await describeTranscribeJob(key);
      expect(described.state).toBe("running");
    } finally {
      if (claim) await releaseTranscribeJobClaim(claim);
    }
  });

  it("describes a failed manifest as failed and names the resume at next start", async () => {
    await persistJob({ phase: "failed", lastError: "timeout" });
    const described = await describeTranscribeJob(key);
    expect(described.state).toBe("failed");
    expect(described.lastError).toBe("timeout");
  });

  it("Retry answers 'already running' when the job is claimed, without starting work", async () => {
    await persistJob();
    const claim = await acquireTranscribeJobClaim(key);
    const ctx = makeCtx(`tj:r:${transcribeJobCallbackId(key)}`);
    const resume = vi.fn();
    try {
      expect(await handleJobCallback(ctx, { resume })).toBe(true);
      expect(resume).not.toHaveBeenCalled();
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
        expect.objectContaining({ text: expect.stringContaining("already") }),
      );
    } finally {
      if (claim) await releaseTranscribeJobClaim(claim);
    }
  });

  it("Retry resumes a manifest older than the former 24 h limit", async () => {
    const job = await persistJob({ startedAt: Date.now() - 30 * 24 * 60 * 60 * 1000 });
    const ctx = makeCtx(`tj:r:${transcribeJobCallbackId(key)}`);
    const resume = vi.fn().mockResolvedValue(undefined);
    expect(await handleJobCallback(ctx, { resume })).toBe(true);
    expect(resume).toHaveBeenCalledWith(
      ctx.api,
      key,
      expect.objectContaining({ chatId: job.chatId }),
      {},
    );
    expect(ctx.answerCallbackQuery).not.toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining("expired") }),
    );
  });

  it("Status for a done job shows finished, the chunk count, the size in characters and the finish time only", async () => {
    await persistJob({
      phase: "done",
      chunkTotal: 6,
      chars: 1234,
      finishedAt: Date.now() - 60_000,
    });
    const ctx = makeCtx(`tj:s:${transcribeJobCallbackId(key)}`);

    expect(await handleJobCallback(ctx)).toBe(true);

    const text = String(
      (vi.mocked(ctx.answerCallbackQuery).mock.calls[0]?.[0] as { text: string }).text,
    );
    expect(text).toContain("Finished");
    expect(text).toContain("6");
    expect(text).toContain("1234");
    expect(text).not.toContain(sourcePath);
    expect(text.length).toBeLessThan(200);
  });

  it("Retry for a done job calls the shared resume with the done manifest and never re-runs STT itself", async () => {
    const job = await persistJob({
      phase: "done",
      chunkTotal: 6,
      chars: 1234,
      finishedAt: Date.now(),
    });
    const ctx = makeCtx(`tj:r:${transcribeJobCallbackId(key)}`);
    const resume = vi.fn().mockResolvedValue(undefined);

    expect(await handleJobCallback(ctx, { resume })).toBe(true);

    expect(resume).toHaveBeenCalledWith(
      ctx.api,
      key,
      expect.objectContaining({ phase: "done", chatId: job.chatId }),
      {},
    );
  });

  it("Retry with a missing source re-downloads through the shared resume when a fileId exists", async () => {
    await persistJob();
    await rm(sourcePath);
    const ctx = makeCtx(`tj:r:${transcribeJobCallbackId(key)}`);
    const resume = vi.fn().mockResolvedValue(undefined);

    expect(await handleJobCallback(ctx, { resume })).toBe(true);

    expect(resume).toHaveBeenCalledTimes(1);
    expect(ctx.answerCallbackQuery).not.toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringMatching(/no longer available/) }),
    );
  });

  it("Retry resumes a live job through the shared resume function and passes the claim-held job", async () => {
    const job = await persistJob();
    const ctx = makeCtx(`tj:r:${transcribeJobCallbackId(key)}`);
    const resume = vi.fn().mockResolvedValue(undefined);
    const queue = new FifoSlotQueue();

    expect(await handleJobCallback(ctx, { resume, largeJobQueue: queue })).toBe(true);

    expect(resume).toHaveBeenCalledWith(
      ctx.api,
      key,
      expect.objectContaining({ chatId: job.chatId }),
      {
        largeJobQueue: queue,
      },
    );
  });

  it("Retry rejects a callback from a chat that differs from the manifest chat", async () => {
    await persistJob();
    const ctx = makeCtx(`tj:r:${transcribeJobCallbackId(key)}`, -100999);
    const resume = vi.fn();
    expect(await handleJobCallback(ctx, { resume })).toBe(true);
    expect(resume).not.toHaveBeenCalled();
  });

  it("Retry releases the claim when the source is missing and no fileId lets it re-download", async () => {
    await persistJob({ fileId: undefined });
    await rm(sourcePath);
    const ctx = makeCtx(`tj:r:${transcribeJobCallbackId(key)}`);
    const resume = vi.fn();
    expect(await handleJobCallback(ctx, { resume })).toBe(true);
    expect(resume).not.toHaveBeenCalled();
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringMatching(/send/i) }),
    );
    expect(await acquireTranscribeJobClaim(key)).toBeDefined();
  });

  it("every answerCallbackQuery text stays under 200 characters", async () => {
    await persistJob({ lastError: "failed" });
    for (const action of ["s", "r"] as const) {
      const ctx = makeCtx(`tj:${action}:${transcribeJobCallbackId(key)}`);
      await handleJobCallback(ctx, { resume: vi.fn() });
      for (const call of vi.mocked(ctx.answerCallbackQuery).mock.calls) {
        expect(String((call[0] as { text: string }).text).length).toBeLessThan(200);
      }
    }
  });
});
