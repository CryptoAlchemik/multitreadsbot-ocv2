import { InlineKeyboard, InputFile, type Context } from "grammy";
import { config } from "../config.js";
import { downloadTelegramFileByUrl, MediaTooLargeError } from "../bot/utils/telegram-download.js";
import { MAX_FILE_SIZE_BYTES } from "../bot/utils/file-download.js";
import {
  SttModelNotInstalledError,
  computeSttTimeoutMs,
  isSttConfigured,
  transcribeAudio,
  type SttResult,
  type TranscribeAudioOptions,
} from "../stt/client.js";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";
import { sttUserMessage } from "../stt/service-user-message.js";
import { withSttQueueObserver } from "../stt/queue-observer.js";
import { FifoSlotQueue } from "./job-queue.js";
import { saveTranscript } from "./token-store.js";
import {
  ConfirmedLargeMediaUnsupportedError,
  downloadLargeMediaWithMcp,
  McpDownloadTimeoutError,
  McpMediaServerError,
  MAX_MCP_MEDIA_BYTES,
  MAX_CONFIRMED_MCP_MEDIA_BYTES,
  removeDeliveredOriginal,
  removePrivateTranscriptionCopy,
  type MediaDownloadAdapter,
} from "./mcp-media.js";
import {
  callMcpTelegramMediaTool,
  discoverMediaDownloadAdapterFromEndpoint,
  supportsConfirmedLargeMedia,
} from "./mcp-client.js";
import { transcribeDownloadedMedia } from "./audio-transcription.js";
import { mergeAudioChunkTranscripts } from "./audio-chunk-transcription.js";
import { getMessageMediaInput, getTranscribeMediaInput } from "./media-input.js";
import type { Message } from "grammy/types";
import { LargeMediaConfirmationStore } from "./confirmation-store.js";
import { getRuntimePaths } from "../runtime/paths.js";
import { basename, join } from "node:path";
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import {
  acquireTranscribeJobClaim,
  hasActiveTranscribeJobClaim,
  removeTranscribeJob,
  releaseTranscribeJobClaim,
} from "./job-store.js";
import type {
  TranscribeJob,
  TranscribeJobClaim,
  TranscribeJobError,
  TranscribeJobSource,
} from "./job-store.js";
import {
  loadChunkTexts,
  orderedChunkTexts,
  readTranscribeJob,
  tryReadTranscribeJob,
  saveChunkText,
  saveTranscribeJob,
  sourceMatchesJob,
  transcribeJobCallbackId,
  transcribeJobKey,
  listTranscribeJobKeys,
} from "./job-store.js";

export const TRANSCRIBE_CALLBACK_PREFIX = "tr:";
export const TRANSCRIBE_JOB_CALLBACK_PREFIX = "tj:";
const TRANSCRIBE_ACTION = { FIX: "fix", SUMMARY: "sum" } as const;
const MAX_INLINE_TRANSCRIPT_LENGTH = 4000;
const LARGE_CONFIRMATION_PREFIX = "tl:";
const TRANSCRIBE_MEDIA_LIMITS = {
  BASELINE: MAX_MCP_MEDIA_BYTES,
  CONFIRMED: MAX_CONFIRMED_MCP_MEDIA_BYTES,
} as const;
const confirmationStore = createConfirmationStore();
confirmationStore.failInterruptedClaims(Date.now());
let supportsLargeMediaUntil = 0;

/** One shared FIFO for large (MCP-downloaded) jobs; the whisper service has its own FIFO shared with the public API. */
const largeJobQueue = new FifoSlotQueue();

/** Edits one status message to show queue position or progress; edits are de-duplicated and best effort. */
export function buildTranscribeJobKeyboard(key: string): InlineKeyboard {
  const id = transcribeJobCallbackId(key);
  return new InlineKeyboard()
    .text(t("transcribe.job.button.status"), `${TRANSCRIBE_JOB_CALLBACK_PREFIX}s:${id}`)
    .text(t("transcribe.job.button.retry"), `${TRANSCRIBE_JOB_CALLBACK_PREFIX}r:${id}`);
}

/** Edits one status message to show queue position or progress; edits are de-duplicated and best effort. */
function createStatusUpdater(
  api: Context["api"],
  chatId: number | undefined,
  messageId: number | undefined,
  filename: string,
  jobKey?: string,
) {
  let shown = `${t("transcribe.processing")} ${filename}`;
  const replyMarkup = jobKey === undefined ? undefined : buildTranscribeJobKeyboard(jobKey);
  const show = (text: string): void => {
    if (text === shown || chatId === undefined || messageId === undefined) return;
    shown = text;
    const request =
      replyMarkup === undefined
        ? api.editMessageText(chatId, messageId, text)
        : api.editMessageText(chatId, messageId, text, { reply_markup: replyMarkup });
    void request.catch((error: unknown) => {
      logger.debug("[Transcribe] Could not update status message", error);
    });
  };
  return {
    queued: (position: number, total: number) =>
      show(t("transcribe.queued", { position, total, filename })),
    processing: () => show(`${t("transcribe.processing")} ${filename}`),
    progress: (completed: number, total: number) =>
      show(t("transcribe.chunk_progress", { completed, total, filename })),
  };
}

function safeFilename(filename: string): string {
  return basename(filename).replace(/[^\w.-]/g, "_") || "media";
}

function createConfirmationStore(): LargeMediaConfirmationStore {
  return new LargeMediaConfirmationStore(
    join(getRuntimePaths().appHome, "large-media-confirmations.sqlite"),
  );
}

