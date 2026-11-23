import type { Context } from "grammy";
import { setCurrentSession, type SessionInfo } from "../../session/manager.js";
import { syncModelFromSession } from "../../model/manager.js";
import { getCurrentProject, setCurrentModel, setCurrentProject } from "../../settings/manager.js";
import { clearAllInteractionState } from "../../interaction/cleanup.js";
import { INTERACTION_CLEAR_REASON } from "../../interaction/constants.js";
import { summaryAggregator } from "../../summary/aggregator.js";
import { pinnedMessageManager } from "../../pinned/manager.js";
import { keyboardManager } from "../../keyboard/manager.js";
import { ensureActiveInlineMenu } from "../handlers/inline-menu.js";
import { logger } from "../../utils/logger.js";
import { safeBackgroundTask } from "../../utils/safe-background-task.js";
import { t } from "../../i18n/index.js";
import { GLOBAL_SCOPE_KEY, getScopeFromContext, getScopeKeyFromContext, getThreadSendOptions } from "../scope.js";
import { BOT_I18N_KEY, CHAT_TYPE, TELEGRAM_ERROR_MARKER } from "../constants.js";
import { getClientForScope } from "../../server/client-scope.js";
import { formatServerLabel } from "../../server/labels.js";
import { createProjectInfoFromWorktree } from "../../project/manager.js";
import { getGitWorktreeContext } from "../../git/worktree.js";
import { sendSessionPreview } from "./sessions-preview.js";
import { handleSessionPageCallback, isGeneralForumScope, isSessionListCallback } from "./sessions-list.js";
import { parseSessionIdCallback, SESSION_CALLBACK_PREFIX } from "./sessions-callbacks.js";
import { selectSessionFromGeneral } from "./session-topic-selection.js";

function getErrorText(error: unknown): string {
  if (error instanceof Error) return error.message.toLowerCase();
  const description = typeof error === "object" && error !== null ? Reflect.get(error, "description") : null;
  if (typeof description === "string") return description.toLowerCase();
  return String(error).toLowerCase();
}

function clearInteractionWithScope(reason: string, scopeKey: string): void {
  clearAllInteractionState(reason, ...(scopeKey === GLOBAL_SCOPE_KEY ? [] : [scopeKey]));
}

export async function handleSessionSelect(ctx: Context): Promise<boolean> {
  const scopeKey = getScopeKeyFromContext(ctx);
  const scope = getScopeFromContext(ctx);
  const usePinned = ctx.chat?.type !== CHAT_TYPE.PRIVATE;
  const callbackQuery = ctx.callbackQuery;
  if (!callbackQuery?.data || !callbackQuery.data.startsWith(SESSION_CALLBACK_PREFIX)) return false;
  const sessionId = parseSessionIdCallback(callbackQuery.data);
  if (!(await ensureActiveInlineMenu(ctx, "session"))) return true;
  if (isSessionListCallback(callbackQuery.data)) return handleSessionPageCallback(ctx);

  try {
    const currentProject = getCurrentProject(scopeKey);
    if (!currentProject && !isGeneralForumScope(ctx)) {
      clearInteractionWithScope("session_select_project_missing", scopeKey);
      await ctx.answerCallbackQuery();
      await ctx.reply(t("sessions.select_project_first"), getThreadSendOptions(scope?.threadId ?? null));
      return true;
    }
    if (!sessionId) {
      await ctx.answerCallbackQuery({ text: t("callback.processing_error") });
      return true;
    }
    const { client, serverId, server } = await getClientForScope(scopeKey);
    const session = await client.session.get({ sessionID: sessionId });
    const sessionTitle = session.title ?? t("session.untitled_title");
    if (currentProject && !isGeneralForumScope(ctx)) {
      const worktrees = (await getGitWorktreeContext(currentProject.worktree))?.worktrees ?? [];
      const isAllowedDirectory = worktrees.length > 0
        ? worktrees.some(({ path }) => path === session.location.directory)
        : session.location.directory === currentProject.worktree;
      if (!isAllowedDirectory) {
        await ctx.answerCallbackQuery({ text: t("sessions.select_error") });
        return true;
      }
    }
    if (ctx.chat && isGeneralForumScope(ctx)) return selectSessionFromGeneral(ctx, {
      client, serverId, server, scopeKey, scope, currentProject, session, sessionTitle,
    });
    if (!currentProject) {
      clearInteractionWithScope("session_select_project_missing", scopeKey);
      await ctx.answerCallbackQuery();
      await ctx.reply(t("sessions.select_project_first"), getThreadSendOptions(scope?.threadId ?? null));
      return true;
    }
    const sessionProject = getProjectInfo(currentProject, session.location.directory, serverId);
    await selectSessionInScope(ctx, {
      client, serverId, server, scopeKey, scope, currentProject: sessionProject, session, sessionTitle, usePinned,
    });
  } catch (error) {
    clearInteractionWithScope(INTERACTION_CLEAR_REASON.SESSION_SELECT_ERROR, scopeKey);
    logger.error("[Sessions] Error selecting session:", error);
    const errorText = getErrorText(error);
    await ctx.answerCallbackQuery();
    if (errorText.includes(TELEGRAM_ERROR_MARKER.NOT_ENOUGH_RIGHTS_CREATE_TOPIC)) {
      await ctx.reply(t(BOT_I18N_KEY.NEW_TOPIC_CREATE_NO_RIGHTS), getThreadSendOptions(scope?.threadId ?? null));
    } else if (scope?.threadId != null) {
      await ctx.reply(t("sessions.select_error"), getThreadSendOptions(scope.threadId));
    } else {
      await ctx.reply(t("sessions.select_error"));
    }
  }
  return true;
}

