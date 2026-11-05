import type { Context } from "grammy";
import { config } from "../../config.js";
import { t } from "../../i18n/index.js";
import { logger } from "../../utils/logger.js";
import {
  getRetryOperation,
  claimRetryOperation,
  releaseRetryOperation,
} from "../../tts/retry-registry.js";
import { validateSessionRouteBinding } from "../../session/route-validator.js";
import {
  TTS_CALLBACK_PREFIX,
  TTS_ACTION_CHOOSE,
  TTS_ACTION_SET_KEY,
  TTS_ACTION_RETRY,
  TTS_ACTION_BACK,
  buildTtsKeyChooserKeyboard,
  resolveTtsKeyLease,
} from "../../tts/gemini-pool.js";
import {
  getGlobalTtsGeminiKeyId,
  setGlobalTtsGeminiKeyId,
} from "../../settings/manager.js";
import { loadCatalogForConfig } from "../../book/key-gate.js";
import { formatCooldownAvailability } from "../../book/key-cooldown-time.js";
import {
  orchestrateGeminiTts,
  buildRetryKeyboard,
} from "../utils/tts-gemini-orchestrator.js";
import { splitTextForTts } from "../utils/send-tts-response.js";

import { convertAudio as defaultConvertAudio } from "../../tts/audio-converter.js";
import {
  synthesizeSpeech as defaultSynthesizeSpeech,
} from "../../tts/client.js";

const RETRY_ACTIONS = new Set<string>([
  TTS_ACTION_CHOOSE,
  TTS_ACTION_SET_KEY,
  TTS_ACTION_RETRY,
  TTS_ACTION_BACK,
]);

export function isTtsRetryAction(action: string): boolean {
  return RETRY_ACTIONS.has(action);
}

export interface HandleTtsRetryDeps {
  synthesizeSpeech?: typeof defaultSynthesizeSpeech;
  convertAudio?: typeof defaultConvertAudio;
}

