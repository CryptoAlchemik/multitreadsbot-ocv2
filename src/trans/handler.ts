import type { Context, NextFunction } from "grammy";
import type { Message } from "grammy/types";
import { config } from "../config.js";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";
import { isAskAdmin } from "../ask/access.js";
import { getAskStore } from "../ask/store.js";
import { extname } from "node:path";
import {
  handleTranscribeMedia,
  sendTranscriptReply,
  TRANSCRIBE_CALLBACK_PREFIX,
  type TranscribeDeps,
} from "../transcribe/handler.js";
import { transcribeDownloadedMedia } from "../transcribe/audio-transcription.js";
import { computeSttTimeoutMs, transcribeAudio } from "../stt/client.js";
import { withSttQueueObserver } from "../stt/queue-observer.js";
import { sttUserMessage } from "../stt/service-user-message.js";
import { downloadYoutubeAudio, findYoutubeUrl, YoutubeRejectedError, type YoutubeAudio } from "./youtube.js";
import { YoutubeDownloadError, youtubeErrorUserMessage } from "./youtube-error.js";
import { handleTranscribeCallback } from "../transcribe/callback-handler.js";
import { getMessageMediaInput } from "../transcribe/media-input.js";
import { isSttConfigured } from "../stt/client.js";

const HOUR_MS = 3_600_000;
const userRequests = new Map<number, number[]>();
let running = 0;

export function resetTransRuntimeForTests(): void {
  userRequests.clear();
  running = 0;
}

function takeRateSlot(userId: number, now = Date.now()): boolean {
  const recent = (userRequests.get(userId) ?? []).filter((at) => now - at < HOUR_MS);
  if (recent.length >= config.trans.userRatePerHour) {
    userRequests.set(userId, recent);
    return false;
  }
  recent.push(now);
  userRequests.set(userId, recent);
  return true;
}

async function say(ctx: Context, message: Message, text: string): Promise<void> {
  await ctx
    .reply(text, {
      ...(message.is_topic_message && message.message_thread_id !== undefined
        ? { message_thread_id: message.message_thread_id }
        : {}),
      reply_parameters: { message_id: message.message_id, allow_sending_without_reply: true },
    })
    .catch((error: unknown) => logger.warn("[Trans] Cannot send reply", error));
}

/** Logs the classified yt-dlp kind and the first stderr line; the cookie file is never read or logged. */
function logYoutubeFailure(url: string, error: unknown): void {
  if (!(error instanceof YoutubeDownloadError)) {
    logger.error(`[Trans] YouTube transcription failed url=${url}`, error);
    return;
  }
  const firstLine = error.stderr.split("\n").find((line) => line.trim())?.slice(0, 300) ?? "";
  const details = `[Trans] YouTube download failed kind=${error.kind} url=${url} yt-dlp="${firstLine}"`;
  if (error.kind === "other") logger.error(details);
  else logger.warn(details);
}

async function transcribeYoutube(
  ctx: Context,
  message: Message,
  url: string,
  deps: TranscribeDeps & { downloadYoutube?: typeof downloadYoutubeAudio },
): Promise<void> {
  const status = await ctx.reply(t("trans.youtube.downloading"), {
    ...(message.is_topic_message && message.message_thread_id !== undefined
      ? { message_thread_id: message.message_thread_id }
      : {}),
    reply_parameters: { message_id: message.message_id, allow_sending_without_reply: true },
  });
  const finish = async (text: string): Promise<void> => {
    await ctx.api.editMessageText(status.chat.id, status.message_id, text).catch(() => say(ctx, message, text));
  };
  let audio: YoutubeAudio | undefined;
  try {
    audio = await (deps.downloadYoutube ?? downloadYoutubeAudio)(url);
    await ctx.api.editMessageText(status.chat.id, status.message_id, `${t("transcribe.processing")} ${audio.title}`).catch(() => {});
    const options = {
      durationSeconds: audio.durationSeconds,
      timeoutMs: computeSttTimeoutMs(audio.durationSeconds),
    };
    const result = await withSttQueueObserver(
      (queue) => {
        const text =
          queue.state === "queued"
            ? t("transcribe.queued", { position: queue.position, total: queue.total, filename: audio?.title ?? "" })
            : `${t("transcribe.processing")} ${audio?.title ?? ""}`;
        void ctx.api.editMessageText(status.chat.id, status.message_id, text).catch(() => {});
      },
      () =>
        transcribeDownloadedMedia(audio!.path, `youtube${extname(audio!.path)}`, options, {
          transcribeAudio: deps.transcribeAudio ?? transcribeAudio,
        }),
    );
    const transcript = result.text.trim();
    await ctx.api.deleteMessage(status.chat.id, status.message_id).catch(() => {});
    if (!transcript) {
      await say(ctx, message, `${audio.title}\n\n${t("transcribe.empty_result")}`);
      return;
    }
    await sendTranscriptReply(ctx, transcript, audio.title);
  } catch (error) {
    logYoutubeFailure(url, error);
    const sttMessage = sttUserMessage(error);
    await finish(
      sttMessage ??
        youtubeErrorUserMessage(error) ??
        (error instanceof YoutubeRejectedError ? t("trans.youtube.rejected") : t("trans.youtube.failed")),
    );
  } finally {
    await audio?.cleanup().catch(() => {});
  }
}