export interface TranscribeDeps {
  isSttConfigured?: () => boolean;
  transcribeAudio?: (
    audioBuffer: Buffer,
    filename: string,
    options?: TranscribeAudioOptions,
  ) => Promise<SttResult>;
  downloadFile?: (fileUrl: string, redirectDepth?: number, maxBytes?: number) => Promise<Buffer>;
  mcpCallTool?: Parameters<typeof downloadLargeMediaWithMcp>[0];
  discoverMediaAdapter?: (endpoint: string, downloadRoot?: string) => Promise<MediaDownloadAdapter>;
  readLargeMedia?: (path: string) => Promise<Buffer>;
  downloadLargeMedia?: typeof downloadLargeMediaWithMcp;
  extractAudio?: (source: string, destination: string) => Promise<void>;
  mcpDownloadRoot?: string;
  mcpTelegramUrl?: string;
  runOneShot?: (prompt: string, scopeKey: string) => Promise<string>;
  readonly supportsLargeMedia?: () => Promise<boolean>;
  readonly confirmationStore?: LargeMediaConfirmationStore;
  readonly probeAudioDuration?: (path: string) => Promise<number>;
  readonly extractAudioSegment?: (
    source: string,
    destination: string,
    start: number,
    duration: number,
    maxBytes: number,
  ) => Promise<void>;
  readonly largeMediaConcurrency?: { readonly acquire: () => (() => void) | undefined };
  readonly largeJobQueue?: FifoSlotQueue;
  /** Run a confirmed large transcription detached so the update loop is not blocked while it waits in the queue. */
  readonly runInBackground?: boolean;
  /** /trans: transcribe this message (the replied-to media) instead of ctx.message; no confirmation flow, no fix/summary buttons. */
  readonly sourceMessage?: Message;
}

export { getTranscribeMediaInput, isTranscribableDocument } from "./media-input.js";

function getReplyTarget(ctx: Context): {
  readonly threadId?: number;
  readonly replyToMessageId?: number;
} {
  const message = ctx.message ?? ctx.callbackQuery?.message;
  const source = ctx.message ?? ctx.callbackQuery?.message?.reply_to_message ?? message;
  return { threadId: message?.message_thread_id, replyToMessageId: source?.message_id };
}

export function buildTranscriptKeyboard(
  text: string,
  filename = "transcript",
  jobKey?: string,
): InlineKeyboard {
  const token = saveTranscript(text, filename);
  const keyboard = new InlineKeyboard()
    .text(
      t("transcribe.button.fix"),
      `${TRANSCRIBE_CALLBACK_PREFIX}${TRANSCRIBE_ACTION.FIX}:${token}`,
    )
    .text(
      t("transcribe.button.summary"),
      `${TRANSCRIBE_CALLBACK_PREFIX}${TRANSCRIBE_ACTION.SUMMARY}:${token}`,
    );
  if (jobKey === undefined) return keyboard;
  const id = transcribeJobCallbackId(jobKey);
  return keyboard
    .row()
    .text(t("transcribe.job.button.status"), `${TRANSCRIBE_JOB_CALLBACK_PREFIX}s:${id}`)
    .text(t("transcribe.job.button.retry"), `${TRANSCRIBE_JOB_CALLBACK_PREFIX}r:${id}`);
}

/** Replies in the same topic: inline text, or a document if the text is too long. A durable job's buttons go on the final message. */
export async function sendTranscriptReply(
  ctx: Context,
  text: string,
  filename = "transcript",
  withButtons = true,
  jobKey?: string,
): Promise<void> {
  const { threadId, replyToMessageId } = getReplyTarget(ctx);
  const replyParameters = replyToMessageId ? { message_id: replyToMessageId } : undefined;
  const keyboard = withButtons ? buildTranscriptKeyboard(text, filename, jobKey) : undefined;
  const transcript = `${filename}\n\n${text}`;

  if (transcript.length <= MAX_INLINE_TRANSCRIPT_LENGTH) {
    await ctx.reply(transcript, {
      message_thread_id: threadId,
      reply_parameters: replyParameters,
      reply_markup: keyboard,
    });
    return;
  }

  await ctx.replyWithDocument(new InputFile(Buffer.from(transcript, "utf8"), `${filename}.txt`), {
    message_thread_id: threadId,
    reply_parameters: replyParameters,
    reply_markup: keyboard,
  });
}