export async function handleTtsRetryCallback(
  ctx: Context,
  explicitAction?: string,
  explicitToken?: string,
  explicitKeyId?: string,
  deps?: HandleTtsRetryDeps,
): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data?.startsWith(TTS_CALLBACK_PREFIX) && !explicitAction) {
    return false;
  }

  const [, rawAction, rawToken, rawKeyId] = data ? data.split(":") : [];
  const action = explicitAction ?? rawAction;
  const token = explicitToken ?? rawToken;
  const keyId = explicitKeyId ?? rawKeyId;

  if (!action || !isTtsRetryAction(action) || !token) {
    return false;
  }

  // 1. Authentication check: ctx.from must exist
  if (!ctx.from) {
    logger.warn("[TtsRetry] Callback denied: ctx.from is absent");
    await ctx.answerCallbackQuery({ text: t("tts.retry.unauthorized"), show_alert: true });
    return true;
  }

  // 2. Token lookup in volatile memory
  const op = getRetryOperation(token);
  if (!op) {
    logger.warn("[TtsRetry] Callback denied: operation expired or unknown token");
    await ctx.answerCallbackQuery({ text: t("tts.retry.expired"), show_alert: true });
    return true;
  }

  // 3. Actor authorization: must equal captured actor AND be in live allowedUserIds
  const callerId = ctx.from.id;
  const isAllowed = config.telegram.allowedUserIds.includes(callerId);
  if (callerId !== op.actorId || !isAllowed) {
    logger.warn("[TtsRetry] Callback denied: unauthorized actor", {
      callerId,
      opActorId: op.actorId,
      isAllowed,
    });
    await ctx.answerCallbackQuery({ text: t("tts.retry.unauthorized"), show_alert: true });
    return true;
  }

  // 4. Chat and Thread equality
  const callbackChatId = ctx.chat?.id;
  const callbackThreadId = ctx.callbackQuery?.message?.message_thread_id ?? null;
  if (callbackChatId !== op.chatId || callbackThreadId !== op.threadId) {
    logger.warn("[TtsRetry] Callback denied: chat/thread mismatch", {
      callback: { chatId: callbackChatId, threadId: callbackThreadId },
      operation: { chatId: op.chatId, threadId: op.threadId },
    });
    await ctx.answerCallbackQuery({ text: t("tts.retry.route_transferred"), show_alert: true });
    return true;
  }

  // 5. Source message ID equality
  const callbackMessageId = ctx.callbackQuery?.message?.message_id;
  if (callbackMessageId !== op.sourceMessageId) {
    logger.warn("[TtsRetry] Callback denied: source message ID mismatch", {
      callbackMessageId,
      sourceMessageId: op.sourceMessageId,
    });
    await ctx.answerCallbackQuery({ text: t("tts.retry.expired"), show_alert: true });
    return true;
  }

  // 6. Persisted route target and session existence validation
  const routeCheck = await validateSessionRouteBinding({
    serverId: op.sessionRoute.serverId,
    sessionId: op.sessionRoute.sessionId,
    capturedChatId: op.chatId,
    capturedThreadId: op.threadId,
    callbackChatId: op.chatId,
    callbackThreadId: op.threadId,
  });

  if (!routeCheck.ok) {
    logger.warn(`[TtsRetry] Callback denied: route check failed (${routeCheck.reason})`);
    const alertKey =
      routeCheck.reason === "route_transferred" || routeCheck.reason === "route_binding_missing"
        ? "tts.retry.route_transferred"
        : "tts.retry.route_stale";
    await ctx.answerCallbackQuery({ text: t(alertKey), show_alert: true });
    return true;
  }

  // 7. Action dispatch
  if (action === TTS_ACTION_CHOOSE) {
    try {
      const keyboard = await buildTtsKeyChooserKeyboard(token, getGlobalTtsGeminiKeyId(), Date.now());
      await ctx.answerCallbackQuery();
      await ctx.editMessageReplyMarkup({ reply_markup: keyboard }).catch(() => undefined);
    } catch (error) {
      logger.warn("[TtsRetry] Failed to load key chooser catalog", error);
      await ctx.answerCallbackQuery({ text: t("tts.key.catalog_unavailable"), show_alert: true });
    }
    return true;
  }

  if (action === TTS_ACTION_BACK) {
    const keyboard = buildRetryKeyboard(token);
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup({ reply_markup: keyboard }).catch(() => undefined);
    return true;
  }

  if (action === TTS_ACTION_SET_KEY) {
    if (!keyId) return true;
    try {
      const catalog = await loadCatalogForConfig();
      const entry = catalog.entries.find((candidate) => candidate.id === keyId);
      if (!entry) {
        await ctx.answerCallbackQuery({ text: t("tts.key.missing"), show_alert: true });
        return true;
      }
      await setGlobalTtsGeminiKeyId(keyId);
      const keyboard = await buildTtsKeyChooserKeyboard(token, keyId, Date.now());
      await ctx.answerCallbackQuery({ text: t("tts.key.selected", { name: entry.label }) });
      await ctx.editMessageReplyMarkup({ reply_markup: keyboard }).catch(() => undefined);
    } catch (error) {
      logger.warn("[TtsRetry] Failed to load key catalog or refresh chooser", error);
      await ctx.answerCallbackQuery({ text: t("tts.key.catalog_unavailable"), show_alert: true });
    }
    return true;
  }

  if (action === TTS_ACTION_RETRY) {
    const claimed = claimRetryOperation(token);
    if (!claimed) {
      logger.warn("[TtsRetry] Operation already claimed or consumed");
      await ctx.answerCallbackQuery({ text: t("tts.retry.already_claimed"), show_alert: true });
      return true;
    }

    const lease = await resolveTtsKeyLease();
    if (!lease.ok) {
      releaseRetryOperation(token, op.nextChunkIndex);
      if (lease.reason === "cooling") {
        const until = formatCooldownAvailability(lease.cooldownUntil, config.timezone);
        await ctx.answerCallbackQuery({
          text: t("tts.key.cooling_error_exact", { until }),
          show_alert: true,
        });
        return true;
      }
      if (lease.reason === "selected_key_missing") {
        await ctx.answerCallbackQuery({ text: t("tts.key.missing"), show_alert: true });
        return true;
      }
      await ctx.answerCallbackQuery({ text: t("tts.key.store_unavailable"), show_alert: true });
      return true;
    }

    await ctx.answerCallbackQuery({ text: t("tts.button.generating") });
    const chunks = splitTextForTts(op.text, 1000);
    const outcome = await orchestrateGeminiTts({
      api: ctx.api,
      sessionRoute: op.sessionRoute,
      chatId: op.chatId,
      threadId: op.threadId,
      actorId: op.actorId,
      chunks,
      startingChunkIndex: op.nextChunkIndex,
      retryToken: token,
      synthesizeSpeech: deps?.synthesizeSpeech,
      convertAudio: deps?.convertAudio,
    });

    if (outcome.outcome !== "rate_limited") {
      await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => undefined);
    }
    return true;
  }

  return false;
}
