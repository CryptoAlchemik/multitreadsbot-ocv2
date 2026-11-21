import { InlineKeyboard, InputFile, type Context } from "grammy";
import { config } from "../config.js";
import {
  downloadTelegramFileByUrl,
  MediaTooLargeError,
} from "../bot/utils/telegram-download.js";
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
import { googleSttUserMessage } from "../stt/google-user-message.js";
import { saveTranscript } from "./token-store.js";
import { downloadLargeMediaWithMcp, McpMediaServerError } from "./mcp-media.js";
import { callMcpTelegramTool } from "./mcp-client.js";
import { transcribeDownloadedMedia } from "./audio-transcription.js";
import { getTranscribeMediaInput } from "./media-input.js";

export const TRANSCRIBE_CALLBACK_PREFIX = "tr:";
const TRANSCRIBE_ACTION = { FIX: "fix", SUMMARY: "sum" } as const;
const MAX_INLINE_TRANSCRIPT_LENGTH = 4000;
const MAX_TELEGRAM_MEDIA_BYTES = 512 * 1024 * 1024;
const MAX_CONCURRENT_MCP_TRANSCRIPTIONS = 2;
let activeMcpTranscriptions = 0;

export interface TranscribeDeps {
  isSttConfigured?: () => boolean;
  transcribeAudio?: (
    audioBuffer: Buffer,
    filename: string,
    options?: TranscribeAudioOptions,
  ) => Promise<SttResult>;
  downloadFile?: (fileUrl: string, redirectDepth?: number, maxBytes?: number) => Promise<Buffer>;
  mcpCallTool?: Parameters<typeof downloadLargeMediaWithMcp>[0];
  readLargeMedia?: (path: string) => Promise<Buffer>;
  downloadLargeMedia?: typeof downloadLargeMediaWithMcp;
  extractAudio?: (source: string, destination: string) => Promise<void>;
  mcpDownloadRoot?: string;
  mcpTelegramUrl?: string;
  runOneShot?: (prompt: string, scopeKey: string) => Promise<string>;
}

export { getTranscribeMediaInput, isTranscribableDocument } from "./media-input.js";

function getReplyTarget(ctx: Context): { readonly threadId?: number; readonly replyToMessageId?: number } {
  const message = ctx.message ?? ctx.callbackQuery?.message;
  const source = ctx.message ?? ctx.callbackQuery?.message?.reply_to_message ?? message;
  return { threadId: message?.message_thread_id, replyToMessageId: source?.message_id };
}

export function buildTranscriptKeyboard(text: string, filename = "transcript"): InlineKeyboard {
  const token = saveTranscript(text, filename);
  return new InlineKeyboard()
    .text(
      t("transcribe.button.fix"),
      `${TRANSCRIBE_CALLBACK_PREFIX}${TRANSCRIBE_ACTION.FIX}:${token}`,
    )
    .text(
      t("transcribe.button.summary"),
      `${TRANSCRIBE_CALLBACK_PREFIX}${TRANSCRIBE_ACTION.SUMMARY}:${token}`,
    );
}

/** Replies in the same topic: inline text, or a document if the text is too long. */
export async function sendTranscriptReply(
  ctx: Context,
  text: string,
  filename = "transcript",
): Promise<void> {
  const { threadId, replyToMessageId } = getReplyTarget(ctx);
  const replyParameters = replyToMessageId ? { message_id: replyToMessageId } : undefined;
  const keyboard = buildTranscriptKeyboard(text, filename);
  const transcript = `${filename}\n\n${text}`;

  if (transcript.length <= MAX_INLINE_TRANSCRIPT_LENGTH) {
    await ctx.reply(transcript, {
      message_thread_id: threadId,
      reply_parameters: replyParameters,
      reply_markup: keyboard,
    });
    return;
  }

  await ctx.replyWithDocument(
    new InputFile(Buffer.from(transcript, "utf8"), `${filename}.txt`),
    {
    message_thread_id: threadId,
    reply_parameters: replyParameters,
    reply_markup: keyboard,
    },
  );
}

