import type { Context } from "grammy";
import { resolveProjectAgent } from "../../agent/manager.js";
import { setCurrentSession, type SessionInfo } from "../../session/manager.js";
import {
  TOPIC_SESSION_STATUS,
  getCurrentProject,
  getOrchestrationSettings,
  getProjectTag,
  setCurrentAgent,
  setCurrentModel,
  setOrchestrationSettings,
  setCurrentProject,
} from "../../settings/manager.js";
import { INTERACTION_CLEAR_REASON } from "../../interaction/constants.js";
import { clearAllInteractionState } from "../../interaction/cleanup.js";
import { summaryAggregator } from "../../summary/aggregator.js";
import { pinnedMessageManager } from "../../pinned/manager.js";
import { keyboardManager } from "../../keyboard/manager.js";
import { logger } from "../../utils/logger.js";
import { safeBackgroundTask } from "../../utils/safe-background-task.js";
import { t } from "../../i18n/index.js";
import { getStoredAgent } from "../../agent/manager.js";
import { getStoredModel, syncModelFromSession } from "../../model/manager.js";
import { createMainKeyboard, getMainKeyboardOptionsForScope } from "../utils/keyboard.js";
import { formatVariantForButton } from "../../variant/manager.js";
import { createScopeKeyFromParams, GLOBAL_SCOPE_KEY, SCOPE_CONTEXT, getThreadSendOptions } from "../scope.js";
import type { ConversationScope } from "../scope.js";
import { BOT_I18N_KEY } from "../constants.js";
import { getTopicBindingBySessionId, registerTopicSessionBinding } from "../../topic/manager.js";
import { TOPIC_COLORS } from "../../topic/colors.js";
import { formatTopicTitle, stripTopicTag } from "../../topic/title-format.js";
import { buildTopicThreadLink } from "../utils/topic-link.js";
import { getClientForScope } from "../../server/client-scope.js";
import { formatServerLabel } from "../../server/labels.js";
import { createProjectInfoFromWorktree } from "../../project/manager.js";
import { sendSessionPreview } from "./sessions-preview.js";

type TopicSelection = {
  readonly client: Awaited<ReturnType<typeof getClientForScope>>["client"];
  readonly serverId: string;
  readonly server: Awaited<ReturnType<typeof getClientForScope>>["server"];
  readonly scopeKey: string;
  readonly scope: ConversationScope | null;
  readonly currentProject: ReturnType<typeof getCurrentProject>;
  readonly session: Awaited<ReturnType<Awaited<ReturnType<typeof getClientForScope>>["client"]["session"]["get"]>>;
  readonly sessionTitle: string;
};

function clearTopicInteraction(reason: string, scopeKey: string): void {
  clearAllInteractionState(reason, ...(scopeKey === GLOBAL_SCOPE_KEY ? [] : [scopeKey]));
}

export async function selectSessionFromGeneral(ctx: Context, details: TopicSelection): Promise<boolean> {
  if (!ctx.chat) return false;
  const { client, serverId, server, scopeKey, scope, currentProject, session, sessionTitle } = details;
  const binding = getTopicBindingBySessionId(session.id);
  if (binding?.chatId === ctx.chat.id) {
    summaryAggregator.setSession({ serverId, sessionId: session.id });
    clearTopicInteraction(INTERACTION_CLEAR_REASON.SESSION_SWITCHED, scopeKey);
    clearTopicInteraction(INTERACTION_CLEAR_REASON.SESSION_SWITCHED, binding.scopeKey);
    const project = getProjectInfo(currentProject?.worktree === session.location.directory ? currentProject : undefined,
      session.location.directory, serverId);
    setCurrentProject(project, binding.scopeKey);
    setCurrentSession({ serverId, id: session.id, title: sessionTitle, directory: session.location.directory }, binding.scopeKey);
    safeBackgroundTask({
      taskName: "sessions.sendPreviewReusedTopic",
      task: () => sendSessionPreview({
        api: ctx.api,
        chatId: ctx.chat!.id,
        threadId: binding.threadId,
        messageId: null,
        sessionId: session.id,
        directory: session.location.directory,
        client,
      }),
    });
    const link = buildTopicThreadLink(ctx.chat, binding.threadId);
    if (link) {
      await ctx.answerCallbackQuery();
      await ctx.reply(`${t(BOT_I18N_KEY.SESSIONS_BOUND_TOPIC_LINK, {
        title: sessionTitle, topic: binding.topicName ?? String(binding.threadId), url: link,
      })}\n${formatServerLabel(server)}`, getThreadSendOptions(scope?.threadId ?? null));
      await ctx.deleteMessage().catch(() => {});
      return true;
    }
  }
  await createSessionTopic(ctx, details);
  return true;
}

