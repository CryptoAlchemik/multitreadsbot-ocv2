import type { Context } from "grammy";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";
import { FifoSlotQueue } from "./job-queue.js";
import {
  acquireTranscribeJobClaim,
  hasActiveTranscribeJobClaim,
  listTranscribeJobKeys,
  loadChunkTexts,
  releaseTranscribeJobClaim,
  sourceMatchesJob,
  tryReadTranscribeJob,
  type TranscribeJob,
  type TranscribeJobError,
} from "./job-store.js";

export const TRANSCRIBE_JOB_CALLBACK_PREFIX = "tj:";

export type JobCallback = { readonly action: "s" | "r"; readonly id: string };

export type JobState = "running" | "failed" | "interrupted" | "done";

export type DescribedJob = {
  readonly state: JobState;
  readonly lastError?: TranscribeJobError;
  readonly startedAt?: number;
  readonly chunkTotal?: number;
  readonly chars?: number;
  readonly finishedAt?: number;
  readonly savedParts?: number;
  readonly sizeBytes?: number;
};

export type JobStatusDeps = {
  readonly resume?: (
    api: Context["api"],
    key: string,
    job: TranscribeJob,
    deps: { readonly largeJobQueue?: FifoSlotQueue },
  ) => Promise<void>;
  readonly largeJobQueue?: FifoSlotQueue;
  readonly runInBackground?: boolean;
};

const CALLBACK_ID_PATTERN = /^[0-9a-f]{32}$/;

export function parseJobCallback(data: string): JobCallback | undefined {
  if (!data.startsWith(TRANSCRIBE_JOB_CALLBACK_PREFIX)) return undefined;
  const match = /^tj:([sr]):([0-9a-f]{32})$/.exec(data);
  if (!match || !CALLBACK_ID_PATTERN.test(match[2] ?? "")) return undefined;
  return { action: match[1] === "s" ? "s" : "r", id: match[2] ?? "" };
}

async function findJobKey(id: string): Promise<string | undefined> {
  const matches = (await listTranscribeJobKeys()).filter((key) => key.startsWith(id));
  return matches.length === 1 ? matches[0] : undefined;
}

export async function describeTranscribeJob(key: string): Promise<DescribedJob> {
  const job = await tryReadTranscribeJob(key);
  if (!job) return { state: "done" };
  if (job.phase === "done") {
    return {
      state: "done",
      ...(job.chunkTotal === undefined ? {} : { chunkTotal: job.chunkTotal }),
      ...(job.chars === undefined ? {} : { chars: job.chars }),
      ...(job.finishedAt === undefined ? {} : { finishedAt: job.finishedAt }),
    };
  }
  const progress = {
    savedParts: Object.keys(await loadChunkTexts(key)).length,
    sizeBytes: job.sourceSize,
  };
  if (await hasActiveTranscribeJobClaim(key)) {
    return { state: "running", startedAt: job.startedAt, ...progress };
  }
  if (job.phase === "failed") {
    return {
      state: "failed",
      startedAt: job.startedAt,
      ...progress,
      ...(job.lastError ? { lastError: job.lastError } : {}),
    };
  }
  return {
    state: "interrupted",
    startedAt: job.startedAt,
    ...progress,
    ...(job.lastError ? { lastError: job.lastError } : {}),
  };
}

async function answer(ctx: Context, text: string): Promise<void> {
  await ctx.answerCallbackQuery({ text, show_alert: true }).catch((error: unknown) => {
    logger.debug("[Transcribe] Could not answer job callback", error);
  });
}

async function showStatus(ctx: Context, key: string): Promise<void> {
  const described = await describeTranscribeJob(key);
  if (described.state === "done" && described.finishedAt !== undefined) {
    await answer(
      ctx,
      t("transcribe.job.status_done", {
        chunks: described.chunkTotal ?? 1,
        chars: described.chars ?? 0,
        finished: new Date(described.finishedAt).toISOString().replace("T", " ").slice(0, 16),
      }),
    );
    return;
  }
  const elapsedSeconds = described.startedAt
    ? Math.max(0, Math.floor((Date.now() - described.startedAt) / 1000))
    : 0;
  await answer(
    ctx,
    t("transcribe.job.status", {
      state: t(`transcribe.job.state.${described.state}`),
      minutes: Math.floor(elapsedSeconds / 60),
      seconds: elapsedSeconds % 60,
      parts: described.savedParts ?? 0,
      size: ((described.sizeBytes ?? 0) / (1024 * 1024)).toFixed(1), // limits-ok: bytes-to-MB display conversion, not a limit
    }),
  );
}

async function retryJob(ctx: Context, key: string, deps: JobStatusDeps): Promise<void> {
  const job = await tryReadTranscribeJob(key);
  if (!job) {
    await answer(ctx, t("transcribe.job.unknown"));
    return;
  }
  const callbackChatId = ctx.callbackQuery?.message?.chat.id;
  if (callbackChatId !== job.chatId) {
    await answer(ctx, t("transcribe.job.unknown"));
    return;
  }
  const claim = await acquireTranscribeJobClaim(key);
  if (!claim) {
    await answer(ctx, t("transcribe.job.already_running"));
    return;
  }
  try {
    if (job.phase !== "done" && job.fileId === undefined && !(await sourceMatchesJob(job))) {
      await answer(ctx, t("transcribe.job.source_missing"));
      return;
    }
    if (job.phase !== "done" && job.source === "botapi" && job.fileId !== undefined) {
      const fetchable = await ctx.api.getFile(job.fileId).then(
        () => true,
        () => false,
      );
      if (!fetchable) {
        await answer(ctx, t("transcribe.job.source_missing"));
        return;
      }
    }
    await answer(ctx, t("transcribe.job.retry_started"));
    await deps.resume?.(ctx.api, key, job, {
      ...(deps.largeJobQueue ? { largeJobQueue: deps.largeJobQueue } : {}),
    });
  } catch (error) {
    logger.warn("[Transcribe] Retry of durable job failed", error);
  } finally {
    await releaseTranscribeJobClaim(claim).catch((error: unknown) => {
      logger.warn("[Transcribe] Could not release retry claim", error);
    });
  }
}

/** Handles tj: callbacks (Status and Retry on a durable job status). Returns false for other data. */
export async function handleJobCallback(ctx: Context, deps: JobStatusDeps = {}): Promise<boolean> {
  const parsed = parseJobCallback(ctx.callbackQuery?.data ?? "");
  if (!parsed) return false;
  const key = await findJobKey(parsed.id);
  if (!key) {
    await answer(ctx, t("transcribe.job.unknown"));
    return true;
  }
  if (parsed.action === "s") {
    await showStatus(ctx, key);
    return true;
  }
  if (deps.runInBackground) {
    void retryJob(ctx, key, deps).catch((error: unknown) => {
      logger.error("[Transcribe] Background job retry failed", error);
    });
  } else {
    await retryJob(ctx, key, deps);
  }
  return true;
}
