import { InputFile } from "grammy";
import { getThreadSendOptions } from "../scope.js";
import { consumePromptResponseMode } from "../handlers/prompt.js";
import {
  isTtsConfigured,
  synthesizeSpeech,
  TtsProviderError,
  type TtsResult,
} from "../../tts/client.js";
import { convertAudio } from "../../tts/audio-converter.js";
import { isSessionTtsEnabled } from "../../tts/session-state.js";
import { config, type TtsAudioFormat } from "../../config.js";
import type { SessionRoute } from "../../session/route.js";
import { t } from "../../i18n/index.js";
import { logger } from "../../utils/logger.js";
import { classifyTelegramDeliveryError, getTelegramRetryAfterMs } from "./send-with-markdown-fallback.js";
import { MAX_429_RETRIES } from "../telegram-rate-limiter.js";
import { getEffectiveTtsProvider } from "../../tts/selection.js";
import { orchestrateGeminiTts } from "./tts-gemini-orchestrator.js";
import { sanitizeMarkdownForTts } from "./tts-markdown-sanitizer.js";

const MAX_TTS_INPUT_CHARS = 4_000;
// Gemini TTS synthesizes roughly 30 chars/s, so long chunks risk hitting the request timeout.
const MAX_TTS_CHUNK_CHARS = 1_000;

function consumeEffectiveResponseMode(route: SessionRoute): "text_only" | "text_and_tts" | null {
  const mode = consumePromptResponseMode(route);
  if (mode === "text_and_tts") {
    return mode;
  }
  return isSessionTtsEnabled(route) ? "text_and_tts" : mode;
}

interface TelegramAudioApi {
  sendAudio: (
    chatId: number,
    audio: InputFile,
    other?: Record<string, unknown>,
  ) => Promise<unknown>;
  sendVoice?: (
    chatId: number,
    voice: InputFile,
    other?: Record<string, unknown>,
  ) => Promise<unknown>;
  sendMessage: (chatId: number, text: string, other?: Record<string, unknown>) => Promise<unknown>;
}

interface SendTtsResponseParams {
  api: TelegramAudioApi;
  sessionRoute: SessionRoute;
  chatId: number;
  threadId: number | null;
  actorId?: number;
  text: string;
  consumeResponseMode?: (route: SessionRoute) => "text_only" | "text_and_tts" | null;
  isTtsConfigured?: () => boolean;
  synthesizeSpeech?: (text: string) => Promise<TtsResult>;
  audioFormat?: TtsAudioFormat;
  convertAudio?: typeof convertAudio;
  onAudioMessage?: (messageId: number) => Promise<void>;
  durableDelivery?: boolean;
  durableRecord?: (messageId: number) => Promise<void>;
}

export async function sendTtsResponseForSession({
  api,
  sessionRoute,
  chatId,
  threadId,
  actorId,
  text,
  consumeResponseMode: consumeResponseModeImpl = consumeEffectiveResponseMode,
  isTtsConfigured: isTtsConfiguredImpl = isTtsConfigured,
  synthesizeSpeech: synthesizeSpeechImpl = synthesizeSpeech,
  audioFormat = config.tts.audioFormat,
  convertAudio: convertAudioImpl = convertAudio,
  onAudioMessage,
  durableDelivery,
  durableRecord,
}: SendTtsResponseParams): Promise<boolean> {
  const responseMode = consumeResponseModeImpl(sessionRoute);
  if (responseMode !== "text_and_tts") {
    return false;
  }

  const normalizedText = sanitizeMarkdownForTts(text);
  if (!normalizedText) {
    return false;
  }

  if (!isTtsConfiguredImpl()) {
    logger.info(
      `[TTS] Skipping audio reply for session ${sessionRoute.sessionId}: TTS is not configured`,
    );
    return false;
  }

  if (normalizedText.length > MAX_TTS_INPUT_CHARS) {
    logger.warn(
      `[TTS] Skipping audio reply for session ${sessionRoute.sessionId}: text length ${normalizedText.length} exceeds limit ${MAX_TTS_INPUT_CHARS}`,
    );
    return false;
  }

  return await speakChunks({
    api,
    sessionRoute,
    chatId,
    threadId,
    actorId,
    chunks: splitTextForTts(normalizedText, MAX_TTS_CHUNK_CHARS),
    synthesizeSpeech: synthesizeSpeechImpl,
    audioFormat,
    convertAudio: convertAudioImpl,
    onAudioMessage,
    durableDelivery,
    durableRecord,
  });
}

interface SpeakTextParams {
  api: TelegramAudioApi;
  sessionRoute: SessionRoute;
  chatId: number;
  threadId: number | null;
  actorId?: number;
  text: string;
  isTtsConfigured?: () => boolean;
  synthesizeSpeech?: (text: string) => Promise<TtsResult>;
  audioFormat?: TtsAudioFormat;
  convertAudio?: typeof convertAudio;
}

