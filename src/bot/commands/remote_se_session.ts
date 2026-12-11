import { InlineKeyboard, type Context } from "grammy";
import { getStoredAgent, resolveProjectAgent } from "../../agent/manager.js";
import { clearAllInteractionState } from "../../interaction/cleanup.js";
import { INTERACTION_CLEAR_REASON } from "../../interaction/constants.js";
import type { InteractionState } from "../../interaction/types.js";
import { t } from "../../i18n/index.js";
import { keyboardManager } from "../../keyboard/manager.js";
import { getStoredModel } from "../../model/manager.js";
import { pinnedMessageManager } from "../../pinned/manager.js";
import { getClientForScope } from "../../server/client-scope.js";
import { formatServerLabel } from "../../server/labels.js";
import { setCurrentSession } from "../../session/manager.js";
import {
  TOPIC_SESSION_STATUS,
  clearTopicSessionBinding,
  getGroupAllowedUserIds,
  getProjectTag,
  setCurrentAgent,
  setCurrentModel,
  setCurrentProject,
  setGroupAllowedUserIds,
  setTopicSessionBinding,
} from "../../settings/manager.js";
import { summaryAggregator } from "../../summary/aggregator.js";
import { TOPIC_COLORS } from "../../topic/colors.js";
import { formatTopicTitle } from "../../topic/title-format.js";
import { getTopicBinding, registerTopicSessionBinding } from "../../topic/manager.js";
import { logger } from "../../utils/logger.js";
import { formatVariantForButton } from "../../variant/manager.js";
import { SCOPE_CONTEXT, createScopeKeyFromParams, getThreadSendOptions } from "../scope.js";
import { BOT_I18N_KEY } from "../constants.js";
import { createMainKeyboard, getMainKeyboardOptionsForScope } from "../utils/keyboard.js";

export type RemoteSeApprovalMode = "admin" | "local";

type RemoteSessionCreationOptions = {
  readonly scopeKey: string;
  readonly approvalMode: RemoteSeApprovalMode;
  readonly ensureEventSubscription: (serverId: string, directory: string) => Promise<void>;
};

export async function createRemoteSession(
  ctx: Context,
  state: InteractionState,
  options: RemoteSessionCreationOptions,
): Promise<boolean> {
  const {
    projectId,
    projectWorktree,
    targetChatId,
    allowedUserIds,
    allowedCommands,
    originChatId,
    originThreadId,
  } = state.metadata;
  if (
    typeof projectId !== "string" ||
    typeof projectWorktree !== "string" ||
    typeof targetChatId !== "number" ||
    !Array.isArray(allowedUserIds) ||
    typeof originChatId !== "number"
  ) {
    return false;
  }
  await ctx.answerCallbackQuery();
  await ctx.editMessageText(t("remote_se.creating"));
  try {
    const { client, serverId, server } = await getClientForScope(options.scopeKey);
    const session = await client.session.create({ location: { directory: projectWorktree } });
    const sessionTitle = session.title ?? t("session.default_title");

    const topicTitle = formatTopicTitle(
      sessionTitle,
      sessionTitle,
      getProjectTag(serverId, projectWorktree),
    );
    const topic = await ctx.api.createForumTopic(targetChatId, topicTitle, {
      icon_color: TOPIC_COLORS.BLUE,
    });
    const topicScopeKey = createScopeKeyFromParams({
      chatId: targetChatId,
      threadId: topic.message_thread_id,
      context: SCOPE_CONTEXT.GROUP_TOPIC,
    });
    setCurrentProject({ id: projectId, worktree: projectWorktree, serverId }, topicScopeKey);
    setCurrentSession(
      { id: session.id, title: sessionTitle, directory: projectWorktree, serverId },
      topicScopeKey,
    );
    setCurrentAgent(
      await resolveProjectAgent(getStoredAgent(options.scopeKey), options.scopeKey),
      topicScopeKey,
    );
    setCurrentModel(getStoredModel(options.scopeKey), topicScopeKey);
    registerTopicSessionBinding({
      serverId,
      scopeKey: topicScopeKey,
      chatId: targetChatId,
      threadId: topic.message_thread_id,
      sessionId: session.id,
      projectId,
      projectWorktree,
      topicName: topicTitle,
      status: TOPIC_SESSION_STATUS.ACTIVE,
    });
    const remoteUserIds = allowedUserIds.filter(
      (value): value is number => typeof value === "number",
    );
    // Access is granted per group so it survives /end of this topic and covers new topics.
    setGroupAllowedUserIds(targetChatId, [
      ...getGroupAllowedUserIds(targetChatId),
      ...remoteUserIds,
    ]);
    const binding = getTopicBinding(targetChatId, topic.message_thread_id);
    if (binding) {
      setTopicSessionBinding(`${targetChatId}:${topic.message_thread_id}`, {
        ...binding,
        isRemote: true,
        allowedUserIds: remoteUserIds,
        allowedCommands: Array.isArray(allowedCommands)
          ? allowedCommands.filter((command): command is string => typeof command === "string")
          : undefined,
        originChatId,
        originThreadId: typeof originThreadId === "number" ? originThreadId : null,
        approvalMode: options.approvalMode,
      });
    }
    await options.ensureEventSubscription(serverId, projectWorktree);
    summaryAggregator.setSession({ serverId, sessionId: session.id });
    clearAllInteractionState(INTERACTION_CLEAR_REASON.SESSION_CREATED, topicScopeKey);
    clearAllInteractionState(INTERACTION_CLEAR_REASON.SESSION_CREATED, options.scopeKey);
    if (!pinnedMessageManager.isInitialized(topicScopeKey)) {
      pinnedMessageManager.initialize(
        ctx.api,
        targetChatId,
        topicScopeKey,
        topic.message_thread_id,
      );
    }
    keyboardManager.initialize(ctx.api, targetChatId, topicScopeKey);
    const model = getStoredModel(topicScopeKey);
    const agent = await resolveProjectAgent(getStoredAgent(topicScopeKey), topicScopeKey);
    const keyboard = createMainKeyboard(
      agent,
      model,
      undefined,
      formatVariantForButton(model.variant || "default"),
      getMainKeyboardOptionsForScope(topicScopeKey),
    );
    await ctx.api.sendMessage(
      targetChatId,
      `${t(BOT_I18N_KEY.NEW_TOPIC_CREATED, { title: sessionTitle, sessionId: session.id })}\n${formatServerLabel(server)}`,
      {
        ...getThreadSendOptions(topic.message_thread_id),
        reply_markup: keyboard,
      },
    );
    await ctx.editMessageText(
      t("remote_se.success", { chatId: targetChatId, topicId: topic.message_thread_id }),
    );
    return true;
  } catch (error) {
    logger.warn("[RemoteSe] Failed to create remote session", error);
    const message = error instanceof Error ? error.message : t("callback.processing_error");
    const retryKeyboard = new InlineKeyboard()
      .text(t("remote_se.button.retry"), `remote_se:mode:${options.approvalMode}`)
      .row()
      .text(t("inline.button.cancel"), "remote_se:action:cancel");
    try {
      await ctx.editMessageText(t("remote_se.creation_failed", { error: message }), {
        reply_markup: retryKeyboard,
      });
    } catch (editError) {
      logger.warn("[RemoteSe] Failed to replace creation progress message with error", editError);
    }
    return true;
  }
}

export function deleteRemoteSessionBinding(chatId: number, threadId: number): void {
  clearTopicSessionBinding(`${chatId}:${threadId}`, "remote_se_removed");
  logger.info("[RemoteSe] Removed remote session binding", { chatId, threadId });
}