/** Transcribes a media message from the transcription topic and posts the result. */
export async function handleTranscribeMedia(
  ctx: Context,
  deps: TranscribeDeps = {},
): Promise<void> {
  const sttConfigured = deps.isSttConfigured ?? isSttConfigured;
  const transcribe = deps.transcribeAudio ?? transcribeAudio;
  const download = deps.downloadFile ?? downloadTelegramFileByUrl;

  const input = getTranscribeMediaInput(ctx);
  if (!input) {
    await ctx.reply(t("transcribe.only_files"));
    return;
  }

  const useMcpDownload = input.fileSizeBytes === undefined || input.fileSizeBytes > MAX_FILE_SIZE_BYTES;
  const exceedsTelegramMediaLimit = input.fileSizeBytes !== undefined && input.fileSizeBytes > MAX_TELEGRAM_MEDIA_BYTES;

  if (!sttConfigured()) {
    await ctx.reply(t("stt.not_configured"));
    return;
  }
  if (useMcpDownload && (!ctx.chat || !ctx.message)) {
    await ctx.reply(t("transcribe.only_files"));
    return;
  }
  if (exceedsTelegramMediaLimit) {
    await ctx.reply(t("transcribe.error", { error: "Telegram media exceeds the 512 MiB safety limit" }));
    return;
  }
  const isLargeJob = useMcpDownload;
  if (isLargeJob && activeMcpTranscriptions >= MAX_CONCURRENT_MCP_TRANSCRIPTIONS) {
    await ctx.reply(t("transcribe.error", { error: "Too many large transcriptions are already running" }));
    return;
  }
  if (isLargeJob) activeMcpTranscriptions += 1;
  const { threadId, replyToMessageId } = getReplyTarget(ctx);
  const replyParameters = replyToMessageId ? { message_id: replyToMessageId } : undefined;

  let statusMessage: { readonly message_id: number } | undefined;
  let transcriptionComplete = false;
  try {
    statusMessage = await ctx.reply(`${t("transcribe.processing")} ${input.filename}`, {
      message_thread_id: threadId,
      reply_parameters: replyParameters,
    });
    const options = {
      durationSeconds: input.durationSeconds,
      timeoutMs: computeSttTimeoutMs(input.durationSeconds),
    };
    let result: SttResult;
    if (useMcpDownload) {
      result = await (deps.downloadLargeMedia ?? downloadLargeMediaWithMcp)(
         deps.mcpCallTool ?? ((request, options) => callMcpTelegramTool(request, deps.mcpTelegramUrl ?? config.transcribe.mcpTelegramUrl, options)),
        String(ctx.chat?.id ?? ""),
        ctx.message?.message_id ?? 0,
        async (path) => {
            return transcribeDownloadedMedia(path, input.filename, options, {
              transcribeAudio: transcribe,
              extractAudio: deps.extractAudio,
              readAudio: deps.readLargeMedia,
            });
        },
        {
          downloadRoot: deps.mcpDownloadRoot ?? config.transcribe.mcpDownloadRoot,
        },
      );
    } else {
      const file = await ctx.api.getFile(input.fileId);
      if (!file.file_path) throw new Error("File path not available from Telegram");
      const fileUrl = `https://api.telegram.org/file/bot${config.telegram.token}/${file.file_path}`;
      const buffer = await download(
        fileUrl,
        0,
        MAX_FILE_SIZE_BYTES,
      );
      result = await transcribe(buffer, input.filename, options);
    }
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
      return;
    }

    if (statusMessage) await ctx.api.deleteMessage(ctx.chat!.id, statusMessage.message_id).catch(() => {});
    await sendTranscriptReply(ctx, text, input.filename);
  } catch (err) {
    if (transcriptionComplete) throw err;
    if (err instanceof SttModelNotInstalledError) {
      logger.warn(`[Transcribe] STT model not installed: ${err.model}`);
      const message = t("stt.model.not_installed_for_transcribe");
      if (statusMessage && ctx.chat) {
        try {
          await ctx.api.editMessageText(ctx.chat.id, statusMessage.message_id, message);
          return;
        } catch (editError) {
          logger.warn("[Transcribe] Could not edit status with model error; sending fallback reply", editError);
        }
      }
      await ctx.reply(message, { message_thread_id: threadId, reply_parameters: replyParameters });
      return;
    }
    logger.error("[Transcribe] Failed to transcribe media:", err);
    const typedMediaError = err instanceof McpMediaServerError || err instanceof MediaTooLargeError;
    const safeError = googleSttUserMessage(err) ?? (typedMediaError ? err.message : null);
    const userMessage = safeError
      ? `${safeError.startsWith("🔴") ? safeError : t("transcribe.error", { error: `${input.filename} — ${safeError}` })}`
      : t("transcribe.error", {
          error: `${input.filename} — Transcription failed. Check the bot logs for details.`,
        });
    if (statusMessage && ctx.chat) {
      try {
        await ctx.api.editMessageText(ctx.chat.id, statusMessage.message_id, userMessage);
        return;
      } catch (editError) {
        logger.warn("[Transcribe] Could not edit status with transcription error; sending fallback reply", editError);
      }
    }
    await ctx.reply(userMessage, { message_thread_id: threadId, reply_parameters: replyParameters });
  } finally {
    if (isLargeJob) activeMcpTranscriptions -= 1;
  }
}

export { handleTranscribeCallback } from "./callback-handler.js";
