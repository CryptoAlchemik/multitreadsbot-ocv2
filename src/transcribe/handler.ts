import { InlineKeyboard, InputFile, type Context } from "grammy";
import { config } from "../config.js";
import { downloadTelegramFileByUrl } from "../bot/utils/telegram-download.js";
import { MAX_FILE_SIZE_BYTES } from "../bot/utils/file-download.js";
import {
  SttModelNotInstalledError,
  computeSttTimeoutMs,
  isSttConfigured,
  transcribeAudio,
  type SttResult,
  type TranscribeAudioOptions,
} from "../stt/client.js";
import { runOneShotPrompt } from "../opencode/one-shot.js";
import { getStoredAgent } from "../agent/manager.js";
import { getStoredModel } from "../model/manager.js";
import { getCurrentVariant } from "../variant/manager.js";
import { createScopeKeyFromParams, SCOPE_CONTEXT } from "../bot/scope.js";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";
import { googleSttUserMessage } from "../stt/google-user-message.js";
import { getTranscript, saveTranscript } from "./token-store.js";
import {
  TRANSCRIPT_FIX_PROMPT,
  TRANSCRIPT_SUMMARY_PROMPT,
  buildTranscriptPrompt,
} from "./prompts.js";
import { getTranscribeTopic } from "./topic.js";

export const TRANSCRIBE_CALLBACK_PREFIX = "tr:";
const TRANSCRIBE_ACTION = { FIX: "fix", SUMMARY: "sum" } as const;
const MAX_INLINE_TRANSCRIPT_LENGTH = 4000;
const TRANSCRIPT_FILENAME = "transcript.txt";
// 32 kbit/s audio: 4000 bytes per second of media. Used only to estimate documents' duration.
const ESTIMATED_BYTES_PER_SECOND = 4000;

export interface TranscribeMediaInput {
  fileId: string;
  fileSizeBytes?: number;
  durationSeconds?: number;
  filename: string;
}

export interface TranscribeDeps {
  isSttConfigured?: () => boolean;
  transcribeAudio?: (
    audioBuffer: Buffer,
    filename: string,
    options?: TranscribeAudioOptions,
  ) => Promise<SttResult>;
  downloadFile?: (fileUrl: string) => Promise<Buffer>;
  runOneShot?: (prompt: string, scopeKey: string) => Promise<string>;
}

/**
 * Maps Telegram media to STT input. Voice, audio and video messages carry an exact
 * duration; documents do not, so their duration is estimated from file size.
 */
export function getTranscribeMediaInput(ctx: Context): TranscribeMediaInput | null {
  const message = ctx.message;
  if (!message) {
    return null;
  }

  const voice = message.voice;
  if (voice) {
    return {
      fileId: voice.file_id,
      fileSizeBytes: voice.file_size,
      durationSeconds: voice.duration,
      filename: "voice.ogg",
    };
  }

  const audio = message.audio;
  if (audio) {
    return {
      fileId: audio.file_id,
      fileSizeBytes: audio.file_size,
      durationSeconds: audio.duration,
      filename: audio.file_name || "audio.mp3",
    };
  }

  const video = message.video ?? message.video_note;
  if (video) {
    return {
      fileId: video.file_id,
      fileSizeBytes: video.file_size,
      durationSeconds: video.duration,
      filename: "file_name" in video && video.file_name ? video.file_name : "video.mp4",
    };
  }

  const document = message.document;
  if (document && isTranscribableDocument(document.mime_type, document.file_name)) {
    const estimatedSeconds =
      document.file_size !== undefined
        ? document.file_size / ESTIMATED_BYTES_PER_SECOND
        : undefined;
    return {
      fileId: document.file_id,
      fileSizeBytes: document.file_size,
      durationSeconds: estimatedSeconds,
      filename: document.file_name || "document",
    };
  }

  return null;
}

const AUDIO_VIDEO_EXTENSIONS = new Set([
  "mp3",
  "m4a",
  "aac",
  "wav",
  "flac",
  "ogg",
  "oga",
  "opus",
  "webm",
  "wma",
  "amr",
  "mp4",
  "mov",
  "mkv",
  "avi",
  "m4v",
  "3gp",
  "mpeg",
  "mpg",
]);

/** Audio/video documents are detected by MIME type first, then by file extension. */
export function isTranscribableDocument(
  mimeType: string | undefined,
  fileName: string | undefined,
): boolean {
  if (mimeType && (mimeType.startsWith("audio/") || mimeType.startsWith("video/"))) {
    return true;
  }
  const extension = fileName?.split(".").pop()?.toLowerCase();
  return extension !== undefined && AUDIO_VIDEO_EXTENSIONS.has(extension);
}

