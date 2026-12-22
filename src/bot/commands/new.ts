import { applySessionSelection } from "../../opencode/session/selection.js";
import { flushGeneralQuotaNotice, refreshClaudeQuotaProtection } from "../../quotas/protection-runtime.js";
import { syncSessionOrchestrationForScope } from "../../orchestration/manager.js";
import { CommandContext, Context } from "grammy";
import { classifyPromptSubmitError } from "../../opencode/prompt-submit-error.js";
import { clearSession, setCurrentSession, SessionInfo } from "../../session/manager.js";
import { ingestSessionInfoForCache } from "../../session/cache-manager.js";
import {
  TOPIC_SESSION_STATUS,
  clearProject,
  clearTopicSessionBinding,
  getCurrentProject,
  getOrchestrationSettings,
  getProjectTag,
  getTopicSessionBinding,
  loadClaudeQuotaEvidence,
  resolveAutomaticDispatchModel,
  setCurrentAgent,
  setDialogAutoTier,
  setCurrentModel,
  setCurrentProject,
  setOrchestrationSettings,
} from "../../settings/manager.js";
import { clearAllInteractionState } from "../../interaction/cleanup.js";
import { summaryAggregator } from "../../summary/aggregator.js";
import { pinnedMessageManager } from "../../pinned/manager.js";
import { keyboardManager } from "../../keyboard/manager.js";
import { getStoredAgent, resolveProjectAgent } from "../../agent/manager.js";
import { getStoredModel } from "../../model/manager.js";
import { formatVariantForButton } from "../../variant/manager.js";
import { createMainKeyboard, getMainKeyboardOptionsForScope } from "../utils/keyboard.js";
import { logger } from "../../utils/logger.js";
import { t } from "../../i18n/index.js";
import { safeBackgroundTask } from "../../utils/safe-background-task.js";
import {
  GENERAL_TOPIC_THREAD_ID,
  GLOBAL_SCOPE_KEY,
  SCOPE_CONTEXT,
  createScopeKeyFromParams,
  getScopeFromContext,
  getThreadSendOptions,
  isTopicScope,
  resolveAdminRemoteOriginContext,
} from "../scope.js";
import { TOPIC_COLORS } from "../../topic/colors.js";
import {
  createTopicBindingKey,
  registerTopicSessionBinding,
} from "../../topic/manager.js";
import { syncTopicTitleForSession } from "../../topic/title-sync.js";
import { formatTopicTitle } from "../../topic/title-format.js";
import {
  BOT_I18N_KEY,
  CHAT_TYPE,
  TELEGRAM_CHAT_FIELD,
  TELEGRAM_ERROR_MARKER,
} from "../constants.js";
import { INTERACTION_CLEAR_REASON } from "../../interaction/constants.js";
import { buildTopicMessageLink } from "../utils/topic-link.js";
import {
  activatePromptResponseMode,
  clearPromptResponseMode,
  getDefaultPromptResponseMode,
} from "../handlers/prompt.js";
import { getClientForScope } from "../../server/client-scope.js";
import { formatServerLabel } from "../../server/labels.js";
import { startAssistantRun, clearAssistantRun } from "../assistant-run-dispatch.js";

const NEW_COMMAND_TOPIC_SYNC = {
  TITLE_POLL_ATTEMPTS: 8,
  TITLE_POLL_DELAY_MS: 2000,
} as const;

interface NewCommandDeps {
  ensureEventSubscription: (serverId: string, directory: string) => Promise<void>;
}

function parseNewCommandPrompt(ctx: CommandContext<Context>): string {
  const text = ctx.message?.text ?? "";
  const parts = text.trim().split(/\s+/);
  if (parts.length <= 1) {
    return "";
  }

  return parts.slice(1).join(" ");
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}

async function pollSessionTitleAndSyncTopic(
  ctx: CommandContext<Context>,
  client: {
    session: {
      get: (input: { sessionID: string }) => Promise<{ title?: string }>;
    };
  },
  serverId: string,
  sessionId: string,
): Promise<void> {
  for (let attempt = 0; attempt < NEW_COMMAND_TOPIC_SYNC.TITLE_POLL_ATTEMPTS; attempt++) {
    await wait(NEW_COMMAND_TOPIC_SYNC.TITLE_POLL_DELAY_MS);

    const data = await client.session.get({ sessionID: sessionId });

    if (!data.title) {
      continue;
    }

    try {
      const synced = await syncTopicTitleForSession(ctx.api, serverId, sessionId, data.title);
      if (synced) {
        return;
      }
    } catch (renameError) {
      logger.debug("[Bot] Failed to sync topic title during /new polling", {
        sessionId,
        error: renameError,
      });
      return;
    }
  }
}