export function isTransAllowed(userId: number, chatId: number): boolean {
  if (!config.trans.enabled) return false;
  if (config.trans.allowedChatIds.length > 0 && !config.trans.allowedChatIds.includes(chatId)) return false;
  if (isAskAdmin(userId) || config.telegram.allowedUserIds.includes(userId)) return true;
  if (config.trans.accessMode === "open") return true;
  return config.ask.allowedUserIds.includes(userId) || getAskStore().hasUser("ask_allowed_users", userId);
}

/**
 * /trans in a group: transcribes the audio/video/voice attached to the command message or to the message it replies to.
 * Runs before the owner-only auth, so every allowed chat member can use it without a bound topic.
 */
export async function transMiddleware(
  ctx: Context,
  next: NextFunction,
  deps: TranscribeDeps = {},
): Promise<void> {
  const message = ctx.message;
  const text = message?.text ?? message?.caption;
  const userId = ctx.from?.id;
  const command = text ? /^\/trans(?:@(\w+))?(?:\s|$)/i.exec(text.trim()) : null;
  if (!message || !command || userId === undefined || message.chat.id >= 0 || ctx.from?.is_bot) {
    await next();
    return;
  }
  if (command[1] && command[1].toLowerCase() !== ctx.me.username?.toLowerCase()) {
    await next();
    return;
  }
  if (!config.trans.enabled) {
    await next();
    return;
  }
  if (!isTransAllowed(userId, message.chat.id)) {
    await say(ctx, message, t("trans.no_access"));
    return;
  }

  const source = [message, message.reply_to_message].find((candidate) => getMessageMediaInput(candidate));
  const youtubeUrl = source || !config.trans.youtube.enabled
    ? undefined
    : findYoutubeUrl(text) ?? findYoutubeUrl(message.reply_to_message?.text ?? message.reply_to_message?.caption);
  if (!source && !youtubeUrl) {
    await say(ctx, message, t("trans.usage"));
    return;
  }
  if (!(deps.isSttConfigured ?? isSttConfigured)()) {
    await say(ctx, message, t("stt.not_configured"));
    return;
  }
  if (!isAskAdmin(userId) && !takeRateSlot(userId)) {
    await say(ctx, message, t("trans.rate_limited"));
    return;
  }
  if (running >= config.trans.maxConcurrent) {
    await say(ctx, message, t("trans.busy"));
    return;
  }

  running += 1;
  const job = youtubeUrl
    ? transcribeYoutube(ctx, message, youtubeUrl, deps)
    : handleTranscribeMedia(ctx, { ...deps, sourceMessage: source });
  void job
    .catch((error: unknown) => {
      logger.error(`[Trans] Request failed chat=${message.chat.id} user=${userId}`, error);
      return say(ctx, message, t("trans.error"));
    })
    .finally(() => {
      running -= 1;
    });
}

/**
 * Clean-up / summary buttons under a /trans transcript. They are handled before the owner-only auth so every member
 * allowed to use /trans can press them; the work reuses the transcription-topic one-shot path.
 */
export async function transCallbackMiddleware(
  ctx: Context,
  next: NextFunction,
  deps: { runOneShot?: (prompt: string, scopeKey: string) => Promise<string> } = {},
): Promise<void> {
  const data = ctx.callbackQuery?.data;
  const chatId = ctx.callbackQuery?.message?.chat.id;
  const userId = ctx.from?.id;
  if (!data?.startsWith(TRANSCRIBE_CALLBACK_PREFIX) || chatId === undefined || chatId >= 0 || userId === undefined) {
    await next();
    return;
  }
  if (!isTransAllowed(userId, chatId)) {
    await ctx.answerCallbackQuery({ text: t("trans.no_access"), show_alert: true }).catch(() => {});
    return;
  }
  if (!isAskAdmin(userId) && !takeRateSlot(userId)) {
    await ctx.answerCallbackQuery({ text: t("trans.rate_limited"), show_alert: true }).catch(() => {});
    return;
  }
  await handleTranscribeCallback(ctx, deps);
}