/** Transcribes a media message from the transcription topic and posts the result. */
export async function handleTranscribeMedia(
  ctx: Context,
  deps: TranscribeDeps = {},
): Promise<void> {
  const sttConfigured = deps.isSttConfigured ?? isSttConfigured;
  const transcribe = deps.transcribeAudio ?? transcribeAudio;
  const download = deps.downloadFile ?? downloadTelegramFileByUrl;
  const confirmations = deps.confirmationStore ?? confirmationStore;

  const input = deps.sourceMessage
    ? getMessageMediaInput(deps.sourceMessage)
    : getTranscribeMediaInput(ctx);
  if (!input) {
    await ctx.reply(t("transcribe.only_files"));
    return;
  }
  const mediaMessageId = deps.sourceMessage?.message_id ?? ctx.message?.message_id ?? 0;

  const useMcpDownload =
    input.fileSizeBytes === undefined || input.fileSizeBytes > MAX_FILE_SIZE_BYTES;
  const requiresConfirmation =
    input.fileSizeBytes === undefined || input.fileSizeBytes > TRANSCRIBE_MEDIA_LIMITS.BASELINE;
  const exceedsMediaLimit =
    input.fileSizeBytes !== undefined && input.fileSizeBytes > TRANSCRIBE_MEDIA_LIMITS.CONFIRMED;

  if (!sttConfigured()) {
    await ctx.reply(t("stt.not_configured"));
    return;
  }
  if (useMcpDownload && (!ctx.chat || !ctx.message)) {
    await ctx.reply(t("transcribe.only_files"));
    return;
  }
  if (exceedsMediaLimit) {
    await ctx.reply(t("transcribe.large_too_large"));
    return;
  }
  if (requiresConfirmation && deps.sourceMessage) {
    await ctx.reply(t("trans.too_large"));
    return;
  }
  if (requiresConfirmation) {
    if (!ctx.chat || !ctx.message) {
      await ctx.reply(t("transcribe.only_files"));
      return;
    }
    try {
      const supportsLargeMedia =
        deps.supportsLargeMedia ??
        (async () => {
          if (Date.now() >= supportsLargeMediaUntil) {
            const supported = await supportsConfirmedLargeMedia(
              deps.mcpTelegramUrl ?? config.transcribe.mcpTelegramUrl,
              deps.mcpDownloadRoot ?? config.transcribe.mcpDownloadRoot,
            );
            supportsLargeMediaUntil = supported ? Date.now() + 60_000 : 0;
            return supported;
          }
          return true;
        });
      if (!(await supportsLargeMedia())) {
        await ctx.reply(t("transcribe.large_unsupported"));
        return;
      }
    } catch (error) {
      logger.warn("[Transcribe] Could not discover large-media MCP support", error);
      await ctx.reply(t("transcribe.large_unsupported"));
      return;
    }
    try {
      const record = confirmations.createPending({
        chatId: ctx.chat.id,
        ...(ctx.message.message_thread_id === undefined
          ? {}
          : { threadId: ctx.message.message_thread_id }),
        messageId: ctx.message.message_id,
        fileId: input.fileId,
        filename: input.filename,
        declaredSizeBytes: input.fileSizeBytes ?? 0,
        now: Date.now(),
      });
      const keyboard = new InlineKeyboard().text(
        t("transcribe.large_confirm_button"),
        `${LARGE_CONFIRMATION_PREFIX}${record.token}`,
      );
      let prompt: Awaited<ReturnType<Context["reply"]>>;
      try {
        prompt = await ctx.reply(
          t("transcribe.large_confirm", {
            filename: safeFilename(input.filename),
            size: Math.ceil((input.fileSizeBytes ?? 0) / (1024 * 1024)),
          }),
          {
            message_thread_id: ctx.message.message_thread_id,
            reply_parameters: { message_id: ctx.message.message_id },
            reply_markup: keyboard,
          },
        );
      } catch (error) {
        confirmations.rejectIfPending(record.token);
        throw error;
      }
      try {
        confirmations.bindPromptMessage(record.token, prompt.message_id);
      } catch (error) {
        confirmations.rejectIfPending(record.token);
        try {
          await ctx.api.deleteMessage(ctx.chat.id, prompt.message_id);
        } catch (deleteError) {
          logger.warn(
            "[Transcribe] Could not remove unbound large-media confirmation prompt",
            deleteError,
          );
          try {
            await ctx.api.editMessageReplyMarkup(ctx.chat.id, prompt.message_id, {
              reply_markup: undefined,
            });
          } catch (editError) {
            logger.warn(
              "[Transcribe] Could not disable unbound large-media confirmation prompt",
              editError,
            );
          }
        }
        throw error;
      }
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "Too many large media confirmations are pending"
      ) {
        await ctx.reply(t("transcribe.large_busy"));
        return;
      }
      throw error;
    }
    return;
  }
  const isLargeJob = useMcpDownload && !requiresConfirmation;
  const injectedSlot =
    isLargeJob && deps.largeMediaConcurrency ? deps.largeMediaConcurrency.acquire() : undefined;
  if (isLargeJob && deps.largeMediaConcurrency && !injectedSlot) {
    await ctx.reply(
      t("transcribe.error", { error: "Too many large transcriptions are already running" }),
    );
    return;
  }
  const { threadId, replyToMessageId } = getReplyTarget(ctx);
  const replyParameters = replyToMessageId ? { message_id: replyToMessageId } : undefined;

  let statusMessage: { readonly message_id: number } | undefined;
  let transcriptionComplete = false;
  let releaseLargeMediaSlot = injectedSlot;
  let originalPath: string | undefined;
  let copyPath: string | undefined;
  const mcpDownloadRoot = deps.mcpDownloadRoot ?? config.transcribe.mcpDownloadRoot;
  let durableJob: DurableJob | undefined;
  let jobClaim: TranscribeJobClaim | undefined;
  const chunkProgress: ChunkProgress = {};
  try {
    const durableKey = ctx.chat
      ? transcribeJobKey(ctx.chat.id, mediaMessageId, input.fileId)
      : undefined;
    if (durableKey !== undefined) {
      jobClaim = await acquireTranscribeJobClaim(durableKey);
      if (!jobClaim) {
        await ctx.reply(t("transcribe.job.already_running"), {
          message_thread_id: threadId,
          reply_parameters: replyParameters,
        });
        return;
      }
    }
    const creationOptions = {
      message_thread_id: threadId,
      reply_parameters: replyParameters,
    };
    statusMessage = await ctx.reply(
      `${t("transcribe.processing")} ${input.filename}`,
      durableKey === undefined
        ? creationOptions
        : { ...creationOptions, reply_markup: buildTranscribeJobKeyboard(durableKey) },
    );
    if (durableKey !== undefined && ctx.chat && statusMessage) {
      durableJob = {
        key: durableKey,
        chatId: ctx.chat.id,
        ...(threadId === undefined ? {} : { threadId }),
        messageId: mediaMessageId,
        statusMessageId: statusMessage.message_id,
        filename: input.filename,
        fileId: input.fileId,
        source: useMcpDownload ? "mcp" : "botapi",
        sizeBytes: input.fileSizeBytes ?? 0,
        ...(input.durationSeconds === undefined ? {} : { durationSeconds: input.durationSeconds }),
      };
    }
    const status = createStatusUpdater(
      ctx.api,
      ctx.chat?.id,
      statusMessage?.message_id,
      input.filename,
      durableKey,
    );
    if (isLargeJob && !deps.largeMediaConcurrency) {
      releaseLargeMediaSlot = await (deps.largeJobQueue ?? largeJobQueue).acquire(status.queued);
      status.processing();
    }
    const options = {
      durationSeconds: input.durationSeconds,
      timeoutMs: computeSttTimeoutMs(input.durationSeconds),
    };
    const result = await withSttQueueObserver(
      (queue) =>
        queue.state === "queued" ? status.queued(queue.position, queue.total) : status.processing(),
      async (): Promise<SttResult> => {
        if (useMcpDownload) {
          const endpoint = deps.mcpTelegramUrl ?? config.transcribe.mcpTelegramUrl;
          const selectedAdapter = await (
            deps.discoverMediaAdapter ?? discoverMediaDownloadAdapterFromEndpoint
          )(endpoint, mcpDownloadRoot);
          if (durableJob) await saveDownloadingJob(durableJob);
          return (deps.downloadLargeMedia ?? downloadLargeMediaWithMcp)(
            deps.mcpCallTool ??
              ((request, callOptions) => callMcpTelegramMediaTool(request, endpoint, callOptions)),
            String(ctx.chat?.id ?? ""),
            mediaMessageId,
            async (path) => {
              copyPath = path;
              const job = durableJob;
              if (job) {
                await saveTranscribingJob(job, path, originalPath ?? path).catch(
                  (error: unknown) => {
                    logger.warn(
                      "[Transcribe] Could not record durable source; job is not resumable",
                      error,
                    );
                  },
                );
              }
              return transcribeDownloadedMedia(path, input.filename, options, {
                transcribeAudio: transcribe,
                extractAudio: deps.extractAudio,
                readAudio: deps.readLargeMedia,
                onProgress: trackProgress(chunkProgress, status.progress),
                ...(job
                  ? {
                      completedChunks: await loadChunkTexts(job.key),
                      onChunkComplete: chunkSaver(job.key, chunkProgress),
                    }
                  : {}),
              });
            },
            {
              downloadRoot: mcpDownloadRoot,
              maxMediaBytes: TRANSCRIBE_MEDIA_LIMITS.BASELINE,
              expectedBytes: input.fileSizeBytes,
              onOriginalPath: (path) => {
                originalPath = path;
              },
              preservePrivateCopy: () => durableJob !== undefined,
            },
            selectedAdapter,
          );
        }
        if (durableJob) await saveDownloadingJob(durableJob);
        const buffer = await downloadBotApiFile(ctx.api, input.fileId, download);
        if (durableJob) await saveBotApiTranscribingJob(durableJob);
        return transcribe(buffer, input.filename, options);
      },
    );
    const text = result.text.trim();
    transcriptionComplete = true;
    if (!text) {
      if (statusMessage && ctx.chat) {
        await ctx.api.deleteMessage(ctx.chat.id, statusMessage.message_id).catch(() => {});
        statusMessage = undefined;
      }
      await ctx.reply(`${input.filename}\n\n${t("transcribe.empty_result")}`, {
        message_thread_id: threadId,
        reply_parameters: replyParameters,
      });
      if (originalPath) await removeDeliveredOriginal(originalPath, mcpDownloadRoot);
      if (durableJob) await finishDurableJob(durableJob.key);
      return;
    }

    if (statusMessage)
      await ctx.api.deleteMessage(ctx.chat!.id, statusMessage.message_id).catch(() => {});
    await sendTranscriptReply(ctx, text, input.filename, true, durableJob?.key);
    if (originalPath) await removeDeliveredOriginal(originalPath, mcpDownloadRoot);
    if (copyPath) await removePrivateTranscriptionCopy(copyPath);
    if (durableJob) await markJobDone(durableJob.key, text, chunkProgress.total);
  } catch (err) {
    if (transcriptionComplete) throw err;
    if (durableJob) await markJobFailed(durableJob.key, err);
    if (err instanceof SttModelNotInstalledError) {
      logger.warn(`[Transcribe] STT model not installed: ${err.model}`);
      const message = t("stt.model.not_installed_for_transcribe", {
        model: err.model,
        installed: err.installed?.join(", ") || t("stt.model.installed_unknown"),
      });
      if (statusMessage && ctx.chat) {
        try {
          await ctx.api.editMessageText(ctx.chat.id, statusMessage.message_id, message);
          return;
        } catch (editError) {
          logger.warn(
            "[Transcribe] Could not edit status with model error; sending fallback reply",
            editError,
          );
        }
      }
      await ctx.reply(message, { message_thread_id: threadId, reply_parameters: replyParameters });
      return;
    }
    logger.error("[Transcribe] Failed to transcribe media:", err);
    const typedMediaError = err instanceof McpMediaServerError || err instanceof MediaTooLargeError;
    const safeError =
      sttUserMessage(err) ??
      (err instanceof McpDownloadTimeoutError ? t("transcribe.download_timeout") : null) ??
      (typedMediaError ? err.message : null);
    const userMessage = safeError
      ? `${safeError.startsWith("🔴") ? safeError : t("transcribe.error", { error: `${input.filename} — ${safeError}` })}`
      : t("transcribe.error", {
          error: `${input.filename} — Transcription failed. Check the bot logs for details.`,
        });
    if (statusMessage && ctx.chat) {
      try {
        if (durableJob?.source === "botapi") {
          await ctx.api.editMessageText(ctx.chat.id, statusMessage.message_id, userMessage, {
            reply_markup: buildTranscribeJobKeyboard(durableJob.key),
          });
        } else {
          await ctx.api.editMessageText(ctx.chat.id, statusMessage.message_id, userMessage);
        }
        return;
      } catch (editError) {
        logger.warn(
          "[Transcribe] Could not edit status with transcription error; sending fallback reply",
          editError,
        );
      }
    }
    await ctx.reply(userMessage, {
      message_thread_id: threadId,
      reply_parameters: replyParameters,
    });
  } finally {
    releaseLargeMediaSlot?.();
    if (jobClaim) {
      await releaseTranscribeJobClaim(jobClaim).catch((error: unknown) => {
        logger.warn("[Transcribe] Could not release job claim", error);
      });
    }
  }
}

