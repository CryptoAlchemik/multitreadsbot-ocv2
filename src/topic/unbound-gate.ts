import { logger } from "../utils/logger.js";
import { t } from "../i18n/index.js";
import type { I18nKey } from "../i18n/en.js";
import { BOT_I18N_KEY } from "../bot/constants.js";
import { getThreadSendOptions } from "../bot/scope.js";
import {
  createTopicLedgerKey,
  getTopicLedgerLastEvent,
  TOPIC_LEDGER_EVENT,
} from "../settings/topic-ledger.js";
import { restoreLostTopicBinding } from "./reconcile-startup.js";

/**
 * Topic with a binding but no attached session. Replies only when the ledger records an
 * intentional unbind or a move; with no such record the topic stays silent.
 */
export async function answerTopicWithoutSession(
  chatId: number,
  threadId: number,
  reply: (text: string, options: { message_thread_id?: number }) => Promise<unknown>,
): Promise<void> {
  const last = getTopicLedgerLastEvent(chatId, threadId);
  if (last?.event !== TOPIC_LEDGER_EVENT.UNBOUND) {
    logger.debug(`[TopicLedger] Binding without session for topic ${createTopicLedgerKey(chatId, threadId)}, ignoring silently`);
    return;
  }
  await reply(unboundReplyText(chatId, threadId), getThreadSendOptions(threadId));
}

export type UnboundTopicDecision = "silent" | "unbound" | "moved_away" | "restored" | "unavailable";

/** Reply key for an unbound topic: moved-away text when the session moved to another topic. */
export function unboundReplyKeyFor(chatId: number, threadId: number): I18nKey {
  const last = getTopicLedgerLastEvent(chatId, threadId);
  if (last?.event === TOPIC_LEDGER_EVENT.UNBOUND && last.movedToThreadId !== undefined) {
    return BOT_I18N_KEY.TOPIC_MOVED_AWAY;
  }
  return BOT_I18N_KEY.TOPIC_UNBOUND;
}

export function unboundReplyText(chatId: number, threadId: number): string {
  const key = unboundReplyKeyFor(chatId, threadId);
  if (key === BOT_I18N_KEY.TOPIC_MOVED_AWAY) {
    const last = getTopicLedgerLastEvent(chatId, threadId);
    return t(key, { threadId: last?.movedToThreadId ?? "" });
  }
  return t(key);
}

/**
 * Decides what to do with a message in a topic that has no binding, from the last ledger event:
 * no entry -> silent; intentional unbound or created -> generic/moved-away reply;
 * binding event -> try restore, otherwise the generic reply (WARN is logged by restore).
 */
export async function decideUnboundTopic(
  chatId: number,
  threadId: number,
): Promise<UnboundTopicDecision> {
  const last = getTopicLedgerLastEvent(chatId, threadId);
  if (!last) {
    return "silent";
  }
  if (last.event === TOPIC_LEDGER_EVENT.UNBOUND) {
    return last.movedToThreadId !== undefined ? "moved_away" : "unbound";
  }
  if (last.event === TOPIC_LEDGER_EVENT.CREATED) {
    return "unbound";
  }
  const outcome = await restoreLostTopicBinding(chatId, threadId);
  if (outcome === "restored") {
    return "restored";
  }
  // Server unreachable: the binding is neither restored nor declared unbound; retry later.
  return outcome === "unknown" ? "unavailable" : "unbound";
}

/**
 * Applies the gate. Returns true when the message must stop here (silent or answered).
 * Returns false when the binding was restored and normal handling continues.
 */
export async function answerUnboundTopic(
  chatId: number,
  threadId: number,
  reply: (text: string, options: { message_thread_id?: number }) => Promise<unknown>,
  onUnavailable?: (serverId: string) => Promise<void>,
): Promise<boolean> {
  const decision = await decideUnboundTopic(chatId, threadId);
  if (decision === "restored") {
    return false;
  }
  const topicKey = createTopicLedgerKey(chatId, threadId);
  if (decision === "unavailable") {
    if (onUnavailable) {
      logger.warn(`[TopicLedger] Topic ${topicKey} not restored: server unavailable, handing over to the offline queue`);
      await onUnavailable(getTopicLedgerLastEvent(chatId, threadId)?.serverId ?? "default");
      return true;
    }
    logger.warn(`[TopicLedger] Topic ${topicKey} not restored: server unavailable, no reply`);
    return true;
  }
  if (decision === "silent") {
    logger.debug(`[TopicLedger] No ledger entry for topic ${topicKey}, ignoring silently`);
    return true;
  }
  logger.info(`[TopicLedger] Topic ${topicKey} is unbound (${decision}), replying with hint`);
  await reply(unboundReplyText(chatId, threadId), getThreadSendOptions(threadId));
  return true;
}