type SelectionDetails = {
  client: Awaited<ReturnType<typeof getClientForScope>>["client"];
  serverId: string;
  server: Awaited<ReturnType<typeof getClientForScope>>["server"];
  scopeKey: string;
  scope: ReturnType<typeof getScopeFromContext>;
  currentProject: NonNullable<ReturnType<typeof getCurrentProject>>;
  session: Awaited<ReturnType<Awaited<ReturnType<typeof getClientForScope>>["client"]["session"]["get"]>>;
  sessionTitle: string;
};

function getProjectInfo(project: NonNullable<ReturnType<typeof getCurrentProject>>, directory: string, serverId: string) {
  return project.worktree === directory ? { ...project, serverId } : createProjectInfoFromWorktree(directory, serverId);
}

async function selectSessionInScope(
  ctx: Context,
  details: SelectionDetails & { usePinned: boolean },
): Promise<void> {
  const { client, serverId, server, scopeKey, scope, currentProject, session, sessionTitle, usePinned } = details;
  const project = getProjectInfo(currentProject, session.location.directory, serverId);
  setCurrentProject(project, scopeKey);
  const sessionInfo: SessionInfo = { serverId, id: session.id, title: sessionTitle, directory: session.location.directory };
  setCurrentSession(sessionInfo, scopeKey);
  setCurrentModel(await syncModelFromSession(scopeKey, sessionInfo, project.worktree, scopeKey), scopeKey);
  summaryAggregator.setSession({ serverId, sessionId: session.id });
  clearInteractionWithScope(INTERACTION_CLEAR_REASON.SESSION_SWITCHED, scopeKey);
  await ctx.answerCallbackQuery();
  let loadingMessageId: number | null = null;
  if (ctx.chat) {
    try {
      loadingMessageId = (await ctx.api.sendMessage(ctx.chat.id, t("sessions.loading_context"),
        getThreadSendOptions(scope?.threadId ?? null))).message_id;
    } catch (error) { logger.error("[Sessions] Failed to send loading message:", error); }
  }
  if (usePinned && !pinnedMessageManager.isInitialized(scopeKey) && ctx.chat) {
    pinnedMessageManager.initialize(ctx.api, ctx.chat.id, scopeKey, scope?.threadId ?? null);
  }
  if (ctx.chat) keyboardManager.initialize(ctx.api, ctx.chat.id, scopeKey);
  if (usePinned && pinnedMessageManager.getContextLimit(scopeKey) === 0) await pinnedMessageManager.refreshContextLimit(scopeKey);
  if (usePinned) {
    try {
      await pinnedMessageManager.onSessionChange(session.id, sessionTitle, scopeKey);
      await pinnedMessageManager.loadContextFromHistory(session.id, project.worktree, scopeKey);
    } catch (error) { logger.error("[Bot] Error initializing pinned message:", error); }
  }
  if (ctx.chat) {
    const contextInfo = (usePinned ? pinnedMessageManager.getContextInfo(scopeKey) : null) ?? keyboardManager.getContextInfo(scopeKey);
    if (contextInfo) keyboardManager.updateContext(contextInfo.tokensUsed, contextInfo.tokensLimit, scopeKey);
    else if (usePinned && pinnedMessageManager.getContextLimit(scopeKey) > 0) keyboardManager.updateContext(0, pinnedMessageManager.getContextLimit(scopeKey), scopeKey);
    if (loadingMessageId) {
      try { await ctx.api.deleteMessage(ctx.chat.id, loadingMessageId); }
      catch (error) { logger.debug("[Sessions] Failed to delete loading message:", error); }
    }
    try {
      await ctx.api.sendMessage(ctx.chat.id, `${t("sessions.selected", { title: sessionTitle })}\n${formatServerLabel(server)}`,
        { reply_markup: keyboardManager.getKeyboard(scopeKey), ...getThreadSendOptions(scope?.threadId ?? null) });
    } catch (error) { logger.error("[Sessions] Failed to send selection message:", error); }
    safeBackgroundTask({
      taskName: "sessions.sendPreview",
      task: () => sendSessionPreview({
        api: ctx.api,
        chatId: ctx.chat!.id,
        threadId: scope?.threadId ?? null,
        messageId: null,
        sessionId: session.id,
        directory: project.worktree,
        client,
      }),
    });
  }
  await ctx.deleteMessage().catch(() => {});
}