type DurableJob = {
  readonly key: string;
  readonly chatId: number;
  readonly threadId?: number;
  readonly messageId: number;
  readonly statusMessageId: number;
  readonly filename: string;
  readonly fileId: string;
  readonly source: TranscribeJobSource;
  readonly sizeBytes: number;
  readonly durationSeconds?: number;
};

type FileDownloader = NonNullable<TranscribeDeps["downloadFile"]>;

function durableManifestBase(job: DurableJob) {
  return {
    chatId: job.chatId,
    ...(job.threadId === undefined ? {} : { threadId: job.threadId }),
    messageId: job.messageId,
    statusMessageId: job.statusMessageId,
    originalFilename: job.filename,
    startedAt: Date.now(),
    fileId: job.fileId,
    source: job.source,
    ...(job.durationSeconds === undefined ? {} : { durationSeconds: job.durationSeconds }),
  };
}

/** Writes the early `downloading` manifest, so a restart during download is visible and resumable. */
async function saveDownloadingJob(job: DurableJob): Promise<void> {
  await saveTranscribeJob(job.key, {
    ...durableManifestBase(job),
    sourcePath: "",
    sourceSize: job.sizeBytes,
    sourceHash: "",
    phase: "downloading",
  });
}

/** A Bot API file is not kept privately, so its `transcribing` manifest has no source; the file id re-fetches it. */
async function saveBotApiTranscribingJob(job: DurableJob): Promise<void> {
  await saveTranscribeJob(job.key, {
    ...durableManifestBase(job),
    sourcePath: "",
    sourceSize: job.sizeBytes,
    sourceHash: "",
    phase: "transcribing",
  });
}

