import type { Context } from "grammy";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";
import { FifoSlotQueue } from "./job-queue.js";
import {
  acquireTranscribeJobClaim,
  hasActiveTranscribeJobClaim,
  listTranscribeJobKeys,
  MAX_RESUME_AGE_MS,
  releaseTranscribeJobClaim,
  removeTranscribeJob,
  sourceMatchesJob,
  tryReadTranscribeJob,
  type TranscribeJob,
  type TranscribeJobError,
} from "./job-store.js";
import { removePrivateTranscriptionCopy } from "./mcp-media.js";

export const TRANSCRIBE_JOB_CALLBACK_PREFIX = "tj:";

export type JobCallback = { readonly action: "s" | "r"; readonly id: string };

export type JobState = "running" | "failed" | "interrupted" | "done";

export type DescribedJob = {
  readonly state: JobState;
  readonly lastError?: TranscribeJobError;
  readonly startedAt?: number;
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

export async function describeTranscribeJob(key: string, now: number): Promise<DescribedJob> {
  const job = await tryReadTranscribeJob(key);
  if (!job) return { state: "done" };
  if (await hasActiveTranscribeJobClaim(key)) {
    return { state: "running", startedAt: job.startedAt };
  }
  if (job.phase === "failed") {
    return { state: "failed", startedAt: job.startedAt, ...(job.lastError ? { lastError: job.lastError } : {}) };
  }
  return {
    state: "interrupted",
    startedAt: job.startedAt,
    ...(job.lastError ? { lastError: job.lastError } : {}),
  };
}

async function answer(ctx: Context, text: string): Promise<void> {
  await ctx.answerCallbackQuery({ text, show_alert: true }).catch((error: unknown) => {
    logger.debug("[Transcribe] Could not answer job callback", error);
  });
}

async function showStatus(ctx: Context, key: string): Promise<void> {
  const described = await describeTranscribeJob(key, Date.now());
  const elapsedSeconds = described.startedAt
    ? Math.max(0, Math.floor((Date.now() - described.startedAt) / 1000))
    : 0;
  await answer(
    ctx,
    t("transcribe.job.status", {
      state: t(`transcribe.job.state.${described.state}`),
      minutes: Math.floor(elapsedSeconds / 60),
      seconds: elapsedSeconds % 60,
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
    if (Date.now() - job.startedAt > MAX_RESUME_AGE_MS) {
      await removePrivateTranscriptionCopy(job.sourcePath).catch((error: unknown) => {
        logger.warn("[Transcribe] Could not clean up expired job copy", error);
      });
      await removeTranscribeJob(key);
      await answer(ctx, t("transcribe.job.expired"));
      return;
    }
    if (!(await sourceMatchesJob(job))) {
      await answer(ctx, t("transcribe.job.source_missing"));
      return;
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