/**
 * Voices a reply on explicit user request. Unlike the automatic path, long text is split
 * into several audio messages instead of being skipped.
 */
export async function speakTextForSession({
  api,
  sessionRoute,
  chatId,
  threadId,
  actorId,
  text,
  isTtsConfigured: isTtsConfiguredImpl = isTtsConfigured,
  synthesizeSpeech: synthesizeSpeechImpl = synthesizeSpeech,
  audioFormat = config.tts.audioFormat,
  convertAudio: convertAudioImpl = convertAudio,
}: SpeakTextParams): Promise<boolean> {
  const chunks = splitTextForTts(sanitizeMarkdownForTts(text), MAX_TTS_CHUNK_CHARS);
  if (chunks.length === 0 || !isTtsConfiguredImpl()) {
    return false;
  }

  return await speakChunks({
    api,
    sessionRoute,
    chatId,
    threadId,
    actorId,
    chunks,
    synthesizeSpeech: synthesizeSpeechImpl,
    audioFormat,
    convertAudio: convertAudioImpl,
  });
}

export function splitTextForTts(text: string, maxChars: number): string[] {
  const chunks: string[] = [];
  let current = "";

  const flush = (): void => {
    const trimmed = current.trim();
    if (trimmed) {
      chunks.push(trimmed);
    }
    current = "";
  };

  for (const paragraph of text.trim().split(/\n{2,}/)) {
    for (const piece of splitLongParagraph(paragraph.trim(), maxChars)) {
      if (current && current.length + piece.length + 2 > maxChars) {
        flush();
      }
      current = current ? `${current}\n\n${piece}` : piece;
    }
  }

  flush();
  return chunks;
}

function splitLongParagraph(paragraph: string, maxChars: number): string[] {
  if (paragraph.length <= maxChars) {
    return paragraph ? [paragraph] : [];
  }

  const pieces: string[] = [];
  let rest = paragraph;
  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars);
    const boundary = Math.max(
      window.lastIndexOf(". "),
      window.lastIndexOf("! "),
      window.lastIndexOf("? "),
      window.lastIndexOf("\n"),
      window.lastIndexOf(" "),
    );
    const cut = boundary > maxChars / 2 ? boundary + 1 : maxChars;
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }

  if (rest) {
    pieces.push(rest);
  }
  return pieces;
}

interface SpeakChunksParams {
  api: TelegramAudioApi;
  sessionRoute: SessionRoute;
  chatId: number;
  threadId: number | null;
  actorId?: number;
  chunks: string[];
  synthesizeSpeech: (text: string) => Promise<TtsResult>;
  audioFormat: TtsAudioFormat;
  convertAudio: typeof convertAudio;
  onAudioMessage?: (messageId: number) => Promise<void>;
  durableDelivery?: boolean;
  durableRecord?: (messageId: number) => Promise<void>;
}

export async function recordSentAudio(
  messageId: number,
  chunkIndex: number,
  onAudioMessage: ((messageId: number) => Promise<void>) | undefined,
  durableRecord: ((messageId: number) => Promise<void>) | undefined,
): Promise<void> {
  try {
    await onAudioMessage?.(messageId);
    await durableRecord?.(messageId);
  } catch (error) {
    logger.error(`[TTS] Audio chunk ${chunkIndex} was sent but its durable record could not be saved`, error);
  }
}

async function speakChunks({
  api,
  sessionRoute,
  chatId,
  threadId,
  actorId,
  chunks,
  synthesizeSpeech: synthesizeSpeechImpl,
  audioFormat,
  convertAudio: convertAudioImpl,
  onAudioMessage,
  durableDelivery = false,
  durableRecord,
}: SpeakChunksParams): Promise<boolean> {
  if (getEffectiveTtsProvider() === "gemini") {
    try {
      const outcome = await orchestrateGeminiTts({
        api,
        sessionRoute,
        chatId,
        threadId,
        actorId,
        chunks,
        synthesizeSpeech: synthesizeSpeechImpl,
        audioFormat,
        convertAudio: convertAudioImpl,
        onAudioMessage,
        durableRecord,
      });
      return outcome.outcome === "success";
    } catch (error) {
      logger.warn(`[TTS] Gemini audio reply failed for session ${sessionRoute.sessionId}`, error);
      return false;
    }
  }

  try {
    for (const [chunkIndex, chunk] of chunks.entries()) {
      const synthesized = await synthesizeSpeechImpl(chunk);
      const speech = await convertForDelivery(
        synthesized,
        audioFormat,
        sessionRoute.sessionId,
        convertAudioImpl,
      );
      const messageId = await deliverSpeech(api, sessionRoute.sessionId, chatId, threadId, speech);
      if (messageId === null) {
        return false;
      }
      await recordSentAudio(messageId, chunkIndex, onAudioMessage, durableRecord);
    }

    logger.info(`[TTS] Sent audio reply for session ${sessionRoute.sessionId}`);
    return true;
  } catch (error) {
    if (durableDelivery) {
      logger.warn(`[TTS] Optional durable-reply audio failed for session ${sessionRoute.sessionId}`, error);
      return false;
    }
    logger.warn(`[TTS] Failed to send audio reply for session ${sessionRoute.sessionId}`, error);

    await api
      .sendMessage(chatId, describeTtsFailure(error), {
        ...getThreadSendOptions(threadId),
      })
      .catch((sendError) => {
        logger.warn(
          `[TTS] Failed to send audio error message for session ${sessionRoute.sessionId}`,
          sendError,
        );
      });

    return false;
  }
}