async function downloadBotApiFile(
  api: Context["api"],
  fileId: string,
  download: FileDownloader,
): Promise<Buffer> {
  const file = await api.getFile(fileId);
  if (!file.file_path) throw new Error("File path not available from Telegram");
  const fileUrl = `https://api.telegram.org/file/bot${config.telegram.token}/${file.file_path}`;
  const buffer = await download(fileUrl, 0, MAX_FILE_SIZE_BYTES);
  if (buffer.byteLength > TRANSCRIBE_MEDIA_LIMITS.CONFIRMED)
    throw new MediaTooLargeError(TRANSCRIBE_MEDIA_LIMITS.CONFIRMED);
  return buffer;
}

/** Removes a finished durable job's manifest, chunks and private copy once its transcript is delivered. */
async function finishDurableJob(key: string): Promise<void> {
  const job = await tryReadTranscribeJob(key).catch(() => undefined);
  if (job?.sourcePath) await removePrivateTranscriptionCopy(job.sourcePath).catch(() => {});
  await removeTranscribeJob(key).catch((error: unknown) => {
    logger.warn("[Transcribe] Could not remove finished transcription job", error);
  });
}

type ChunkProgress = { total?: number };

function chunkSaver(key: string, progress: ChunkProgress) {
  return async (index: number, text: string, total: number): Promise<void> => {
    progress.total = total;
    await saveChunkText(key, index, text);
  };
}

function trackProgress(
  progress: ChunkProgress,
  onProgress: (completed: number, total: number) => void,
): (completed: number, total: number) => void {
  return (completed, total) => {
    progress.total = total;
    onProgress(completed, total);
  };
}

/** Keeps a finished job as `done` (manifest, chunk files, counts) so Status and Retry keep working. Chunk 0 holds a single-pass transcript. */
async function markJobDone(key: string, text: string, chunkTotal?: number): Promise<void> {
  const job = await tryReadTranscribeJob(key).catch(() => undefined);
  if (!job) return;
  if (chunkTotal === undefined) await saveChunkText(key, 0, text);
  await removePrivateTranscriptionCopy(job.sourcePath).catch(() => {});
  await saveTranscribeJob(key, {
    ...job,
    phase: "done",
    chunkTotal: chunkTotal ?? 1,
    finishedAt: Date.now(),
    chars: text.length,
  }).catch((error: unknown) => {
    logger.warn("[Transcribe] Could not record finished transcription job", error);
  });
}

/** Records the verified source and moves the job to `transcribing`; chunks are then saved as they finish. */
async function saveTranscribingJob(
  job: DurableJob,
  path: string,
  sourcePath: string,
): Promise<void> {
  const info = await stat(path);
  const sourceHash = createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
  await saveTranscribeJob(job.key, {
    ...durableManifestBase(job),
    sourcePath,
    sourceSize: info.size,
    sourceHash,
    phase: "transcribing",
  });
}

async function markJobFailed(key: string, error: unknown): Promise<void> {
  const job = await tryReadTranscribeJob(key).catch(() => undefined);
  if (!job) return;
  const lastError: TranscribeJobError =
    error instanceof McpDownloadTimeoutError
      ? "timeout"
      : error instanceof ConfirmedLargeMediaUnsupportedError
        ? "unsupported"
        : "failed";
  await saveTranscribeJob(key, { ...job, phase: "failed", lastError }).catch(
    (saveError: unknown) => {
      logger.warn("[Transcribe] Could not record failed transcription job", saveError);
    },
  );
}

export async function handleLargeMediaConfirmation(
  ctx: Context,
  deps: TranscribeDeps = {},
): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data?.startsWith(LARGE_CONFIRMATION_PREFIX)) return false;
  const token = data.slice(LARGE_CONFIRMATION_PREFIX.length);
  const message = ctx.callbackQuery?.message;
  if (!message) {
    await ctx.answerCallbackQuery({ text: t("transcribe.expired") });
    return true;
  }
  const threadId = "message_thread_id" in message ? message.message_thread_id : undefined;
  const callbackChatId = message.chat.id;
  const confirmations = deps.confirmationStore ?? confirmationStore;
  let claim: ReturnType<LargeMediaConfirmationStore["claim"]>;
  try {
    claim = confirmations.claim(
      token,
      {
        chatId: callbackChatId,
        ...(threadId === undefined ? {} : { threadId }),
        messageId: message.message_id,
      },
      Date.now(),
    );
  } catch (error) {
    logger.error("[Transcribe] Could not claim large-media confirmation", error);
    try {
      await ctx.answerCallbackQuery({ text: t("transcribe.large_already") });
    } catch (answerError) {
      logger.debug("[Transcribe] Could not acknowledge large-media confirmation", answerError);
    }
    return true;
  }
  if (claim !== "claimed") {
    if (claim === "already-claimed-or-terminal" && confirmations.get(token)?.state === "failed") {
      try {
        await ctx.editMessageReplyMarkup({ reply_markup: undefined });
        await ctx.editMessageText(t("transcribe.large_interrupted"));
      } catch (error) {
        logger.debug("[Transcribe] Could not update interrupted large-media prompt", error);
      }
    }
    await ctx.answerCallbackQuery({
      text: claim === "expired" ? t("transcribe.expired") : t("transcribe.large_already"),
    });
    return true;
  }
  const confirmedRecord = confirmations.get(token);
  const releaseSlot = deps.largeMediaConcurrency ? deps.largeMediaConcurrency.acquire() : () => {};
  if (!releaseSlot) {
    try {
      confirmations.markTerminal(token, "failed", Date.now());
    } catch (error) {
      logger.error("[Transcribe] Could not persist failed large-media confirmation", error);
    }
    await ctx.answerCallbackQuery({ text: t("transcribe.large_busy") });
    return true;
  }
  const record = confirmedRecord;
  if (!record) {
    await ctx.answerCallbackQuery({ text: t("transcribe.expired") });
    confirmations.markTerminal(token, "failed", Date.now());
    releaseSlot();
    return true;
  }
  try {
    if (!(deps.isSttConfigured ?? isSttConfigured)()) throw new Error("STT is not configured");
    const supportsLargeMedia =
      deps.supportsLargeMedia ??
      (async () =>
        supportsConfirmedLargeMedia(
          deps.mcpTelegramUrl ?? config.transcribe.mcpTelegramUrl,
          deps.mcpDownloadRoot ?? config.transcribe.mcpDownloadRoot,
        ));
    if (!(await supportsLargeMedia()))
      throw new Error("MCP Telegram does not advertise 1 GiB confirmed-media support");
  } catch (error) {
    try {
      confirmations.markTerminal(token, "failed", Date.now());
    } catch (storeError) {
      logger.error("[Transcribe] Could not persist failed large-media confirmation", storeError);
    } finally {
      releaseSlot();
    }
    logger.warn("[Transcribe] Large-media confirmation cannot be processed", error);
    try {
      await ctx.answerCallbackQuery({ text: t("transcribe.large_unsupported") });
    } catch (answerError) {
      logger.debug("[Transcribe] Could not acknowledge large-media confirmation", answerError);
    }
    return true;
  }
  await ctx.answerCallbackQuery({ text: t("transcribe.working") });
  try {
    await ctx.editMessageReplyMarkup({ reply_markup: undefined });
  } catch (error) {
    logger.debug("[Transcribe] Could not remove large media confirmation keyboard", error);
  }
  const run = async (): Promise<void> => {
    try {
      await runConfirmedLargeTranscription(
        ctx,
        record,
        {
          fileId: record.fileId,
          fileSizeBytes: record.declaredSizeBytes,
          filename: record.filename,
        },
        deps,
      );
      confirmations.markTerminal(token, "completed", Date.now());
    } catch (error) {
      confirmations.markTerminal(token, "failed", Date.now());
      if (error instanceof ConfirmedLargeMediaUnsupportedError) {
        logger.warn(`[Transcribe] Confirmed large media unsupported; code=${error.code}`);
        return;
      }
      throw error;
    } finally {
      releaseSlot();
    }
  };
  if (deps.runInBackground) {
    void run().catch((error: unknown) => {
      logger.error("[Transcribe] Background large transcription failed", error);
    });
  } else {
    await run();
  }
  return true;
}

