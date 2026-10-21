import type { CommandContext, Context } from "grammy";
import { getClientForServer } from "../../server/client-scope.js";
import { formatServerLabel } from "../../server/labels.js";
import { clearAllInteractionState } from "../../interaction/cleanup.js";
import { clearSession, getCurrentSession } from "../../session/manager.js";
import {
  clearCurrentAgent,
  clearCurrentModel,
  clearProject,
} from "../../settings/manager.js";
import { keyboardManager } from "../../keyboard/manager.js";
import { pinnedMessageManager } from "../../pinned/manager.js";
import { summaryAggregator } from "../../summary/aggregator.js";
import { dropQueuedPromptRequestsForRoute } from "../handlers/prompt.js";
import { getTopicBindingByScopeKey, removeTopicBinding } from "../../topic/manager.js";
import { t } from "../../i18n/index.js";
import { logger } from "../../utils/logger.js";
import { GENERAL_TOPIC_THREAD_ID, SCOPE_CONTEXT, getScopeFromContext, getThreadSendOptions } from "../scope.js";

const END_COMMAND_CLEAR_REASON = "end_command_completed";
const TELEGRAM_DELETE_RIGHTS_MARKER = "not enough rights";
const TELEGRAM_TOPIC_DELETE_TIMEOUT_MS = 10_000;

class TelegramTopicDeleteTimeoutError extends Error {
  constructor() {
    super("Telegram forum topic deletion timed out");
    this.name = "TelegramTopicDeleteTimeoutError";
  }
}

function formatErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  if (typeof error === "object" && error !== null) {
    const message = Reflect.get(error, "message");
    if (typeof message === "string") {
      return message;
    }
  }

  return t("common.unknown_error");
}

function isTelegramRightsError(error: unknown): boolean {
  return formatErrorMessage(error).toLowerCase().includes(TELEGRAM_DELETE_RIGHTS_MARKER);
}

async function clearTopicLocalState(
  scopeKey: string,
  sessionId: string,
  serverId: string = "default",
): Promise<void> {
  clearAllInteractionState(END_COMMAND_CLEAR_REASON, scopeKey);
  dropQueuedPromptRequestsForRoute({ serverId, sessionId });
  summaryAggregator.clearSession({ serverId, sessionId });

  try {
    await pinnedMessageManager.clear(scopeKey);
  } catch (error) {
    logger.warn("[End] Failed to clear pinned state", { scopeKey, error });
  }

  keyboardManager.clear(scopeKey);
  clearSession(scopeKey);
  clearProject(scopeKey);
  clearCurrentAgent(scopeKey);
  clearCurrentModel(scopeKey);
}

async function deleteForumTopicWithTimeout(
  api: Context["api"],
  chatId: number,
  threadId: number,
): Promise<void> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  try {
    await Promise.race([
      api.deleteForumTopic(chatId, threadId).then(() => undefined),
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          reject(new TelegramTopicDeleteTimeoutError());
        }, TELEGRAM_TOPIC_DELETE_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

export async function endCommand(ctx: CommandContext<Context>): Promise<void> {
  const scope = getScopeFromContext(ctx);
  if (!scope || scope.context !== SCOPE_CONTEXT.GROUP_TOPIC || scope.threadId === null) {
    await ctx.reply(t("end.topic_only"), getThreadSendOptions(scope?.threadId ?? null));
    return;
  }

  const session = getCurrentSession(scope.key);
  if (!session) {
    await ctx.reply(t("end.no_active_session"), getThreadSendOptions(scope.threadId));
    return;
  }

  const binding = getTopicBindingByScopeKey(scope.key);
  if (!binding || binding.sessionId !== session.id) {
    await ctx.reply(t("end.topic_unbound"), getThreadSendOptions(scope.threadId));
    return;
  }

  const { client, server } = await getClientForServer(session.serverId ?? "default");
  await ctx.reply(`${t("end.in_progress")}\n${formatServerLabel(server)}`, getThreadSendOptions(scope.threadId));

  let archiveError: unknown = null;
  try {
    await client.session.update({
      sessionID: session.id,
      metadata: { archived: Date.now(), archivedBy: "telegram-end" },
    });
  } catch (error) {
    archiveError = error;
  }

  if (archiveError) {
    const error = archiveError;
    logger.warn("[End] Failed to archive OpenCode session", { sessionId: session.id, error });
    await ctx.reply(`${t("end.archive_error")}\n${formatServerLabel(server)}`, getThreadSendOptions(scope.threadId));
    return;
  }

  const agentmemoryStatus = t("end.agentmemory_triggered");
  const generalReport = t("end.general_report", {
    title: session.title,
    sessionId: session.id,
    agentmemory: agentmemoryStatus,
  });

  try {
    await ctx.api.sendMessage(scope.chatId, generalReport, getThreadSendOptions(GENERAL_TOPIC_THREAD_ID));
  } catch (error) {
    logger.warn("[End] Failed to send General topic report", { sessionId: session.id, error });
    await ctx.reply(`${t("end.report_error")}\n${formatServerLabel(server)}`, getThreadSendOptions(scope.threadId));
    return;
  }

  let topicDeleted = true;
  try {
    await deleteForumTopicWithTimeout(ctx.api, scope.chatId, scope.threadId);
  } catch (error) {
    topicDeleted = false;
    const messageKey = isTelegramRightsError(error)
      ? "end.topic_delete_no_rights"
      : "end.topic_delete_error";
    logger.warn("[End] Failed to delete Telegram topic", {
      sessionId: session.id,
      chatId: scope.chatId,
      threadId: scope.threadId,
      error,
    });
    await ctx.api.sendMessage(scope.chatId, t(messageKey), getThreadSendOptions(GENERAL_TOPIC_THREAD_ID));
  }

  await clearTopicLocalState(scope.key, session.id, session.serverId ?? "default");
  removeTopicBinding(scope.chatId, scope.threadId);
  logger.info("[End] Session topic ended", {
    sessionId: session.id,
    chatId: scope.chatId,
    threadId: scope.threadId,
    topicDeleted,
  });
}
