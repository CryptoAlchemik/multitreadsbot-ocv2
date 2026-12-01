import { InlineKeyboard, InputFile } from "grammy";
import { config, type TtsAudioFormat } from "../../config.js";
import { t } from "../../i18n/index.js";
import { logger } from "../../utils/logger.js";
import type { SessionRoute } from "../../session/route.js";
import { getThreadSendOptions } from "../scope.js";
import {
  synthesizeSpeech as defaultSynthesizeSpeech,
  TtsProviderError,
} from "../../tts/client.js";
import { convertAudio as defaultConvertAudio } from "../../tts/audio-converter.js";
import {
  resolveTtsKeyLease,
  recordTtsRateLimit,
  TTS_CALLBACK_PREFIX,
  TTS_ACTION_CHOOSE,
  TTS_ACTION_RETRY,
} from "../../tts/gemini-pool.js";
import { formatCooldownAvailability } from "../../book/key-cooldown-time.js";
import {
  convertForDelivery,
  deliverSpeech,
  recordSentAudio,
} from "./send-tts-response.js";
import {
  registerRetryOperation,
  releaseRetryOperation,
  renewRetryOperation,
  consumeRetryOperation,
  invalidateRetryOperation,
  getRetryOperation,
} from "../../tts/retry-registry.js";

export type GeminiOrchestrationOutcome =
  | { outcome: "success"; chunkCount: number }
  | { outcome: "rate_limited"; keyId: string; cooldownUntil: string; source: string; retryToken?: string }
  | { outcome: "selected_key_missing"; keyId?: string }
  | { outcome: "catalog_unavailable" }
  | { outcome: "cooldown_store_unavailable" }
  | { outcome: "cooldown_persist_failed" }
  | { outcome: "provider_failure"; status?: number }
  | { outcome: "retry_expired" }
  | { outcome: "retry_denied" }
  | { outcome: "retry_already_claimed" };

export interface TelegramAudioApi {
  sendAudio: (chatId: number, audio: InputFile, other?: Record<string, unknown>) => Promise<unknown>;
  sendVoice?: (chatId: number, voice: InputFile, other?: Record<string, unknown>) => Promise<unknown>;
  sendMessage: (chatId: number, text: string, other?: Record<string, unknown>) => Promise<unknown>;
  editMessageReplyMarkup?: (chatId: number, messageId: number, other?: Record<string, unknown>) => Promise<unknown>;
}

export interface OrchestrateGeminiTtsParams {
  api: TelegramAudioApi;
  sessionRoute: SessionRoute;
  chatId: number;
  threadId: number | null;
  actorId?: number;
  chunks: string[];
  startingChunkIndex?: number;
  retryToken?: string;
  synthesizeSpeech?: typeof defaultSynthesizeSpeech;
  audioFormat?: TtsAudioFormat;
  convertAudio?: typeof defaultConvertAudio;
  now?: number;
  onAudioMessage?: (messageId: number) => Promise<void>;
  durableRecord?: (messageId: number) => Promise<void>;
}

export function buildRetryKeyboard(token: string): InlineKeyboard {
  return new InlineKeyboard()
    .text(t("tts.key.choose_button"), `${TTS_CALLBACK_PREFIX}${TTS_ACTION_CHOOSE}:${token}`)
    .text(t("tts.key.retry_button"), `${TTS_CALLBACK_PREFIX}${TTS_ACTION_RETRY}:${token}`);
}