function getProjectInfo(project: ReturnType<typeof getCurrentProject>, directory: string, serverId: string) {
  return project?.worktree === directory
    ? { ...project, serverId }
    : createProjectInfoFromWorktree(directory, serverId);
}

async function createSessionTopic(ctx: Context, details: TopicSelection): Promise<void> {
  if (!ctx.chat) return;
  const { client, serverId, server, scopeKey, scope, currentProject, session, sessionTitle } = details;
  const project = getProjectInfo(currentProject?.worktree === session.location.directory ? currentProject : undefined,
    session.location.directory, serverId);
  const projectTag = getProjectTag(serverId, project.worktree);
  const normalizedTitle = stripTopicTag(sessionTitle, projectTag);
  const title = formatTopicTitle(normalizedTitle, normalizedTitle, projectTag);
  const created = await ctx.api.createForumTopic(ctx.chat.id, title, { icon_color: TOPIC_COLORS.BLUE });
  const threadId = created.message_thread_id;
  const topicScopeKey = createScopeKeyFromParams({ chatId: ctx.chat.id, threadId, context: SCOPE_CONTEXT.GROUP_TOPIC });
  const sessionInfo: SessionInfo = { serverId, id: session.id, title: sessionTitle, directory: session.location.directory };
  setCurrentProject(project, topicScopeKey);
  setCurrentSession(sessionInfo, topicScopeKey);
  setCurrentAgent(await resolveProjectAgent(getStoredAgent(scopeKey), scopeKey), topicScopeKey);
  setCurrentModel(await syncModelFromSession(topicScopeKey, sessionInfo, project.worktree, scopeKey), topicScopeKey);
  const orchestration = getOrchestrationSettings(scopeKey);
  if (orchestration) setOrchestrationSettings(orchestration, topicScopeKey);
  registerTopicSessionBinding({
    serverId, scopeKey: topicScopeKey, chatId: ctx.chat.id, threadId,
    sessionId: session.id, projectId: project.id, projectWorktree: project.worktree,
    topicName: title, status: TOPIC_SESSION_STATUS.ACTIVE,
  });
  summaryAggregator.setSession({ serverId, sessionId: session.id });
  clearTopicInteraction(INTERACTION_CLEAR_REASON.SESSION_SWITCHED, scopeKey);
  clearTopicInteraction(INTERACTION_CLEAR_REASON.SESSION_SWITCHED, topicScopeKey);
  if (!pinnedMessageManager.isInitialized(topicScopeKey)) pinnedMessageManager.initialize(ctx.api, ctx.chat.id, topicScopeKey, threadId);
  keyboardManager.initialize(ctx.api, ctx.chat.id, topicScopeKey);
  try {
    await pinnedMessageManager.onSessionChange(session.id, sessionTitle, topicScopeKey);
    await pinnedMessageManager.loadContextFromHistory(session.id, project.worktree, topicScopeKey);
  } catch (error) { logger.error("[Sessions] Error preparing topic pinned message", error); }
  const contextInfo = pinnedMessageManager.getContextInfo(topicScopeKey) ?? keyboardManager.getContextInfo(topicScopeKey) ??
    (pinnedMessageManager.getContextLimit(topicScopeKey) > 0 ? { tokensUsed: 0, tokensLimit: pinnedMessageManager.getContextLimit(topicScopeKey) } : null);
  const model = getStoredModel(topicScopeKey);
  const agent = await resolveProjectAgent(getStoredAgent(topicScopeKey), topicScopeKey);
  const keyboard = createMainKeyboard(agent, model, contextInfo ?? undefined,
    formatVariantForButton(model.variant || "default"), getMainKeyboardOptionsForScope(topicScopeKey));
  await ctx.api.sendMessage(ctx.chat.id,
    `${t(BOT_I18N_KEY.NEW_TOPIC_CREATED, { title: sessionTitle, sessionId: session.id })}\n${formatServerLabel(server)}`,
    { ...getThreadSendOptions(threadId), reply_markup: keyboard });
  safeBackgroundTask({
    taskName: "sessions.sendPreviewCreatedTopic",
      task: () => sendSessionPreview({
        api: ctx.api,
        chatId: ctx.chat!.id,
        threadId,
        messageId: null,
        sessionId: session.id,
        directory: session.location.directory,
        client,
      }),
  });
  const topicLink = buildTopicThreadLink(ctx.chat, threadId);
  if (!topicLink) throw new Error("Unable to build topic link");
  await ctx.answerCallbackQuery();
  await ctx.reply(`${t(BOT_I18N_KEY.SESSIONS_CREATED_TOPIC_LINK, {
    title: sessionTitle, topic: title, url: topicLink,
  })}\n${formatServerLabel(server)}`, getThreadSendOptions(scope?.threadId ?? null));
  await ctx.deleteMessage().catch(() => {});
}
