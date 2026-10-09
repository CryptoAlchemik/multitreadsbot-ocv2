import { InputFile } from "grammy";
import { getThreadSendOptions } from "../scope.js";
import { consumePromptResponseMode } from "../handlers/prompt.js";
import { isTtsConfigured, synthesizeSpeech, type TtsResult } from "../../tts/client.js";
import { convertAudio } from "../../tts/audio-converter.js";
import { config, type TtsAudioFormat } from "../../config.js";
import type { SessionRoute } from "../../session/route.js";
import { t } from "../../i18n/index.js";
import { logger } from "../../utils/logger.js";
import { getTelegramRetryAfterMs } from "./send-with-markdown-fallback.js";

const MAX_TTS_INPUT_CHARS = 4_000;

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
  text: string;
  consumeResponseMode?: (route: SessionRoute) => "text_only" | "text_and_tts" | null;
  isTtsConfigured?: () => boolean;
  synthesizeSpeech?: (text: string) => Promise<TtsResult>;
  audioFormat?: TtsAudioFormat;
  convertAudio?: typeof convertAudio;
}

export async function sendTtsResponseForSession({
  api,
  sessionRoute,
  chatId,
  threadId,
  text,
  consumeResponseMode: consumeResponseModeImpl = consumePromptResponseMode,
  isTtsConfigured: isTtsConfiguredImpl = isTtsConfigured,
  synthesizeSpeech: synthesizeSpeechImpl = synthesizeSpeech,
  audioFormat = config.tts.audioFormat,
  convertAudio: convertAudioImpl = convertAudio,
}: SendTtsResponseParams): Promise<boolean> {
  const responseMode = consumeResponseModeImpl(sessionRoute);
  if (responseMode !== "text_and_tts") {
    return false;
  }

  const normalizedText = text.trim();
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

  try {
    const synthesized = await synthesizeSpeechImpl(normalizedText);
    const speech = await convertForDelivery(
      synthesized,
      audioFormat,
      sessionRoute.sessionId,
      convertAudioImpl,
    );
    const sessionId = sessionRoute.sessionId;
    const sendVoice = speech.mimeType === "audio/ogg" ? api.sendVoice : undefined;
    const options = { ...getThreadSendOptions(threadId) };

    if (sendVoice) {
      try {
        await sendWithRateLimitRetry(sessionId, () =>
          sendVoice.call(api, chatId, new InputFile(speech.buffer, speech.filename), options),
        );
      } catch (error) {
        logger.warn(`[TTS] sendVoice failed; falling back to sendAudio`, { chatId, error });
        await sendWithRateLimitRetry(sessionId, () =>
          api.sendAudio(chatId, new InputFile(speech.buffer, speech.filename), options),
        );
      }
    } else {
      await sendWithRateLimitRetry(sessionId, () =>
        api.sendAudio(chatId, new InputFile(speech.buffer, speech.filename), options),
      );
    }

    logger.info(`[TTS] Sent audio reply for session ${sessionId}`);
    return true;
  } catch (error) {
    logger.warn(`[TTS] Failed to send audio reply for session ${sessionRoute.sessionId}`, error);

    await api
      .sendMessage(chatId, t("tts.failed"), {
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

async function sendWithRateLimitRetry(
  sessionId: string,
  send: () => Promise<unknown>,
): Promise<void> {
  while (true) {
    try {
      await send();
      return;
    } catch (error) {
      const retryAfterMs = getTelegramRetryAfterMs(error);
      if (!retryAfterMs) {
        throw error;
      }

      logger.info(`[TTS] Telegram rate limit; retrying audio reply in ${retryAfterMs}ms`, {
        sessionId,
      });
      await new Promise((resolve) => setTimeout(resolve, retryAfterMs + 100));
    }
  }
}

async function convertForDelivery(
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