const MAX_TTS_ERROR_REASON_CHARS = 300;

function truncateReason(message: string): string {
  const raw = message
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  return raw.length > MAX_TTS_ERROR_REASON_CHARS
    ? `${raw.slice(0, MAX_TTS_ERROR_REASON_CHARS)}…`
    : raw;
}

/** Builds the user-facing failure text: short provider reason plus a hint for auth/quota errors. */
export function describeTtsFailure(error: unknown): string {
  if (!(error instanceof TtsProviderError)) {
    if (!(error instanceof Error)) {
      return t("tts.failed");
    }

    if (/timed out/i.test(error.message)) {
      return t("tts.failed.reason", { reason: t("tts.failed.timeout") });
    }

    const cause = error.cause instanceof Error ? error.cause : null;
    const causeCode = (cause as NodeJS.ErrnoException | null)?.code ?? "";
    if (
      /fetch failed/i.test(error.message) ||
      ["ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN"].includes(causeCode)
    ) {
      const detail = cause?.message || causeCode || error.message;
      return t("tts.failed.reason", {
        reason: `${t("tts.failed.unreachable")} (${truncateReason(detail)})`,
      });
    }

    return t("tts.failed.reason", { reason: truncateReason(error.message) });
  }

  const reason = truncateReason(error.providerMessage || error.message);
  const lines = [t("tts.failed.reason", { reason: `HTTP ${error.status ?? "?"}: ${reason}` })];

  if (error.status === 401 || error.status === 403) {
    lines.push(t("tts.failed.hint_auth"));
  } else if (error.status === 429) {
    lines.push(t("tts.failed.hint_quota"));
  }

  return lines.join("\n");
}

export async function deliverSpeech(
  api: TelegramAudioApi,
  sessionId: string,
  chatId: number,
  threadId: number | null,
  speech: TtsResult,
): Promise<number | null> {
  const sendVoice = speech.mimeType === "audio/ogg" ? api.sendVoice : undefined;
  const options = { ...getThreadSendOptions(threadId) };

  if (sendVoice) {
    const sent = await sendWithRateLimitRetry(sessionId, () =>
      sendVoice.call(api, chatId, new InputFile(speech.buffer, speech.filename), options),
    );
    return typeof sent === "object" && sent !== null && "message_id" in sent && typeof sent.message_id === "number" ? sent.message_id : null;
  }

  const sent = await sendWithRateLimitRetry(sessionId, () =>
    api.sendAudio(chatId, new InputFile(speech.buffer, speech.filename), options),
  );
  return typeof sent === "object" && sent !== null && "message_id" in sent && typeof sent.message_id === "number" ? sent.message_id : null;
}

// Retrying an ambiguous failure is at-least-once: Telegram may have accepted the voice before the response was lost, so a retry can duplicate it.
async function sendWithRateLimitRetry(
  sessionId: string,
  send: () => Promise<unknown>,
): Promise<unknown> {
  for (let attempt = 0; attempt <= MAX_429_RETRIES; attempt += 1) {
    try {
      return await send();
    } catch (error) {
      const retryAfterMs = getTelegramRetryAfterMs(error);
      if (retryAfterMs) {
        if (attempt < MAX_429_RETRIES) {
          logger.info(`[TTS] Telegram rate limit; retrying audio reply in ${retryAfterMs}ms`, {
            sessionId,
          });
          await new Promise((resolve) => setTimeout(resolve, retryAfterMs + 100));
          continue;
        }
        throw error;
      }
      if (attempt < MAX_429_RETRIES && classifyTelegramDeliveryError(error) === "ambiguous") {
        continue;
      }
      throw error;
    }
  }
}

export async function convertForDelivery(
  speech: TtsResult,
  targetFormat: TtsAudioFormat,
  sessionId: string,
  convert: typeof convertAudio,
): Promise<TtsResult> {
  try {
    return await convert(speech.buffer, speech.mimeType, targetFormat);
  } catch (error) {
    logger.warn(
      `[TTS] Audio conversion to ${targetFormat} failed for session ${sessionId}; sending original ${speech.mimeType}`,
      error,
    );
    return speech;
  }
}
