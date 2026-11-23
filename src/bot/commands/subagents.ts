import type { CommandContext, Context } from "grammy";
import { InlineKeyboard } from "grammy";
import { getClientForScope } from "../../server/client-scope.js";
import { getTopicBindingByScopeKey, getTopicBindingBySessionId, registerTopicSessionBinding } from "../../topic/manager.js";
import { getCurrentSession, setCurrentSession, type SessionInfo } from "../../session/manager.js";
import { getCurrentProject, getProjectTag, setCurrentProject, TOPIC_SESSION_STATUS } from "../../settings/manager.js";
import { createProjectInfoFromWorktree } from "../../project/manager.js";
import { summaryAggregator } from "../../summary/aggregator.js";
import { clearAllInteractionState } from "../../interaction/cleanup.js";
import {
  ensureActiveInlineMenu,
  replyWithInlineMenu,
} from "../handlers/inline-menu.js";
import { buildTopicThreadLink } from "../utils/topic-link.js";
import { formatTopicTitle } from "../../topic/title-format.js";
import { TOPIC_COLORS } from "../../topic/colors.js";
import { formatModelForButton } from "../../model/types.js";
import { loadSessionHistoryItems, truncateText } from "../../session/history.js";
import { t } from "../../i18n/index.js";
import { logger } from "../../utils/logger.js";
import {
  createScopeKeyFromParams,
  getScopeFromContext,
  getScopeKeyFromContext,
  getThreadSendOptions,
  SCOPE_CONTEXT,
} from "../scope.js";

const SUBAGENT_CALLBACK_PREFIX = "subagent:view:";
const MAX_DISPLAYED_SUBAGENTS = 20;
const MAX_TITLE_LENGTH = 50;
const MAX_BUTTON_TITLE_LENGTH = 35;
const TELEGRAM_MESSAGE_LIMIT = 4096;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatSubagentModel(child: { model?: { providerID?: string; id?: string }; agent?: string }): string {
  if (child.model?.id) {
    return formatModelForButton(child.model.providerID ?? "", child.model.id);
  }
  return child.agent ?? "subagent";
}

export async function subagentsCommand(ctx: CommandContext<Context>): Promise<void> {
  const scope = getScopeFromContext(ctx);
  if (!scope || scope.context !== SCOPE_CONTEXT.GROUP_TOPIC || scope.threadId === null) {
    await ctx.reply(t("subagents.topic_only"), getThreadSendOptions(scope?.threadId ?? null));
    return;
  }

  const binding = getTopicBindingByScopeKey(scope.key);
  const currentSession = getCurrentSession(scope.key);
  const rootSessionId = binding?.sessionId ?? currentSession?.id;

  if (!rootSessionId) {
    await ctx.reply(t("subagents.no_session"), getThreadSendOptions(scope.threadId));
    return;
  }

  try {
    const { client } = await getClientForScope(scope.key);
    const childrenResp = await client.session.list({ parentID: rootSessionId, limit: 100 });
    const children = childrenResp.data;

    if (children.length === 0) {
      await ctx.reply(t("subagents.empty"), getThreadSendOptions(scope.threadId));
      return;
    }

    let activeSessions: Record<string, unknown> = {};
    try {
      activeSessions = await client.session.active();
    } catch {
      // Ignore active call failures
    }

    const keyboard = new InlineKeyboard();
    const totalCount = children.length;
    const displayedChildren = children.slice(0, MAX_DISPLAYED_SUBAGENTS);
    const lines: string[] = [t("subagents.title", { count: totalCount }), ""];

    displayedChildren.forEach((child, index) => {
      const isActive = Boolean(activeSessions[child.id]);
      const rawTitle = child.title ?? t("session.untitled_title");
      const title = truncateText(rawTitle, MAX_TITLE_LENGTH);
      const buttonTitle = truncateText(rawTitle, MAX_BUTTON_TITLE_LENGTH);
      const model = formatSubagentModel(child);
      const icon = isActive ? "⚡" : "✓";
      const statusLabel = isActive ? "Active" : "Completed";

      lines.push(`${icon} ${index + 1}. ${title} (${model}) [${statusLabel}]`);
      keyboard.text(`${icon} ${index + 1}. ${buttonTitle}`, `${SUBAGENT_CALLBACK_PREFIX}${child.id}`).row();
    });

    if (totalCount > displayedChildren.length) {
      lines.push("", t("subagents.capped", { count: displayedChildren.length, total: totalCount }));
    }

    await replyWithInlineMenu(ctx, {
      menuKind: "subagents",
      text: lines.join("\n"),
      keyboard,
    });
  } catch (error) {
    logger.error("[Subagents] Error listing child sessions:", error);
    await ctx.reply(t("common.unknown_error"), getThreadSendOptions(scope.threadId));
  }
}