async function runConfirmedLargeTranscription(
  ctx: Context,
  record: NonNullable<ReturnType<typeof confirmationStore.get>>,
  input: { readonly fileId: string; readonly fileSizeBytes?: number; readonly filename: string },
  deps: TranscribeDeps,
): Promise<void> {
  const transcribe = deps.transcribeAudio ?? transcribeAudio;
  const download = deps.downloadLargeMedia ?? downloadLargeMediaWithMcp;
  if (!(deps.isSttConfigured ?? isSttConfigured)()) throw new Error("STT is not configured");
  const key = transcribeJobKey(record.chatId, record.messageId, record.fileId);
  const reply = await ctx.reply(`${t("transcribe.processing")} ${safeFilename(input.filename)}`, {
    message_thread_id: record.threadId,
    reply_parameters: { message_id: record.messageId },
    reply_markup: buildTranscribeJobKeyboard(key),
  });
  let originalPath: string | undefined;
  let claim: Awaited<ReturnType<typeof acquireTranscribeJobClaim>>;
  try {
    claim = await acquireTranscribeJobClaim(key);
  } catch (error) {
    await ctx.api.deleteMessage(record.chatId, reply.message_id).catch((deleteError: unknown) => {
      logger.debug("[Transcribe] Could not remove status after claim failure", deleteError);
    });
    throw error;
  }
  if (!claim) {
    await ctx.api.deleteMessage(record.chatId, reply.message_id).catch((error: unknown) => {
      logger.debug("[Transcribe] Could not remove duplicate active status", error);
    });
    return;
  }
  try {
    const recoveryJob = await tryReadTranscribeJob(key);
    if (recoveryJob) {
      await ctx.api.deleteMessage(record.chatId, reply.message_id).catch((error: unknown) => {
        logger.debug("[Transcribe] Could not remove duplicate recovery status", error);
      });
      const sourceMatches = await sourceMatchesJob(recoveryJob);
      if (!sourceMatches) {
        await ctx.api
          .editMessageText(
            record.chatId,
            recoveryJob.statusMessageId,
            t("transcribe.large_interrupted"),
          )
          .catch((error: unknown) => {
            logger.debug("[Transcribe] Could not mark stale recovery job", error);
          });
        try {
          await removePrivateTranscriptionCopy(recoveryJob.sourcePath);
        } catch (error) {
          logger.warn("[Transcribe] Could not clean up stale recovered job", error);
        }
        await removeTranscribeJob(key).catch((error: unknown) => {
          logger.warn("[Transcribe] Could not remove stale recovery manifest", error);
        });
        return;
      }
    }
    if (recoveryJob) {
      await ctx.api
        .editMessageText(
          record.chatId,
          recoveryJob.statusMessageId,
          `${t("transcribe.processing")} ${safeFilename(input.filename)}`,
        )
        .catch((error: unknown) => {
          logger.debug("[Transcribe] Could not restore recovered transcription status", error);
        });
    }
    let releaseQueueSlot: (() => void) | undefined;
    const mcpDownloadRoot = deps.mcpDownloadRoot ?? config.transcribe.mcpDownloadRoot;
    const status = createStatusUpdater(
      ctx.api,
      record.chatId,
      reply.message_id,
      safeFilename(input.filename),
      key,
    );
    try {
      if (!deps.largeMediaConcurrency) {
        releaseQueueSlot = await (deps.largeJobQueue ?? largeJobQueue).acquire(status.queued);
        status.processing();
      }
      const endpoint = deps.mcpTelegramUrl ?? config.transcribe.mcpTelegramUrl;
      const selectedAdapter = await (
        deps.discoverMediaAdapter ?? discoverMediaDownloadAdapterFromEndpoint
      )(endpoint, mcpDownloadRoot);
      const existingJob = await tryReadTranscribeJob(key);
      const knownSource = existingJob ? await loadChunkTexts(key) : {};
      const result = await withSttQueueObserver(
        (queue) =>
          queue.state === "queued"
            ? status.queued(queue.position, queue.total)
            : status.processing(),
        async () =>
          recoveryJob
            ? transcribeDownloadedMedia(
                recoveryJob.sourcePath,
                input.filename,
                { durationSeconds: undefined },
                {
                  transcribeAudio: transcribe,
                  completedChunks: await loadChunkTexts(key),
                  onChunkComplete: (index, text) => saveChunkText(key, index, text),
                  onProgress: status.progress,
                },
              )
            : download(
                deps.mcpCallTool ??
                  ((request, options) => callMcpTelegramMediaTool(request, endpoint, options)),
                String(record.chatId),
                record.messageId,
                async (path) => {
                  const sourceInfo = await stat(path);
                  const sourceHash = createHash("sha256")
                    .update(await readFile(path))
                    .digest("hex");
                  const sourcePath = originalPath ?? path;
                  await saveTranscribeJob(key, {
                    chatId: record.chatId,
                    ...(record.threadId === undefined ? {} : { threadId: record.threadId }),
                    messageId: record.messageId,
                    statusMessageId: reply.message_id,
                    originalFilename: input.filename,
                    sourcePath,
                    sourceSize: sourceInfo.size,
                    sourceHash,
                    startedAt: existingJob?.startedAt ?? Date.now(),
                  });
                  return transcribeDownloadedMedia(
                    path,
                    input.filename,
                    { durationSeconds: undefined },
                    {
                      transcribeAudio: transcribe,
                      extractAudio: deps.extractAudio,
                      readAudio: deps.readLargeMedia,
                      probeDuration: deps.probeAudioDuration,
                      extractSegment: deps.extractAudioSegment,
                      completedChunks:
                        existingJob && (await sourceMatchesJob(existingJob)) ? knownSource : {},
                      onChunkComplete: (index, text) => saveChunkText(key, index, text),
                      onProgress: status.progress,
                    },
                  );
                },
                {
                  downloadRoot: mcpDownloadRoot,
                  confirmedLargeMedia: true,
                  maxMediaBytes: MAX_CONFIRMED_MCP_MEDIA_BYTES,
                  onOriginalPath: (path) => {
                    originalPath = path;
                  },
                  preservePrivateCopy: () => true,
                },
                selectedAdapter,
              ),
      );
      await ctx.api.deleteMessage(record.chatId, reply.message_id).catch((error: unknown) => {
        logger.debug("[Transcribe] Could not remove large-media processing status", error);
      });
      await sendTranscriptReply(ctx, result.text, safeFilename(input.filename), true, key);
      if (originalPath) await removeDeliveredOriginal(originalPath, mcpDownloadRoot);
      const completedJob = await tryReadTranscribeJob(key);
      if (completedJob) await removePrivateTranscriptionCopy(completedJob.sourcePath);
      await markJobDone(key, result.text, completedJob?.chunkTotal);
    } catch (error) {
      const sttMessage = sttUserMessage(error);
      const userMessage =
        error instanceof ConfirmedLargeMediaUnsupportedError
          ? t("transcribe.large_unsupported")
          : error instanceof McpDownloadTimeoutError
            ? t("transcribe.error", {
                error: `${safeFilename(input.filename)} — ${t("transcribe.download_timeout")}`,
              })
            : (sttMessage ??
              t("transcribe.error", {
                error: `${safeFilename(input.filename)} — Transcription failed.`,
              }));
      try {
        await ctx.api.editMessageText(record.chatId, reply.message_id, userMessage);
      } catch (replyError) {
        logger.warn(
          "[Transcribe] Could not update failed large-media transcription status",
          replyError,
        );
      }
      throw error;
    } finally {
      releaseQueueSlot?.();
      // Keep ownership through cleanup and transcript delivery.
    }
  } catch (error) {
    throw error;
  } finally {
    await releaseTranscribeJobClaim(claim).catch((error: unknown) => {
      logger.warn("[Transcribe] Could not release live transcription claim", error);
    });
  }
}