export async function orchestrateGeminiTts({
  api,
  sessionRoute,
  chatId,
  threadId,
  actorId,
  chunks,
  startingChunkIndex = 0,
  retryToken,
  synthesizeSpeech = defaultSynthesizeSpeech,
  audioFormat = config.tts.audioFormat,
  convertAudio = defaultConvertAudio,
  now = Date.now(),
  onAudioMessage,
  durableRecord,
}: OrchestrateGeminiTtsParams): Promise<GeminiOrchestrationOutcome> {
  const lease = await resolveTtsKeyLease(now);
  const threadOptions = { ...getThreadSendOptions(threadId) };

  if (!lease.ok) {
    if (lease.reason === "selected_key_missing") {
      if (retryToken) invalidateRetryOperation(retryToken);
      await api.sendMessage(chatId, t("tts.key.missing"), threadOptions).catch(() => undefined);
      return { outcome: "selected_key_missing", keyId: lease.keyId };
    }
    if (lease.reason === "catalog_unavailable") {
      if (retryToken) invalidateRetryOperation(retryToken);
      await api.sendMessage(chatId, t("tts.key.catalog_unavailable"), threadOptions).catch(() => undefined);
      return { outcome: "catalog_unavailable" };
    }
    if (lease.reason === "cooldown_store_unavailable") {
      if (retryToken) invalidateRetryOperation(retryToken);
      await api.sendMessage(chatId, t("tts.key.store_unavailable"), threadOptions).catch(() => undefined);
      return { outcome: "cooldown_store_unavailable" };
    }
    if (lease.reason === "cooling") {
      if (retryToken) releaseRetryOperation(retryToken, startingChunkIndex, now);
      const until = formatCooldownAvailability(lease.cooldownUntil, config.timezone);
      const msgKey =
        lease.source === "estimated"
          ? "tts.key.cooling_error_estimated"
          : "tts.key.cooling_error_exact";
      await api.sendMessage(chatId, t(msgKey, { until }), threadOptions).catch(() => undefined);
      return {
        outcome: "rate_limited",
        keyId: lease.keyId,
        cooldownUntil: lease.cooldownUntil,
        source: lease.source,
      };
    }
  }

  const { keyId, apiKey } = lease;

  for (let i = startingChunkIndex; i < chunks.length; i++) {
    const chunk = chunks[i];
    let messageId: number | null = null;
    try {
      const synthesized = await synthesizeSpeech(chunk, { apiKeyOverride: apiKey });
      const speech = await convertForDelivery(
        synthesized,
        audioFormat,
        sessionRoute.sessionId,
        convertAudio,
      );
      messageId = await deliverSpeech(api, sessionRoute.sessionId, chatId, threadId, speech);
      if (messageId === null) {
        if (retryToken) invalidateRetryOperation(retryToken);
        await api.sendMessage(chatId, t("tts.failed"), threadOptions).catch(() => undefined);
        logger.warn("[TTS] Audio delivery returned no message ID", {
          sessionRoute,
          errorName: "DeliveryError",
          errorCategory: "ambiguous",
        });
        return { outcome: "provider_failure" };
      }

      if (retryToken) {
        releaseRetryOperation(retryToken, i + 1, now);
      }
    } catch (error) {
      logger.warn("[TTS] Failed synthesis", {
        sessionRoute,
        chunkIndex: i,
        errorName: error instanceof Error ? error.name : typeof error,
        errorCategory: error instanceof TtsProviderError ? "provider" : "unknown",
        ...(error instanceof TtsProviderError && typeof error.status === "number"
          ? { error_code: error.status }
          : {}),
      });
      const rateLimit = await recordTtsRateLimit(keyId, error, new Date(now));

      if (rateLimit.handled) {
        if (!rateLimit.durable) {
          if (retryToken) invalidateRetryOperation(retryToken);
          await api
            .sendMessage(chatId, t("tts.key.store_unavailable"), threadOptions)
            .catch(() => undefined);
          return { outcome: "cooldown_persist_failed" };
        }

        const decision = rateLimit.decision!;
        const until = formatCooldownAvailability(decision.cooldownUntil, config.timezone);
        const msgKey =
          decision.source === "estimated"
            ? "tts.key.cooling_error_estimated"
            : "tts.key.cooling_error_exact";

        const sent = (await api
          .sendMessage(chatId, t(msgKey, { until }), threadOptions)
          .catch(() => undefined)) as { message_id?: number } | undefined;

        let activeToken = retryToken;
        if (sent?.message_id && actorId) {
          const remainingText = chunks.slice(i).join("\n\n");
          if (!activeToken) {
            const registered = registerRetryOperation(
              {
                actorId,
                chatId,
                threadId,
                sourceMessageId: sent.message_id,
                sessionRoute,
                text: remainingText,
                nextChunkIndex: i,
              },
              now,
            );
            activeToken = registered ?? undefined;
          } else {
            const oldRecord = getRetryOperation(activeToken, now);
            const oldMsgId = oldRecord?.sourceMessageId;
            if (api.editMessageReplyMarkup && oldMsgId && oldMsgId !== sent.message_id) {
              await api
                .editMessageReplyMarkup(chatId, oldMsgId, { reply_markup: undefined })
                .catch(() => undefined);
            }
            renewRetryOperation(activeToken, sent.message_id, i, now);
          }

          if (activeToken && api.editMessageReplyMarkup) {
            try {
              await api.editMessageReplyMarkup(chatId, sent.message_id, {
                reply_markup: buildRetryKeyboard(activeToken),
              });
            } catch (editError) {
              logger.warn("[TTS] Failed to attach retry keyboard", editError);
              invalidateRetryOperation(activeToken);
              activeToken = undefined;
            }
          }
        } else if (activeToken) {
          invalidateRetryOperation(activeToken);
          activeToken = undefined;
        }

        return {
          outcome: "rate_limited",
          keyId,
          cooldownUntil: decision.cooldownUntil,
          source: decision.source,
          retryToken: activeToken,
        };
      }

      if (retryToken) {
        invalidateRetryOperation(retryToken);
      }
      await api
        .sendMessage(chatId, t("tts.failed"), threadOptions)
        .catch(() => undefined);
      return {
        outcome: "provider_failure",
        status: error instanceof TtsProviderError ? error.status : undefined,
      };
    }

    await recordSentAudio(messageId, i, onAudioMessage, durableRecord);
  }

  if (retryToken) {
    consumeRetryOperation(retryToken);
  }

  return { outcome: "success", chunkCount: chunks.length };
}