export async function handleSubagentCallback(ctx: Context): Promise<boolean> {
  const callbackQuery = ctx.callbackQuery;
  if (!callbackQuery?.data?.startsWith(SUBAGENT_CALLBACK_PREFIX)) {
    return false;
  }

  const childId = callbackQuery.data.slice(SUBAGENT_CALLBACK_PREFIX.length);
  const isActiveMenu = await ensureActiveInlineMenu(ctx, "subagents");
  if (!isActiveMenu) {
    return true;
  }

  const scopeKey = getScopeKeyFromContext(ctx);
  const scope = getScopeFromContext(ctx);

  try {
    const { client, serverId } = await getClientForScope(scopeKey);
    const child = await client.session.get({ sessionID: childId });
    const childTitle = child.title ?? t("session.untitled_title");

    let activeSessions: Record<string, unknown> = {};
    try {
      activeSessions = await client.session.active();
    } catch {
      // Ignore
    }

    const isActive = Boolean(activeSessions[childId]);

    if (isActive) {
      // Active child opens live topic view
      if (!ctx.chat) {
        await ctx.answerCallbackQuery();
        return true;
      }

      const currentProject = getCurrentProject(scopeKey);
      const projectInfo =
        currentProject && currentProject.worktree === child.location.directory
          ? { ...currentProject, serverId }
          : createProjectInfoFromWorktree(child.location.directory, serverId);

      const existingBinding = getTopicBindingBySessionId(childId);
      if (existingBinding && existingBinding.chatId === ctx.chat.id) {
        summaryAggregator.setSession({ serverId, sessionId: childId });
        clearAllInteractionState("subagent_topic_reused", scopeKey);

        setCurrentProject(projectInfo, existingBinding.scopeKey);
        const childSessionInfo: SessionInfo = {
          serverId,
          id: child.id,
          title: childTitle,
          directory: child.location.directory,
        };
        setCurrentSession(childSessionInfo, existingBinding.scopeKey);

        await ctx.answerCallbackQuery();

        const link = buildTopicThreadLink(ctx.chat, existingBinding.threadId);
        if (link) {
          await ctx.reply(
            t("subagents.topic_linked", { title: childTitle, url: link }),
            getThreadSendOptions(scope?.threadId ?? null),
          );
        }
        await ctx.deleteMessage().catch(() => {});
        return true;
      }

      const projectTag = getProjectTag(serverId, projectInfo.worktree) || "subagent";
      const topicTitle = formatTopicTitle(`🤖 ${childTitle}`, childTitle, projectTag);

      let createdTopic: { message_thread_id: number };
      try {
        createdTopic = await ctx.api.createForumTopic(ctx.chat.id, topicTitle, {
          icon_color: TOPIC_COLORS.BLUE,
        });
      } catch (err) {
        logger.error("[Subagents] Failed to create forum topic for subagent:", err);
        await ctx.answerCallbackQuery();
        await ctx.reply(
          t("subagents.topic_create_error"),
          getThreadSendOptions(scope?.threadId ?? null),
        );
        return true;
      }

      const childThreadId = createdTopic.message_thread_id;
      const childScopeKey = createScopeKeyFromParams({
        chatId: ctx.chat.id,
        threadId: childThreadId,
        context: SCOPE_CONTEXT.GROUP_TOPIC,
      });

      const childSessionInfo: SessionInfo = {
        serverId,
        id: child.id,
        title: childTitle,
        directory: child.location.directory,
      };

      setCurrentProject(projectInfo, childScopeKey);
      setCurrentSession(childSessionInfo, childScopeKey);

      registerTopicSessionBinding({
        serverId,
        scopeKey: childScopeKey,
        chatId: ctx.chat.id,
        threadId: childThreadId,
        sessionId: child.id,
        projectId: projectInfo.id,
        projectWorktree: projectInfo.worktree,
        topicName: topicTitle,
        status: TOPIC_SESSION_STATUS.ACTIVE,
      });

      summaryAggregator.setSession({ serverId, sessionId: child.id });
      clearAllInteractionState("subagent_topic_created", scopeKey);
      await ctx.answerCallbackQuery();

      const link = buildTopicThreadLink(ctx.chat, childThreadId);
      if (link) {
        await ctx.reply(
          t("subagents.topic_created", { title: childTitle, url: link }),
          getThreadSendOptions(scope?.threadId ?? null),
        );
      }
      await ctx.deleteMessage().catch(() => {});
      return true;
    }

    // Completed child displays history
    const historyItems = await loadSessionHistoryItems(childId, child.location.directory, 10, client);
    const model = formatSubagentModel(child);

    const header = [
      `🤖 <b>Subagent History: ${escapeHtml(childTitle)}</b>`,
      `Model: <code>${escapeHtml(model)}</code> | Status: Completed`,
      "",
    ].join("\n");

    const lines: string[] = [header];

    if (historyItems.length === 0) {
      lines.push(t("subagents.history_empty"));
    } else {
      let currentLength = header.length + 1;
      for (const item of historyItems.slice(0, 5)) {
        const prefix = item.role === "user" ? "👤 <b>User:</b>" : "🤖 <b>Agent:</b>";
        const truncatedText = escapeHtml(truncateText(item.text, 500));
        const block = `${prefix}\n${truncatedText}\n`;
        if (currentLength + block.length > TELEGRAM_MESSAGE_LIMIT - 50) {
          break;
        }
        lines.push(block);
        currentLength += block.length + 1;
      }
    }

    clearAllInteractionState("subagent_history_shown", scopeKey);
    await ctx.answerCallbackQuery();
    await ctx.reply(lines.join("\n"), {
      parse_mode: "HTML",
      ...getThreadSendOptions(scope?.threadId ?? null),
    });
    await ctx.deleteMessage().catch(() => {});
  } catch (error) {
    logger.error("[Subagents] Error handling subagent callback:", error);
    await ctx.answerCallbackQuery();
  }

  return true;
}