/** Shared resume for startup recovery and the Retry button. Done jobs re-deliver from chunks; missing chunks resume; a missing source re-downloads by fileId. */
export async function resumeTranscriptionJob(
  api: Context["api"],
  key: string,
  job: TranscribeJob,
  deps: Pick<
    TranscribeDeps,
    | "largeJobQueue"
    | "transcribeAudio"
    | "downloadFile"
    | "downloadLargeMedia"
    | "mcpCallTool"
    | "mcpTelegramUrl"
    | "discoverMediaAdapter"
    | "mcpDownloadRoot"
  > = {},
): Promise<void> {
  const filename = safeFilename(job.originalFilename);
  const status = createStatusUpdater(api, job.chatId, job.statusMessageId, filename, key);
  await api
    .editMessageText(job.chatId, job.statusMessageId, `${t("transcribe.processing")} ${filename}`, {
      reply_markup: buildTranscribeJobKeyboard(key),
    })
    .catch((error: unknown) => {
      logger.debug("[Transcribe] Could not restore resumed status", error);
    });
  const release = await (deps.largeJobQueue ?? largeJobQueue).acquire(status.queued);
  try {
    const savedChunks = await loadChunkTexts(key);
    const finished =
      job.phase === "done" ? orderedChunkTexts(savedChunks, job.chunkTotal) : undefined;
    const text = finished
      ? mergeAudioChunkTranscripts(finished)
      : await transcribeSavedJob(api, key, job, savedChunks, status, deps);
    if (finished === undefined) await markJobDone(key, text, job.chunkTotal);
    await api.deleteMessage(job.chatId, job.statusMessageId).catch((error: unknown) => {
      logger.debug("[Transcribe] Could not remove resumed status", error);
    });
    await deliverTranscript(api, job, key, filename, text);
    logger.info(`[Transcribe] Resumed durable transcription ${key.slice(0, 12)}`);
  } catch (error) {
    // Bot API jobs get a failed state and a Retry keyboard; MCP jobs keep their existing restart behaviour.
    if (job.source === "botapi") {
      await markJobFailed(key, error);
      await api
        .editMessageText(
          job.chatId,
          job.statusMessageId,
          t("transcribe.error", { error: `${filename} — ${t("transcribe.job.resume_failed")}` }),
          { reply_markup: buildTranscribeJobKeyboard(key) },
        )
        .catch((editError: unknown) => {
          logger.debug("[Transcribe] Could not show resumed failure", editError);
        });
    }
    throw error;
  } finally {
    release();
  }
}