export function buildTranscriptKeyboard(text: string): InlineKeyboard {
  const token = saveTranscript(text);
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

interface ReplyTarget {
  threadId?: number;
  replyToMessageId?: number;
}

function getReplyTarget(ctx: Context): ReplyTarget {
  const message = ctx.message ?? ctx.callbackQuery?.message;
  return { threadId: message?.message_thread_id, replyToMessageId: message?.message_id };
}

/** Replies in the same topic: inline text, or a document if the text is too long. */
export async function sendTranscriptReply(ctx: Context, text: string): Promise<void> {
  const { threadId, replyToMessageId } = getReplyTarget(ctx);
  const replyParameters = replyToMessageId ? { message_id: replyToMessageId } : undefined;
  const keyboard = buildTranscriptKeyboard(text);

  if (text.length <= MAX_INLINE_TRANSCRIPT_LENGTH) {
    await ctx.reply(text, {
      message_thread_id: threadId,
      reply_parameters: replyParameters,
      reply_markup: keyboard,
    });
    return;
  }

  await ctx.replyWithDocument(new InputFile(Buffer.from(text, "utf8"), TRANSCRIPT_FILENAME), {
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

  const input = getTranscribeMediaInput(ctx);
  if (!input) {
    await ctx.reply(t("transcribe.only_files"));
    return;
  }

  if (input.fileSizeBytes !== undefined && input.fileSizeBytes > MAX_FILE_SIZE_BYTES) {
    const sizeMb = (input.fileSizeBytes / (1024 * 1024)).toFixed(1);
    await ctx.reply(t("transcribe.too_large", { size: sizeMb }));
    return;
  }

  if (!sttConfigured()) {
    await ctx.reply(t("stt.not_configured"));
    return;
  }

  const statusMessage = await ctx.reply(t("transcribe.processing"));

  try {
    const file = await ctx.api.getFile(input.fileId);
    if (!file.file_path) {
      throw new Error("File path not available from Telegram");
    }
    const fileUrl = `https://api.telegram.org/file/bot${config.telegram.token}/${file.file_path}`;
    const buffer = await download(fileUrl);

    const result = await transcribe(buffer, input.filename, {
      durationSeconds: input.durationSeconds,
      timeoutMs: computeSttTimeoutMs(input.durationSeconds),
    });
    const text = result.text.trim();
    await ctx.api.deleteMessage(ctx.chat!.id, statusMessage.message_id).catch(() => {});

    if (!text) {
      await ctx.reply(t("transcribe.empty_result"), {
        message_thread_id: ctx.message?.message_thread_id,
      });
      return;
    }

    await sendTranscriptReply(ctx, text);
  } catch (err) {
    if (err instanceof SttModelNotInstalledError) {
      logger.warn(`[Transcribe] STT model not installed: ${err.model}`);
      await ctx.api
        .editMessageText(
          ctx.chat!.id,
          statusMessage.message_id,
          t("stt.model.not_installed_for_transcribe"),
        )
        .catch(() => {});
      return;
    }
    const errorMessage = err instanceof Error ? err.message : "unknown error";
    logger.error("[Transcribe] Failed to transcribe media:", err);
    const userMessage = googleSttUserMessage(err) ?? t("transcribe.error", { error: errorMessage });
    await ctx.api
      .editMessageText(ctx.chat!.id, statusMessage.message_id, userMessage)
      .catch(() => {});
  }
}

/** Runs the clean-up or summary prompt for a stored transcript and posts the result. */
export async function handleTranscribeCallback(
  ctx: Context,
  deps: TranscribeDeps = {},
): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data?.startsWith(TRANSCRIBE_CALLBACK_PREFIX)) {
    return false;
  }

  const [action, token] = data.slice(TRANSCRIBE_CALLBACK_PREFIX.length).split(":");
  const transcript = token ? getTranscript(token) : null;
  if (transcript === null) {
    await ctx.answerCallbackQuery({ text: t("transcribe.expired"), show_alert: true });
    return true;
  }

  const instruction =
    action === TRANSCRIBE_ACTION.FIX
      ? TRANSCRIPT_FIX_PROMPT
      : action === TRANSCRIBE_ACTION.SUMMARY
        ? TRANSCRIPT_SUMMARY_PROMPT
        : null;
  if (!instruction) {
    await ctx.answerCallbackQuery();
    return true;
  }

  await ctx.answerCallbackQuery({ text: t("transcribe.working") });
  const topic = getTranscribeTopic();
  const scopeKey = topic
    ? createScopeKeyFromParams({
        chatId: topic.chatId,
        threadId: topic.threadId,
        context: SCOPE_CONTEXT.GROUP_TOPIC,
      })
    : undefined;
  const { threadId } = getReplyTarget(ctx);
  const prompt = buildTranscriptPrompt(instruction, transcript);

  try {
    const runOneShot = deps.runOneShot ?? runTranscribeOneShot;
    const output = await runOneShot(prompt, scopeKey ?? "global");
    const resultText = output.trim();
    if (!resultText) {
      await ctx.reply(t("transcribe.llm_empty"), { message_thread_id: threadId });
      return true;
    }
    await sendTranscriptReply(ctx, resultText);
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : "unknown error";
    logger.error("[Transcribe] LLM action failed:", err);
    await ctx.reply(t("transcribe.llm_error", { error: errorMessage }), {
      message_thread_id: threadId,
    });
  }
  return true;
}

async function runTranscribeOneShot(prompt: string, scopeKey: string): Promise<string> {
  // scopeKey always comes from the transcription topic; its model and agent are used as-is.
  const model = getStoredModel(scopeKey);
  return runOneShotPrompt({
    scopeKey,
    directory: config.transcribe.directory,
    title: "Transcription",
    prompt,
    selection: {
      agent: getStoredAgent(scopeKey),
      providerID: model.providerID,
      modelID: model.modelID,
      variant: getCurrentVariant(scopeKey),
    },
  });
}
