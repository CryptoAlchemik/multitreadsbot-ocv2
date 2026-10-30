import type { Context } from "grammy";
import { keyboardManager } from "../keyboard/manager.js";
import { getStoredModel, selectModel } from "../model/manager.js";
import { createScopeKeyFromParams, SCOPE_CONTEXT } from "../bot/scope.js";
import { TOPIC_COLORS } from "../topic/colors.js";
import { getTranscribeSettings, setTranscribeTopic } from "../settings/manager.js";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";

export interface TranscribeTopicRef {
  chatId: number;
  threadId: number;
}

let pendingTopicCreation: Promise<TranscribeTopicRef> | null = null;

const SUPERGROUP_ID_PREFIX = "-100";

/**
 * Builds a link to a forum topic. Uses the public username when known, otherwise the
 * `t.me/c/` form for supergroups (`-100<N>` → `t.me/c/<N>`). Returns undefined when the
 * chat cannot be linked (e.g. a basic group without a username).
 */
export function buildTopicLink(params: {
  chatId: number;
  threadId: number;
  username?: string;
}): string | undefined {
  if (params.username) {
    return `https://t.me/${params.username}/${params.threadId}`;
  }
  const chatIdText = String(params.chatId);
  if (!chatIdText.startsWith(SUPERGROUP_ID_PREFIX)) {
    return undefined;
  }
  const internalId = chatIdText.slice(SUPERGROUP_ID_PREFIX.length);
  if (!/^\d+$/.test(internalId)) {
    return undefined;
  }
  return `https://t.me/c/${internalId}/${params.threadId}`;
}

/** Returns the stored transcription topic, or null if it has not been created yet. */
export function getTranscribeTopic(): TranscribeTopicRef | null {
  const { chatId, threadId } = getTranscribeSettings();
  if (chatId === undefined || threadId === undefined) {
    return null;
  }
  return { chatId, threadId };
}

/** True when the message was posted inside the transcription topic. */
export function isTranscribeTopicContext(ctx: Context): boolean {
  const topic = getTranscribeTopic();
  if (!topic || !ctx.chat) {
    return false;
  }
  const threadId = ctx.message?.message_thread_id ?? ctx.callbackQuery?.message?.message_thread_id;
  return ctx.chat.id === topic.chatId && threadId === topic.threadId;
}

/**
 * Creates the transcription topic and persists it. Concurrent calls share one creation so
 * that two `/whisper` commands cannot create two topics.
 */
export async function createTranscribeTopic(
  api: Context["api"],
  chatId: number,
): Promise<TranscribeTopicRef> {
  pendingTopicCreation ??= createAndPersistTopic(api, chatId).finally(() => {
    pendingTopicCreation = null;
  });
  return pendingTopicCreation;
}

async function createAndPersistTopic(
  api: Context["api"],
  chatId: number,
): Promise<TranscribeTopicRef> {
  const topic = await api.createForumTopic(chatId, t("transcribe.topic_name"), {
    icon_color: TOPIC_COLORS.BLUE,
  });
  const threadId = topic.message_thread_id;
  await setTranscribeTopic(chatId, threadId);
  await initializeTopicKeyboard(api, chatId, threadId);
  logger.info(`[Transcribe] Created transcription topic: chatId=${chatId}, threadId=${threadId}`);
  return { chatId, threadId };
}

/**
 * Prepares the topic's reply keyboard state. Model selection is stored explicitly so that
 * the variant buttons (`setCurrentVariant`) have a model record to update.
 */
async function initializeTopicKeyboard(
  api: Context["api"],
  chatId: number,
  threadId: number,
): Promise<void> {
  const scopeKey = createScopeKeyFromParams({
    chatId,
    threadId,
    context: SCOPE_CONTEXT.GROUP_TOPIC,
  });
  keyboardManager.initialize(api, chatId, scopeKey);
  selectModel(getStoredModel(scopeKey), scopeKey);
  await api.sendMessage(chatId, t("transcribe.topic_created"), {
    message_thread_id: threadId,
    parse_mode: "HTML",
    reply_markup: keyboardManager.getKeyboard(scopeKey),
  });
}