async function transcribeSavedJob(
  api: Context["api"],
  key: string,
  job: TranscribeJob,
  savedChunks: Readonly<Record<number, string>>,
  status: ReturnType<typeof createStatusUpdater>,
  deps: Pick<
    TranscribeDeps,
    | "transcribeAudio"
    | "downloadFile"
    | "downloadLargeMedia"
    | "mcpCallTool"
    | "mcpTelegramUrl"
    | "discoverMediaAdapter"
    | "mcpDownloadRoot"
  >,
): Promise<string> {
  const filename = safeFilename(job.originalFilename);
  if (job.source === "botapi") {
    if (job.fileId === undefined) throw new ConfirmedLargeMediaUnsupportedError();
    const buffer = await downloadBotApiFile(
      api,
      job.fileId,
      deps.downloadFile ?? downloadTelegramFileByUrl,
    );
    const result = await withSttQueueObserver(
      (queue) =>
        queue.state === "queued" ? status.queued(queue.position, queue.total) : status.processing(),
      () =>
        (deps.transcribeAudio ?? transcribeAudio)(buffer, filename, {
          durationSeconds: job.durationSeconds,
          timeoutMs: computeSttTimeoutMs(job.durationSeconds),
        }),
    );
    return result.text.trim();
  }
  const transcribe = (path: string) =>
    withSttQueueObserver(
      (queue) =>
        queue.state === "queued" ? status.queued(queue.position, queue.total) : status.processing(),
      () =>
        transcribeDownloadedMedia(
          path,
          filename,
          { durationSeconds: undefined },
          {
            transcribeAudio: deps.transcribeAudio ?? transcribeAudio,
            completedChunks: savedChunks,
            onChunkComplete: (index, chunk) => saveChunkText(key, index, chunk),
            onProgress: status.progress,
          },
        ),
    );
  if (await sourceMatchesJob(job)) return (await transcribe(job.sourcePath)).text;
  if (job.fileId === undefined) throw new ConfirmedLargeMediaUnsupportedError();
  const endpoint = deps.mcpTelegramUrl ?? config.transcribe.mcpTelegramUrl;
  const mcpDownloadRoot = deps.mcpDownloadRoot ?? config.transcribe.mcpDownloadRoot;
  const selectedAdapter = await (
    deps.discoverMediaAdapter ?? discoverMediaDownloadAdapterFromEndpoint
  )(endpoint, mcpDownloadRoot);
  return (deps.downloadLargeMedia ?? downloadLargeMediaWithMcp)(
    deps.mcpCallTool ??
      ((request, options) => callMcpTelegramMediaTool(request, endpoint, options)),
    String(job.chatId),
    job.messageId,
    async (path) => (await transcribe(path)).text,
    {
      downloadRoot: mcpDownloadRoot,
      confirmedLargeMedia: true,
      maxMediaBytes: MAX_CONFIRMED_MCP_MEDIA_BYTES,
      preservePrivateCopy: () => false,
    },
    selectedAdapter,
  );
}

async function deliverTranscript(
  api: Context["api"],
  job: TranscribeJob,
  key: string,
  filename: string,
  text: string,
): Promise<void> {
  const transcript = `${filename}\n\n${text}`;
  const replyOptions = {
    message_thread_id: job.threadId,
    reply_parameters: { message_id: job.messageId },
    reply_markup: buildTranscriptKeyboard(text, filename, key),
  };
  if (transcript.length <= MAX_INLINE_TRANSCRIPT_LENGTH) {
    await api.sendMessage(job.chatId, transcript, replyOptions);
    return;
  }
  await api.sendDocument(
    job.chatId,
    new InputFile(Buffer.from(transcript, "utf8"), `${filename}.txt`),
    replyOptions,
  );
}

/** Attempts recovery of durable chunk jobs after the bot has connected to Telegram. */
export async function resumeInterruptedTranscriptions(
  api: Context["api"],
  deps: Pick<TranscribeDeps, "largeJobQueue" | "transcribeAudio"> = {},
): Promise<void> {
  for (const key of await listTranscribeJobKeys()) {
    if (await hasActiveTranscribeJobClaim(key)) continue;
    let claim: Awaited<ReturnType<typeof acquireTranscribeJobClaim>>;
    try {
      claim = await acquireTranscribeJobClaim(key);
      if (!claim) continue;
      const job = await readTranscribeJob(key);
      if (job.phase === "done") continue;
      const isBotApi = job.source === "botapi";
      if (!isBotApi && !(await sourceMatchesJob(job))) {
        try {
          await api.editMessageText(
            job.chatId,
            job.statusMessageId,
            t("transcribe.large_interrupted"),
          );
        } catch (error) {
          logger.debug("[Transcribe] Could not mark stale job as interrupted", error);
        }
        try {
          await removePrivateTranscriptionCopy(job.sourcePath);
        } catch (error) {
          logger.warn("[Transcribe] Could not clean up stale transcription job", error);
        }
        await removeTranscribeJob(key).catch((error: unknown) => {
          logger.warn("[Transcribe] Could not clean up stale transcription manifest", error);
        });
        await releaseTranscribeJobClaim(claim).catch((error: unknown) => {
          logger.warn("[Transcribe] Could not release interrupted recovery claim", error);
        });
        continue;
      }
      if (job.phase === "failed") {
        const interruptedEdit = isBotApi
          ? api.editMessageText(
              job.chatId,
              job.statusMessageId,
              t("transcribe.large_interrupted"),
              { reply_markup: buildTranscribeJobKeyboard(key) },
            )
          : api.editMessageText(job.chatId, job.statusMessageId, t("transcribe.large_interrupted"));
        await interruptedEdit.catch((error: unknown) => {
          logger.debug("[Transcribe] Could not mark failed job as interrupted", error);
        });
        await releaseTranscribeJobClaim(claim).catch((error: unknown) => {
          logger.warn("[Transcribe] Could not release failed-job claim", error);
        });
        continue;
      }
      if (!isBotApi) {
        const sourceInfo = await stat(job.sourcePath);
        if (!sourceInfo.isFile())
          throw new Error("Saved transcription source is not a regular file");
        const sourceHash = createHash("sha256")
          .update(await readFile(job.sourcePath))
          .digest("hex");
        if (sourceInfo.size !== job.sourceSize || sourceHash !== job.sourceHash)
          throw new Error("Saved transcription source changed");
      }
      await resumeTranscriptionJob(api, key, job, deps);
    } catch (error) {
      logger.warn("[Transcribe] Could not resume durable chunk job", error);
    } finally {
      if (claim) {
        await releaseTranscribeJobClaim(claim).catch((error: unknown) => {
          logger.warn("[Transcribe] Could not release recovery claim", error);
        });
      }
    }
  }
}

export { handleTranscribeCallback } from "./callback-handler.js";