function isGeneralForumScope(ctx: CommandContext<Context>): boolean {
  const scope = getScopeFromContext(ctx);
  const isForumEnabled =
    ctx.chat?.type === CHAT_TYPE.SUPERGROUP &&
    Reflect.get(ctx.chat, TELEGRAM_CHAT_FIELD.IS_FORUM) === true;

  return Boolean(
    isForumEnabled &&
    scope?.context === SCOPE_CONTEXT.GROUP_GENERAL &&
    (scope.threadId === null || scope.threadId === GENERAL_TOPIC_THREAD_ID),
  );
}

function getErrorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message.toLowerCase();
  }

  const description =
    typeof error === "object" && error !== null ? Reflect.get(error, "description") : null;
  if (typeof description === "string") {
    return description.toLowerCase();
  }

  return String(error).toLowerCase();
}

export function createNewCommand(deps: NewCommandDeps) {
  return async function newCommand(inputCtx: CommandContext<Context>): Promise<void> {
    const ctx = resolveAdminRemoteOriginContext(inputCtx, getTopicSessionBinding) ?? inputCtx;
    try {
      const scope = getScopeFromContext(ctx);
      const scopeKey = scope?.key ?? GLOBAL_SCOPE_KEY;

      if (isTopicScope(scope)) {
        await ctx.reply(t(BOT_I18N_KEY.NEW_TOPIC_ONLY_IN_GENERAL));
        return;
      }

      if (!isGeneralForumScope(ctx)) {
        await ctx.reply(t(BOT_I18N_KEY.NEW_REQUIRES_FORUM_GENERAL));
        return;
      }

      const { client, serverId, server } = await getClientForScope(scopeKey);
      const currentProject = getCurrentProject(scopeKey);
      if (!currentProject) {
        await ctx.reply(t("new.project_not_selected"));
        return;
      }

      if (currentProject.serverId && currentProject.serverId !== serverId) {
        logger.warn("[Bot] Refusing to create session with project from another server", {
          scopeKey,
          selectedServerId: serverId,
          projectServerId: currentProject.serverId,
          project: currentProject.worktree,
        });
        await ctx.reply(t("new.project_not_selected"));
        return;
      }

      logger.debug("[Bot] Creating new session for forum topic", {
        scopeKey,
        project: currentProject.worktree,
      });

      const session = await withTimeout(
        client.session.create({ location: { directory: currentProject.worktree } }),
        10000,
        "session create",
      );

      if (session.location.directory !== currentProject.worktree) {
        logger.error("[Bot] Session directory does not match General project; topic not created", {
          scopeKey,
          projectWorktree: currentProject.worktree,
          sessionDirectory: session.location.directory,
        });
        await ctx.reply(t("new.create_error"));
        return;
      }

      const sessionTitle = session.title ?? t("session.default_title");
      const initialPrompt = parseNewCommandPrompt(ctx);
      const topicTitle = formatTopicTitle(
        sessionTitle,
        sessionTitle,
        getProjectTag(serverId, currentProject.worktree),
      );

      const createdTopic = await (async () => {
        try {
          return await ctx.api.createForumTopic(ctx.chat!.id, topicTitle, {
            icon_color: TOPIC_COLORS.BLUE,
          });
        } catch (error) {
          logger.error("[Bot] Error creating forum topic for new session", error);
          const errorText = getErrorText(error);

          if (errorText.includes(TELEGRAM_ERROR_MARKER.NOT_ENOUGH_RIGHTS_CREATE_TOPIC)) {
            await ctx.reply(t(BOT_I18N_KEY.NEW_TOPIC_CREATE_NO_RIGHTS));
            return null;
          }

          await ctx.reply(t(BOT_I18N_KEY.NEW_TOPIC_CREATE_ERROR));
          return null;
        }
      })();

      if (!createdTopic) {
        return;
      }

      const topicThreadId = createdTopic.message_thread_id;
      const topicScopeKey = createScopeKeyFromParams({
        chatId: ctx.chat!.id,
        threadId: topicThreadId,
        context: SCOPE_CONTEXT.GROUP_TOPIC,
      });

      const sessionInfo: SessionInfo = {
        serverId,
        id: session.id,
        title: sessionTitle,
        directory: currentProject.worktree,
      };

      setCurrentProject({ ...currentProject, serverId }, topicScopeKey);
      setCurrentSession(sessionInfo, topicScopeKey);
      const projectAgent = await withTimeout(
        resolveProjectAgent(getStoredAgent(scopeKey), scopeKey),
        5000,
        "project agent resolution",
      ).catch((error) => {
        logger.warn("[Bot] Failed to resolve project agent for new session", error);
        return getStoredAgent(scopeKey);
      });
      setCurrentAgent(projectAgent, topicScopeKey);
      setCurrentModel(getStoredModel(scopeKey), topicScopeKey);
      // A new /new dialog starts as explicit Auto M (approved default for new unpinned requests).
      await setDialogAutoTier(topicScopeKey, "M");
      const generalOrchestration = getOrchestrationSettings(scopeKey);
      if (generalOrchestration) {
        setOrchestrationSettings(generalOrchestration, topicScopeKey);
      }

      const binding = registerTopicSessionBinding({
        serverId,
        scopeKey: topicScopeKey,
        chatId: ctx.chat!.id,
        threadId: topicThreadId,
        sessionId: session.id,
        projectId: currentProject.id,
        projectWorktree: currentProject.worktree,
        topicName: topicTitle,
        status: TOPIC_SESSION_STATUS.ACTIVE,
      });

      const topicProjectWorktree = getCurrentProject(topicScopeKey)?.worktree;
      if (
        topicProjectWorktree !== session.location.directory ||
        binding.projectWorktree !== session.location.directory
      ) {
        logger.error("[Bot] Topic project invariant violated after /new", {
          topicScopeKey,
          topicProjectWorktree,
          bindingProjectWorktree: binding.projectWorktree,
          sessionDirectory: session.location.directory,
        });
        clearTopicSessionBinding(createTopicBindingKey(ctx.chat!.id, topicThreadId), "new_invariant_violation");
        clearProject(topicScopeKey);
        clearSession(topicScopeKey);
        await ctx.reply(t("new.create_error"));
        return;
      }

      await withTimeout(
        deps.ensureEventSubscription(serverId, currentProject.worktree),
        5000,
        "event subscription",
      ).catch((error) => {
        logger.warn("[Bot] Failed to ensure event subscription for new session", error);
      });

      summaryAggregator.setSession({ serverId, sessionId: session.id });
      clearAllInteractionState(INTERACTION_CLEAR_REASON.SESSION_CREATED, topicScopeKey);
      await ingestSessionInfoForCache(session);

      if (!pinnedMessageManager.isInitialized(topicScopeKey)) {
        pinnedMessageManager.initialize(ctx.api, ctx.chat!.id, topicScopeKey, topicThreadId);
      }

      keyboardManager.initialize(ctx.api, ctx.chat!.id, topicScopeKey);

      try {
        await pinnedMessageManager.onSessionChange(session.id, sessionTitle, topicScopeKey);
      } catch (errorOnPinned) {
        logger.error("[Bot] Error creating pinned message for new topic", errorOnPinned);
      }

      if (pinnedMessageManager.getContextLimit(topicScopeKey) === 0) {
        await pinnedMessageManager.refreshContextLimit(topicScopeKey);
      }

      const currentAgent = await withTimeout(
        resolveProjectAgent(getStoredAgent(topicScopeKey), topicScopeKey),
        5000,
        "current agent resolution",
      ).catch((error) => {
        logger.warn("[Bot] Failed to resolve current agent for new session", error);
        return getStoredAgent(topicScopeKey);
      });
      const currentModel = getStoredModel(topicScopeKey);
      const contextInfo =
        pinnedMessageManager.getContextInfo(topicScopeKey) ??
        keyboardManager.getContextInfo(topicScopeKey) ??
        (pinnedMessageManager.getContextLimit(topicScopeKey) > 0
          ? { tokensUsed: 0, tokensLimit: pinnedMessageManager.getContextLimit(topicScopeKey) }
          : null);
      const variantName = formatVariantForButton(currentModel.variant || "default");
      const keyboard = createMainKeyboard(
        currentAgent,
        currentModel,
        contextInfo ?? undefined,
        variantName,
        getMainKeyboardOptionsForScope(topicScopeKey),
      );

      const topicReadyMessage = await ctx.api.sendMessage(
        ctx.chat!.id,
        `${t(BOT_I18N_KEY.NEW_TOPIC_CREATED, { title: sessionTitle, sessionId: session.id })}\n${formatServerLabel(server)}`,
        {
          ...getThreadSendOptions(topicThreadId),
          reply_markup: keyboard,
        },
      );

      const topicMessageLink = buildTopicMessageLink(ctx.chat, topicReadyMessage.message_id);
      const generalReplyText = topicMessageLink
        ? `${t(BOT_I18N_KEY.NEW_GENERAL_CREATED)}\n${t(BOT_I18N_KEY.NEW_GENERAL_OPEN_LINK, { url: topicMessageLink })}\n${formatServerLabel(server)}`
        : `${t(BOT_I18N_KEY.NEW_TOPIC_CREATE_ERROR)}\n${formatServerLabel(server)}`;

      await ctx.reply(generalReplyText, getThreadSendOptions(scope?.threadId ?? null));

      if (initialPrompt.length > 0) {
        await ctx.api.sendMessage(ctx.chat!.id, `${t("sessions.preview.you")}\n${initialPrompt}`, {
          ...getThreadSendOptions(topicThreadId),
        });

        await refreshClaudeQuotaProtection(loadClaudeQuotaEvidence);
        await flushGeneralQuotaNotice();
        const automaticModel = await resolveAutomaticDispatchModel(topicScopeKey, loadClaudeQuotaEvidence, {
          serverId,
          sessionId: session.id,
        });
        const promptModel: { providerID?: string; modelID?: string; variant?: string } = automaticModel
          ? { providerID: automaticModel.providerID, modelID: automaticModel.modelID }
          : getStoredModel(topicScopeKey);
        const promptAgent = await resolveProjectAgent(getStoredAgent(topicScopeKey), topicScopeKey);
        const promptOptions: {
          sessionID: string;
          text: string;
          model?: { providerID: string; modelID: string };
          agent?: string;
          variant?: string;
        } = {
          sessionID: session.id,
          text: initialPrompt,
          agent: promptAgent,
        };

        if (promptModel.providerID && promptModel.modelID) {
          promptOptions.model = {
            providerID: promptModel.providerID,
            modelID: promptModel.modelID,
          };

          if (promptModel.variant) {
            promptOptions.variant = promptModel.variant;
          }
        }

        safeBackgroundTask({
          taskName: "new.session.prompt",
          task: async () => {
            activatePromptResponseMode(session.id, getDefaultPromptResponseMode());
            const { agent, model, variant, ...promptInput } = promptOptions;
            await applySessionSelection(client, promptInput.sessionID, {
              agent,
              providerID: model?.providerID,
              modelID: model?.modelID,
              variant,
            });
            await syncSessionOrchestrationForScope(
              client,
              serverId,
              promptInput.sessionID,
              topicScopeKey,
            );
            startAssistantRun({ serverId, sessionId: session.id }, { agent, model });
            return client.session.prompt(promptInput);
          },
          onError: async (promptError) => {
            clearPromptResponseMode(session.id);
            clearAssistantRun({ serverId, sessionId: session.id }, "new_prompt_dispatch_failed");

            const errorType = classifyPromptSubmitError(promptError);
            const errorMessageKey =
              errorType === "busy"
                ? "bot.session_busy"
                : errorType === "session_not_found"
                  ? "bot.prompt_send_error_session_not_found"
                  : "bot.prompt_send_error";

            logger.error("[Bot] Failed to send prompt from /new", {
              sessionId: session.id,
              promptError,
            });

            await ctx.api.sendMessage(ctx.chat!.id, t(errorMessageKey), {
              ...getThreadSendOptions(topicThreadId),
            });
          },
        });

        safeBackgroundTask({
          taskName: "new.session.topic_title_sync",
          task: () =>
            pollSessionTitleAndSyncTopic(ctx, client, serverId, session.id),
        });
      }
    } catch (error) {
      logger.error("[Bot] Error creating session/topic", error);
      await ctx.reply(t("new.create_error"));
    }
  };
}
