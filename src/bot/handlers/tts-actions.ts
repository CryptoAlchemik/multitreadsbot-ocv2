import { Context, InlineKeyboard } from "grammy";
import { t } from "../../i18n/index.js";
import { isTtsConfigured } from "../../tts/client.js";
import {
  getPendingTtsReply,
  isSessionTtsEnabled,
  registerPendingTtsReply,
  setSessionTtsEnabled,
  type PendingTtsReply,
} from "../../tts/session-state.js";
import { isTtsEnabled } from "../../settings/manager.js";
import { speakTextForSession } from "../utils/send-tts-response.js";
import { logger } from "../../utils/logger.js";

import { isTtsRetryAction, handleTtsRetryCallback } from "./tts-retry-actions.js";

const CALLBACK_PREFIX = "tts:";
const ACTION_SAY = "say";
const ACTION_ALWAYS = "always";

function buildKeyboard(token: string, route: PendingTtsReply["route"]): InlineKeyboard {
  if (isSessionTtsEnabled(route)) {
    return new InlineKeyboard().text(
      t("tts.button.always_off"),
      `${CALLBACK_PREFIX}${ACTION_ALWAYS}:${token}`,
    );
  }

  return new InlineKeyboard()
    .text(t("tts.button.say"), `${CALLBACK_PREFIX}${ACTION_SAY}:${token}`)
    .text(t("tts.button.always"), `${CALLBACK_PREFIX}${ACTION_ALWAYS}:${token}`);
}

/**
 * Registers a final reply for the voice buttons and returns the inline keyboard to attach,
 * or null when buttons make no sense (TTS unavailable or already voiced globally).
 */
export function createTtsReplyKeyboard(reply: PendingTtsReply): InlineKeyboard | null {
  if (!isTtsConfigured() || isTtsEnabled()) {
    return null;
  }

  const token = registerPendingTtsReply(reply);
  return buildKeyboard(token, reply.route);
}

export async function handleTtsCallback(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data?.startsWith(CALLBACK_PREFIX)) {
    return false;
  }

  const [, action, token] = data.split(":");
  if (action && isTtsRetryAction(action)) {
    return handleTtsRetryCallback(ctx);
  }

  const reply = token ? getPendingTtsReply(token) : undefined;
  if (!reply) {
    await ctx.answerCallbackQuery({ text: t("tts.button.expired"), show_alert: true });
    return true;
  }

  if (action === ACTION_ALWAYS) {
    const enabled = !isSessionTtsEnabled(reply.route);
    setSessionTtsEnabled(reply.route, enabled);
    await ctx.answerCallbackQuery({
      text: t(enabled ? "tts.session.enabled" : "tts.session.disabled"),
    });
    await ctx
      .editMessageReplyMarkup({ reply_markup: buildKeyboard(token, reply.route) })
      .catch((error) => logger.debug("[TTS] Failed to refresh voice buttons", error));
    return true;
  }

  if (action !== ACTION_SAY) {
    return false;
  }

  if (!isTtsConfigured()) {
    await ctx.answerCallbackQuery({ text: t("tts.not_configured"), show_alert: true });
    return true;
  }

  await ctx.answerCallbackQuery({ text: t("tts.button.generating") });
  await speakTextForSession({
    api: ctx.api,
    sessionRoute: reply.route,
    chatId: reply.chatId,
    threadId: reply.threadId,
    actorId: ctx.from?.id,
    text: reply.text,
  });
  return true;
}
