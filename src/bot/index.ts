import { Bot, Context, InputFile, NextFunction, Api } from "grammy";
import { SocksProxyAgent } from "socks-proxy-agent";
import { HttpsProxyAgent } from "https-proxy-agent";
import { config } from "../config.js";
import { authMiddleware } from "./middleware/auth.js";
import { askMiddleware } from "../ask/handler.js";
import { transCallbackMiddleware, transMiddleware } from "../trans/handler.js";
import { interactionGuardMiddleware } from "./middleware/interaction-guard.js";
import { scheduledOutputTopicMiddleware } from "./middleware/scheduled-output-topic.js";
import { unknownCommandMiddleware } from "./middleware/unknown-command.js";
import { BOT_COMMANDS, getLocalizedDmBotCommands } from "./commands/definitions.js";
import { startCommand } from "./commands/start.js";
import { helpCommand } from "./commands/help.js";
import { lastCommand, lastUserCommand } from "./commands/last.js";
import { statusCommand } from "./commands/status.js";
import { kitQualityCommand, kitStatusCommand } from "./commands/kit.js";
import {
  AGENT_MODE_BUTTON_TEXT_PATTERN,
  MODEL_BUTTON_TEXT_PATTERN,
  VARIANT_BUTTON_TEXT_PATTERN,
} from "./message-patterns.js";
import { sessionsCommand, handleSessionSelect } from "./commands/sessions.js";
import { subagentsCommand, handleSubagentCallback } from "./commands/subagents.js";
import { createNewCommand } from "./commands/new.js";
import { projectsCommand, handleProjectSelect } from "./commands/projects.js";
import { handleWorktreeCallback, worktreeCommand } from "./commands/worktree.js";
import { openCommand, handleOpenCallback, handleOpenTextInput } from "./commands/open.js";
import { taskCommand, handleTaskTextAnswer } from "./commands/task.js";
import { handleTaskListCallback, taskListCommand } from "./commands/tasklist.js";
import { abortCommand } from "./commands/abort.js";
import { endCommand } from "./commands/end.js";
import { opencodeStartCommand } from "./commands/opencode-start.js";
import { opencodeStopCommand } from "./commands/opencode-stop.js";
import { opencodeRestartCommand } from "./commands/opencode-restart.js";
import { serviceCommand } from "./commands/service.js";
import {
  handleServerOnboardingText,
  handleServerOnboardingCallback,
  serverCommand,
} from "./commands/server.js";
import { serverDeleteCommand } from "./commands/server-delete.js";
import {
  handleRemoteSeCallback,
  handleRemoteSeInput,
  remoteSeCommand,
} from "./commands/remote_se.js";
import { renameCommand, handleRenameCancel, handleRenameTextAnswer } from "./commands/rename.js";
import { createGoalCommand } from "./commands/goal.js";
import { applyOrchestratorGoalMarker } from "./orchestration-goal.js";
import {
  commandsCommand,
  handleCommandsCallback,
  handleCommandTextArguments,
} from "./commands/commands.js";
import {
  handleSkillTextArguments,
  handleSkillsCallback,
  skillsCommand,
} from "./commands/skills.js";
import { handleTtsConfigCallback, ttsCommand } from "./commands/tts.js";
import { handleToolviewCallback, toolviewCommand } from "./commands/toolview.js";
import { lsCommand, handleLsCallback } from "./commands/ls.js";
import { mcpsCommand, handleMcpsCallback } from "./commands/mcps.js";
import { handleServersCallback, serversCommand } from "./commands/servers.js";
import { handleServerMonitorMuteCallback } from "../server-monitor/mute-handler.js";
import {
  handleDevopsCommand,
  handleDevopsCheckCommand,
  handleDevopsDiscoverCommand,
  handleDevopsGuideCommand,
  handleDevopsStatusCommand,
  handleDevopsSyncCommand,
  handleDevopsTasksCommand,
  handleDevopsReportCommand,
  handleDevopsCallback,
} from "./commands/devops.js";
import { DevopsManager } from "../devops/manager.js";
import { handleQuotasCallback, handleQuotasCommand } from "./commands/quotas.js";
import {
  createOrchestratorCommand,
  handleOrchestratorCallback,
  type OrchestratorCommandDeps,
  type OrchestratorRuntimeHandle,
} from "./commands/orchestrator.js";
import { OrchestratorManager } from "../orchestrator/manager.js";
import { OrchestratorScheduler } from "../orchestrator/scheduler.js";
import {
  devopsSettingsManager,
  getKnownGroupChatIds,
  getOrchestratorSettings,
  setOrchestratorSettings,
} from "../settings/manager.js";
import {
  dismissQuestionRequest,
  handleQuestionCallback,
  noteQuestionTopicMessage,
  showCurrentQuestion,
  resumePersistedQuestionForm,
  wasQuestionClosed,
  handleQuestionTextAnswer,
  releaseDetachedQuestionForText,
  setQuestionPromptDeps,
} from "./handlers/question.js";
import {
  dismissPermissionRequest,
  handlePermissionCallback,
  showPermissionRequest,
} from "./handlers/permission.js";
import {
  notePermissionDirectory,
  recoverPendingPermissions,
  startPermissionRecovery,
  stopPermissionRecovery,
} from "./permission-recovery.js";
import {
  recoverPendingQuestions,
  startQuestionRecovery,
  stopQuestionRecovery,
  type RecoveredFormHandler,
} from "./question-recovery.js";
import type { Question } from "../question/types.js";
import { handleAgentSelect, showAgentSelectionMenu } from "./handlers/agent.js";
import {
  handleModelSelect,
  handleModelSearchCallback,
  handleModelSearchResults,
  handleModelSearchTextInput,
  showModelSelectionMenu,
} from "./handlers/model.js";
import { handleVariantSelect, showVariantSelectionMenu } from "./handlers/variant.js";
import { handleOrchestrationCallback, showOrchestrationMenu } from "./handlers/orchestration.js";
import { handleContextButtonPress, handleCompactConfirm } from "./handlers/context.js";
import { createTtsReplyKeyboard, handleTtsCallback } from "./handlers/tts-actions.js";
import { handleInlineMenuCancel } from "./handlers/inline-menu.js";
import { handleServerConfirmationCallback } from "./handlers/server-confirmation.js";
import { questionManager } from "../question/manager.js";
import { interactionManager } from "../interaction/manager.js";
import { clearAllInteractionState } from "../interaction/cleanup.js";
import { keyboardManager } from "../keyboard/manager.js";
import { subscribeToServerEvents } from "../opencode/events.js";
import { summaryAggregator } from "../summary/aggregator.js";
import {
  formatSummaryWithRawFallback,
  formatToolInfo,
  getAssistantParseMode,
} from "../summary/formatter.js";
import { renderSubagentCards } from "../summary/subagent-formatter.js";
import { ingestSessionInfoForCache } from "../session/cache-manager.js";
import { logger } from "../utils/logger.js";
import { safeBackgroundTask } from "../utils/safe-background-task.js";
import { pinnedMessageManager } from "../pinned/manager.js";
import { taskCreationManager } from "../scheduled-task/creation-manager.js";
import { t } from "../i18n/index.js";
import {
  clearPromptResponseMode,
  consumePromptActor,
  dispatchNextQueuedPrompt,
  processUserPrompt,
  handleQueueCancelCallback,
  handleQueueSendNowCallback,
  type ProcessPromptDeps,
} from "./handlers/prompt.js";
import { handleVoiceMessage } from "./handlers/voice.js";
import { handleTranscribeCommand } from "./commands/transcribe.js";
import { handleWhisperBookCommand } from "./commands/whisper-book.js";
import { handleAllBooksCommand } from "./commands/all-books.js";
import {
  handleWhisperModelCallback,
  handleWhisperModelCommand,
} from "./commands/whisper-model.js";
import { handleWhisperModelTextInput } from "./commands/whisper-model-text.js";
import {
  getTranscribeMediaInput,
  handleTranscribeCallback,
  handleLargeMediaConfirmation,
  handleTranscribeMedia,
  resumeTranscriptionJob,
} from "../transcribe/handler.js";
import { handleJobCallback } from "../transcribe/job-status.js";
import { isTranscribeTopicContext } from "../transcribe/topic.js";
import { handleBookCallback } from "../book/callbacks.js";
import { handleBookTopicMessage } from "../book/intake.js";
import { handleDocumentMessage } from "./handlers/document.js";
import { getUploadSourceFromMessage, handleFileUpload } from "./handlers/file-upload.js";
import { isSttConfigured } from "../stt/client.js";
import { downloadTelegramFile, toDataUri } from "./utils/file-download.js";
import { editBotRenderedPart, editBotText } from "./utils/telegram-text.js";
import {
  getUndeliveredChunkIndexes,
  sendBotRenderedPart,
  sendBotText,
} from "./utils/telegram-text.js";
import {
  classifyTelegramDeliveryError,
  getTelegramRetryAfterMs,
  isTelegramMessageNotEditableError,
  isTelegramMessageNotModifiedError,
} from "./utils/send-with-markdown-fallback.js";
import { extractCommandName } from "./utils/commands.js";
import {
  isOperationAbortedSessionError,
  SessionErrorThrottle,
} from "./utils/session-error-filter.js";
import { getModelCapabilities, supportsInput } from "../model/capabilities.js";
import {
  getRemoteServerAlias,
  setRemoteServerAvailabilityNotifier,
} from "../server/availability.js";
import {
  remoteServerAvailabilityMonitor,
  setRemoteServerAvailabilityRecoveryNotifier,
} from "../server/availability-monitor.js";
import { getStoredModel, selectModel } from "../model/manager.js";
import { getStoredAgent, selectAgent } from "../agent/manager.js";
import type { ModelInfo } from "../model/types.js";
import {
  DEFAULT_TOOL_OUTPUT_MODE,
  getCurrentProject,
  claimAssistantDelivery,
  getAssistantDeliveries,
  getDeliveryOrigin,
  markAssistantDeliveryUnresolved,
  markAssistantDeliveryRetryable,
  markAssistantDeliveryExhausted,
  persistAssistantChunkRetry,
  persistAssistantChunkAttempt,
  persistAssistantChunkMessage,
  persistAssistantDeliveryCompletion,
  persistAssistantTtsMessage,
  getPendingSessionSelection,
  clearPendingSessionSelection,
  resolveToolOutputMode,
  type ToolOutputMode,
} from "../settings/manager.js";
import {
  GLOBAL_SCOPE_KEY,
  SCOPE_CONTEXT,
  getChatActionThreadOptions,
  getScopeFromContext,
  getThreadSendOptions,
} from "./scope.js";
import { MAX_429_RETRIES, TelegramRateLimiter } from "./telegram-rate-limiter.js";
import type { V2Event as OpenCodeEvent } from "@opencode/client";
import {
  getSessionRouteTarget,
  getTopicBindingByScopeKey,
  listAllTopicBindings,
} from "../topic/manager.js";
import { BOT_COMMAND, DM_ALLOWED_COMMANDS } from "./commands/constants.js";
import { INTERACTION_CLEAR_REASON } from "../interaction/constants.js";
import { CHAT_TYPE, TELEGRAM_CHAT_FIELD } from "./constants.js";
import { recordTopicLedgerEvent, TOPIC_LEDGER_EVENT } from "../settings/topic-ledger.js";
import { answerUnboundTopic, unboundReplyKeyFor } from "../topic/unbound-gate.js";
import { TELEGRAM_CHAT_ACTION } from "./telegram-constants.js";
import { syncTopicTitleForSession } from "../topic/title-sync.js";
import { sendTtsResponseForSession } from "./utils/send-tts-response.js";
import { consumePendingCompactionNotice } from "./utils/pending-compaction-notices.js";
import { LiveStream } from "./streaming/live-stream.js";
import { contextStateManager } from "../context/manager.js";
import { ORCHESTRATION_BUTTON_TEXT_PATTERN, formatContextForButton } from "./utils/keyboard.js";
import { SessionOutputCoordinator } from "./session-output-coordinator.js";
import { assistantRunState } from "./assistant-run-state.js";
import { formatAssistantRunFooter } from "./utils/assistant-run-footer.js";
import { renderAssistantFinalPartsSafe } from "./utils/assistant-rendering.js";
import { defaultSessionRoute, type SessionRoute } from "../session/route.js";
import { getClientForScope, getClientForServer } from "../server/client-scope.js";

let botInstance: Bot<Context> | null = null;
let goalCommandHandler: ReturnType<typeof createGoalCommand> | null = null;
const initializedCommandChats = new Set<number>();
const renamedGeneralTopicChats = new Set<number>();
const DM_ALLOWED_COMMAND_SET = new Set<string>(DM_ALLOWED_COMMANDS);
const telegramRateLimiter = new TelegramRateLimiter();
const eventCallbackByServerDirectory = new Map<string, (event: OpenCodeEvent) => void>();

function createServerDirectoryKey(serverId: string, directory: string): string {
  return `${serverId}:${directory}`;
}

async function ensureGeneralTopicName(ctx: Context): Promise<void> {
  void ctx;
}

function rememberScopeTarget(ctx: Context): void {
  const scope = getScopeFromContext(ctx);
  if (!scope) {
    return;
  }

  telegramRateLimiter.setActiveScopeKey(scope.key);
}

function isReplyKeyboardControlText(text: string): boolean {
  return (
    AGENT_MODE_BUTTON_TEXT_PATTERN.test(text) ||
    MODEL_BUTTON_TEXT_PATTERN.test(text) ||
    VARIANT_BUTTON_TEXT_PATTERN.test(text) ||
    /^📊(?:\s|$)/.test(text) ||
    ORCHESTRATION_BUTTON_TEXT_PATTERN.test(text) ||
    text === t("keyboard.general_defaults")
  );
}

function bindBotInstance(bot: Bot<Context>): void {
  botInstance = bot;
}

let devopsManager: DevopsManager | null = null;

function getForumChatId(ctx: Context): number | undefined {
  return ctx.chat?.type === "supergroup" ? ctx.chat.id : undefined;
}

function getDevopsManager(chatId?: number, api?: Api): DevopsManager | null {
  if (devopsManager) {
    return devopsManager;
  }
  const devopsSettings = devopsSettingsManager.getDevopsSettings();
  if (!devopsSettings.enabled) {
    return null;
  }
  const targetChatId =
    chatId ?? devopsSettings.chatId ?? config.telegram.primaryChatId ?? listAllTopicBindings()[0]?.chatId;
  const targetApi = api ?? botInstance?.api;
  if (!targetChatId || !targetApi) {
    return null;
  }

  const manager = new DevopsManager(targetApi, targetChatId, devopsSettingsManager, devopsSettings);
  devopsManager = manager;
  if (devopsSettings.chatId !== targetChatId) {
    void devopsSettingsManager.setDevopsChatId(targetChatId).catch((err: unknown) => {
      logger.warn("[DevopsManager] Failed to persist devops chat id:", err);
    });
  }
  void manager.start().catch((err) => {
    logger.error("[DevopsManager] Error starting, run /devops to retry:", err);
    manager.stop();
    if (devopsManager === manager) {
      devopsManager = null;
    }
  });
  return manager;
}

/**
 * Starts the DevOps watchdog at boot. The forum chat comes from the persisted
 * devops settings, then TELEGRAM_PRIMARY_CHAT_ID, then the first known group.
 */
export function startDevopsRuntime(): void {
  const chatId =
    devopsSettingsManager.getDevopsSettings().chatId ??
    config.telegram.primaryChatId ??
    getKnownGroupChatIds()[0];
  if (chatId === undefined) {
    logger.info("[DevopsManager] No forum chat known yet, devops starts on first /devops");
    return;
  }
  if (getDevopsManager(chatId)) {
    logger.info(`[DevopsManager] DevOps runtime started for chat ${chatId}`);
  }
}

let orchestratorRuntime: OrchestratorRuntimeHandle | null = null;

function getOrchestratorRuntime(ctx?: Context): OrchestratorRuntimeHandle | null {
  if (orchestratorRuntime) {
    return orchestratorRuntime;
  }
  const settings = getOrchestratorSettings();
  if (!settings.enabled) {
    return null;
  }
  const chatId =
    (ctx ? getForumChatId(ctx) : undefined) ??
    settings.chatId ??
    config.telegram.primaryChatId ??
    getKnownGroupChatIds()[0];
  const api = ctx?.api ?? botInstance?.api;
  if (chatId === undefined || !api) {
    return null;
  }

  const manager = new OrchestratorManager(api, chatId, { ensureEventSubscription });
  const scheduler = new OrchestratorScheduler(manager, settings.checkIntervalMinutes);
  const handle: OrchestratorRuntimeHandle = { manager, scheduler };
  orchestratorRuntime = handle;
  if (settings.chatId !== chatId) {
    void setOrchestratorSettings({ chatId }).catch((err: unknown) => {
      logger.warn("[Orchestrator] Failed to persist chat id:", err);
    });
  }
  scheduler.start();
  void manager.tick("timer").catch((err: unknown) => {
    logger.error("[Orchestrator] First tick failed:", err);
  });
  return handle;
}

function stopOrchestratorRuntime(): void {
  orchestratorRuntime?.scheduler.stop();
  orchestratorRuntime = null;
}

const orchestratorCommandDeps: OrchestratorCommandDeps = {
  getRuntime: (ctx) => getOrchestratorRuntime(ctx),
  stopRuntime: stopOrchestratorRuntime,
};

/** Starts the global orchestrator at boot when it is enabled in settings. */
export function startOrchestratorRuntime(): void {
  if (!getOrchestratorSettings().enabled) {
    return;
  }
  if (getOrchestratorRuntime()) {
    logger.info("[Orchestrator] Runtime started");
  } else {
    logger.info("[Orchestrator] No forum chat known yet, orchestrator starts on first /orchestrator");
  }
}

function configureRemoteServerAvailability(bot: Bot<Context>): void {
  setRemoteServerAvailabilityNotifier(async (server, target) => {
    await bot.api.sendMessage(
      target.chatId,
      t("server_unavailable.notice", {
        server: server.name,
        alias: getRemoteServerAlias(server),
      }),
    );
  });
  setRemoteServerAvailabilityRecoveryNotifier(async (server, record) => {
    await Promise.all(
      record.notificationTargets.map(
        async (target) =>
          await bot.api.sendMessage(
            target.chatId,
            t("server_unavailable.recovered", {
              server: server.name,
              alias: getRemoteServerAlias(server),
            }),
          ),
      ),
    );
  });
  remoteServerAvailabilityMonitor.start();
}

function getTargetBySessionRoute(
  sessionRoute: SessionRoute | string,
): { chatId: number; threadId: number | null; scopeKey: string } | null {
  const route = typeof sessionRoute === "string" ? defaultSessionRoute(sessionRoute) : sessionRoute;
  // Subagent (child) sessions have no topic binding: route them to the topic of their root session.
  const rootRoute = summaryAggregator.getRootSessionRoute(route);
  const target =
    getSessionRouteTarget(route.serverId, route.sessionId) ??
    (rootRoute ? getSessionRouteTarget(rootRoute.serverId, rootRoute.sessionId) : null);
  if (!target) {
    return null;
  }

  return {
    chatId: target.chatId,
    threadId: target.threadId,
    scopeKey: target.scopeKey,
  };
}

interface ToolOutputPolicy {
  mode: ToolOutputMode;
  showCalls: boolean;
  showFiles: boolean;
}

// A mode chosen for the topic (or for the project from General) beats the global HIDE_TOOL_* flags,
// which only act as the default when nothing was chosen.
function getToolOutputPolicy(sessionRoute: SessionRoute | string): ToolOutputPolicy {
  const target = getTargetBySessionRoute(sessionRoute);
  const chosenMode = target ? resolveToolOutputMode(target.scopeKey) : undefined;
  if (chosenMode) {
    const visible = chosenMode !== "off";
    return { mode: chosenMode, showCalls: visible, showFiles: visible };
  }

  return {
    mode: DEFAULT_TOOL_OUTPUT_MODE,
    showCalls: !config.bot.hideToolCallMessages,
    showFiles: !config.bot.hideToolFileMessages,
  };
}

function extractSessionTitleUpdate(
  event: OpenCodeEvent,
): { sessionId: string; title: string } | null {
  if (event.type !== "session.renamed") {
    return null;
  }

  return { sessionId: event.data.sessionID, title: event.data.title };
}

const TELEGRAM_DOCUMENT_CAPTION_MAX_LENGTH = 1024;
const SUBAGENT_STREAM_PREFIX = "🧩";
const TODO_STREAM_PREFIX = "__todo__";
const TOOL_STREAM_PREFIX = "__tool__";
const SESSION_ERROR_MESSAGE_MAX_LENGTH = 3500;
const FINAL_DELIVERY_SETTLE_MS = Math.max(1500, config.bot.responseStreamThrottleMs + 500);
const FILE_MUTATION_TOOLS = new Set(["write", "edit", "apply_patch"]);
const sessionErrorThrottle = new SessionErrorThrottle(3000);

function getToolStreamKey(callId: string): string {
  return `${TOOL_STREAM_PREFIX}:${callId}`;
}

class DeliveryExhaustedError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "DeliveryExhaustedError";
  }
}

async function finalizeSessionDelivery(
  sessionRoute: SessionRoute | string,
  pendingCompletionText: string | null,
): Promise<boolean> {
  const route = typeof sessionRoute === "string" ? defaultSessionRoute(sessionRoute) : sessionRoute;
  let deliveryComplete = false;

  try {
    await liveStream.flushSession(route);
    // pendingCompletionText is only a flag here ("a completion was queued"); the queue itself is
    // read below, after the flush, so entries that arrived meanwhile are delivered in this pass.
    // Their removal by snapshot version in the coordinator is safe because deliverAssistantCompletion
    // is idempotent per messageId (claimAssistantDelivery: claimed/delivered are skipped).
    // Deliver every queued completion in completion order. A stopped delivery keeps the
    // rest queued; the retry re-runs them and the claim dedupe skips the ones already sent.
    const pendingCompletions = pendingCompletionText
      ? sessionOutputCoordinator.getPendingCompletions(route)
      : [];
    deliveryComplete = true;
    for (const [index, pendingCompletion] of pendingCompletions.entries()) {
      // The same message can be updated while an earlier one is being delivered: send its latest
      // text, not the one captured before the loop.
      const latestText =
        sessionOutputCoordinator
          .getPendingCompletions(route)
          .find((completion) => completion.messageId === pendingCompletion.messageId)?.text ??
        pendingCompletion.text;
      const delivered = await deliverAssistantCompletion(
        route,
        latestText,
        pendingCompletion.messageId,
        "streamed",
        index < pendingCompletions.length - 1,
      )
        .then(() => true)
        .catch((error) => {
          // Exhaustion is terminal for this message only: already logged and notified.
          if (error instanceof DeliveryExhaustedError) return true;
          const errorCode = Reflect.get(Object(error), "error_code");
          logger.error("[Bot] Failed to deliver pending assistant completion", {
            sessionRoute: route,
            errorName: error instanceof Error ? error.name : typeof error,
            ...(typeof errorCode === "number" ? { error_code: errorCode } : {}),
            errorCategory: classifyTelegramDeliveryError(error),
          });
          return false;
        });
      if (!delivered) {
        deliveryComplete = false;
        break;
      }
    }

    if (!deliveryComplete) {
      return false;
    }

    await liveStream.cleanupAfterFinalDelivery(route);

    const target = getTargetBySessionRoute(route);
    if (target && pinnedMessageManager.isInitialized(target.scopeKey)) {
      syncKeyboardContextFromPinnedState(target.scopeKey);
      await pinnedMessageManager.flush(target.scopeKey);
    }
  } finally {
    if (deliveryComplete) {
      if (!pendingCompletionText) {
        assistantRunState.clearRun(route, "idle_without_completion");
      }
    }
  }

  return deliveryComplete;
}

const sessionOutputCoordinator = new SessionOutputCoordinator({
  settleMs: FINAL_DELIVERY_SETTLE_MS,
  onFinalizeSession: async (sessionRoute, pendingCompletionText) =>
    await finalizeSessionDelivery(sessionRoute, pendingCompletionText),
  onFinalDeliveryCommitted: async (sessionRoute) => {
    const route =
      typeof sessionRoute === "string" ? defaultSessionRoute(sessionRoute) : sessionRoute;
    summaryAggregator.stopTypingIndicator(route);
    await liveStream.sealCurrentMessage(sessionRoute, true);
    await dispatchNextQueuedPrompt(route);
  },
  handlers: {
    onAssistantUpdate: async ({ sessionId, sessionRoute, messageId, text }) => {
      await liveStream.updateAssistant(sessionRoute ?? sessionId, messageId, text);
    },
    onAssistantComplete: async ({ sessionId, sessionRoute, messageId, text }) => {
      await liveStream.completeAssistant(sessionRoute ?? sessionId, messageId, text);

      const route = sessionRoute ?? defaultSessionRoute(sessionId);
      const target = getTargetBySessionRoute(route);
      if (botInstance && goalCommandHandler && target && !summaryAggregator.getRootSessionRoute(route)) {
        await applyOrchestratorGoalMarker({
          bot: botInstance,
          goalCommand: goalCommandHandler,
          target,
          messageKey: `${route.serverId}:${route.sessionId}:${messageId}`,
          text,
        }).catch((error) => {
          logger.warn("[Orchestration] Failed to apply goal marker", { sessionId, error });
        });
      }
    },
    onTool: async ({ sessionId, sessionRoute, toolInfo }) => {
      if (!botInstance) {
        logger.error("Bot or chat ID not available for sending tool notification");
        return;
      }

      const isFileMutationTool = FILE_MUTATION_TOOLS.has(toolInfo.tool);
      const { mode: outputMode, showCalls } = getToolOutputPolicy(sessionRoute ?? sessionId);
      if (!showCalls || isFileMutationTool || toolInfo.tool === "task") {
        return;
      }

      try {
        const target = getTargetBySessionRoute(sessionRoute ?? sessionId);
        const projectWorktree = target ? getCurrentProject(target.scopeKey)?.worktree : undefined;
        const message = formatToolInfo(toolInfo, projectWorktree, outputMode);
        if (!message) {
          return;
        }

        const status = "status" in toolInfo.state ? toolInfo.state.status : undefined;
        const streamKey =
          toolInfo.tool === "todowrite" ? TODO_STREAM_PREFIX : getToolStreamKey(toolInfo.callId);

        await liveStream.breakServiceBoundary(sessionRoute ?? sessionId);

        if (status === "running") {
          liveStream.replaceServiceByPrefix(sessionRoute ?? sessionId, streamKey, `⏳ ${message}`);
          return;
        }

        if (status === "error") {
          liveStream.replaceServiceByPrefix(sessionRoute ?? sessionId, streamKey, `❌ ${message}`);
          return;
        }

        liveStream.replaceServiceByPrefix(sessionRoute ?? sessionId, streamKey, `✅ ${message}`);
      } catch (err) {
        logger.error("Failed to send tool notification to Telegram:", err);
      }
    },
    onSubagent: async ({ sessionId, sessionRoute, subagents }) => {
      if (!getToolOutputPolicy(sessionRoute ?? sessionId).showCalls) {
        return;
      }

      try {
        const renderedCards = renderSubagentCards(subagents);
        liveStream.replaceServiceByPrefix(
          sessionRoute ?? sessionId,
          SUBAGENT_STREAM_PREFIX,
          renderedCards,
        );
      } catch (err) {
        logger.error("Failed to render subagent activity for Telegram:", err);
      }
    },
    onToolFile: async ({ sessionId, sessionRoute, fileInfo }) => {
      if (!botInstance) {
        logger.error("Bot or chat ID not available for sending file");
        return;
      }

      const { mode: outputMode, showFiles } = getToolOutputPolicy(sessionRoute ?? sessionId);
      if (!showFiles) {
        return;
      }

      try {
        const target = getTargetBySessionRoute(sessionRoute ?? sessionId);
        const projectWorktree = target ? getCurrentProject(target.scopeKey)?.worktree : undefined;
        const toolMessage = formatToolInfo(fileInfo, projectWorktree, outputMode);
        const caption = prepareDocumentCaption(toolMessage || fileInfo.fileData.caption);

        await liveStream.sealCurrentMessage(sessionRoute ?? sessionId, false, true);
        await sendSessionDocumentMessage(sessionRoute ?? sessionId, {
          ...fileInfo.fileData,
          caption,
        });
      } catch (err) {
        logger.error("Failed to send file to Telegram:", err);
      }
    },
    onQuestion: async ({ sessionId, sessionRoute, questions, requestId }) =>
      await presentQuestion(sessionRoute ?? sessionId, questions, requestId),
    onPermission: async ({ sessionId, sessionRoute, request }) => {
      if (!botInstance) {
        logger.error("Bot or chat ID not available for showing permission request");
        return;
      }

      const target = getTargetBySessionRoute(sessionRoute ?? sessionId);
      if (!target) {
        return;
      }

      await liveStream.sealCurrentMessage(sessionRoute ?? sessionId);

      logger.info(
        `[Bot] Received permission request from agent: type=${request.permission}, requestID=${request.id}`,
      );
      await showPermissionRequest(
        botInstance.api,
        target.chatId,
        request,
        target.scopeKey,
        target.threadId,
        sessionRoute ?? null,
      );
    },
    onThinking: async ({ sessionId, sessionRoute }) => {
      if (config.bot.hideThinkingMessages || !botInstance) {
        return;
      }

      const target = getTargetBySessionRoute(sessionRoute ?? sessionId);
      if (!target) {
        return;
      }

      logger.debug("[Bot] Agent started thinking");
      liveStream.showThinking(sessionRoute ?? sessionId, t("bot.thinking"));
    },
    onSessionError: async ({ sessionId, sessionRoute, message }) => {
      if (!botInstance) {
        clearPromptResponseMode(sessionRoute ?? sessionId);
        assistantRunState.clearRun(sessionRoute ?? sessionId, "session_error_no_bot");
        return;
      }

      const target = getTargetBySessionRoute(sessionRoute ?? sessionId);
      if (!target) {
        clearPromptResponseMode(sessionRoute ?? sessionId);
        assistantRunState.clearRun(sessionRoute ?? sessionId, "session_error_no_target");
        return;
      }

      clearPromptResponseMode(sessionRoute ?? sessionId);
      assistantRunState.clearRun(sessionRoute ?? sessionId, "session_error");
      await liveStream.flushSession(sessionRoute ?? sessionId);
      await liveStream.sealCurrentMessage(sessionRoute ?? sessionId, true);

      const normalizedMessage = message.trim() || t("common.unknown_error");
      if (isOperationAbortedSessionError(normalizedMessage)) {
        logger.info(`[Bot] Suppressing session.abort error notification for ${sessionId}`);
        return;
      }

      const route =
        typeof sessionRoute === "string" ? defaultSessionRoute(sessionRoute) : sessionRoute;
      if (
        sessionErrorThrottle.shouldSuppress(
          `${route?.serverId ?? "default"}:${sessionId}`,
          normalizedMessage,
        )
      ) {
        logger.debug(`[Bot] Suppressing duplicate session.error notification for ${sessionId}`);
        return;
      }

      const truncatedMessage =
        normalizedMessage.length > SESSION_ERROR_MESSAGE_MAX_LENGTH
          ? `${normalizedMessage.slice(0, SESSION_ERROR_MESSAGE_MAX_LENGTH - 3)}...`
          : normalizedMessage;

      await botInstance.api
        .sendMessage(target.chatId, t("bot.session_error", { message: truncatedMessage }), {
          ...getThreadSendOptions(target.threadId),
        })
        .catch((err) => {
          logger.error("[Bot] Failed to send session.error message:", err);
        });
    },
    onSessionRetry: async ({ sessionId, sessionRoute, retryInfo }) => {
      if (!botInstance) {
        return;
      }

      const normalizedMessage = retryInfo.message.trim() || t("common.unknown_error");
      const truncatedMessage =
        normalizedMessage.length > SESSION_ERROR_MESSAGE_MAX_LENGTH
          ? `${normalizedMessage.slice(0, SESSION_ERROR_MESSAGE_MAX_LENGTH - 3)}...`
          : normalizedMessage;

      const retryMessage = t("bot.session_retry", { message: truncatedMessage });
      liveStream.pushServiceUpdate(sessionRoute ?? sessionId, retryMessage);
    },
  },
});

function isGroupGeneralControlScope(ctx: Context): boolean {
  const scope = getScopeFromContext(ctx);
  const isForumEnabled =
    ctx.chat?.type === CHAT_TYPE.SUPERGROUP &&
    Reflect.get(ctx.chat, TELEGRAM_CHAT_FIELD.IS_FORUM) === true;

  return Boolean(
    isForumEnabled &&
    scope?.context === SCOPE_CONTEXT.GROUP_GENERAL &&
    ctx.chat &&
    getCurrentProject(scope.key),
  );
}

async function handleAudioWithoutStt(ctx: Context, deps: ProcessPromptDeps): Promise<void> {
  const source = getUploadSourceFromMessage(ctx);
  if (source) {
    await handleFileUpload(ctx, source, ctx.message?.caption || "", deps);
  }
}

async function answerQuestionOrPrompt(
  ctx: Context,
  text: string,
  deps: ProcessPromptDeps,
): Promise<boolean> {
  if (await releaseDetachedQuestionForText(ctx, text)) {
    return await processUserPrompt(ctx, text, deps);
  }
  await handleQuestionTextAnswer(ctx, text);
  return true;
}

function isUnconfiguredGroupScope(ctx: Context): boolean {
  const scope = getScopeFromContext(ctx);
  return Boolean(ctx.chat?.type !== CHAT_TYPE.PRIVATE && scope && !getCurrentProject(scope.key));
}

/**
 * Routes messages posted in the transcription topic. Returns true when the message was
 * consumed, so it is never sent to OpenCode as a prompt.
 */
async function handleTranscribeTopicMessage(ctx: Context): Promise<boolean> {
  if (!isTranscribeTopicContext(ctx)) {
    return false;
  }

  if (getTranscribeMediaInput(ctx)) {
    // Not awaited: grammY handles updates one by one, so a long transcription would block the whole bot
    // and later files could never join the queue.
    void handleTranscribeMedia(ctx).catch((error: unknown) => {
      logger.error("[Transcribe] Background transcription failed", error);
    });
  } else {
    await ctx.reply(t("transcribe.only_files"));
  }
  return true;
}

function isUnboundGroupTopicScope(ctx: Context): boolean {
  const scope = getScopeFromContext(ctx);
  return Boolean(
    ctx.chat?.type !== CHAT_TYPE.PRIVATE &&
    scope?.context === SCOPE_CONTEXT.GROUP_TOPIC &&
    !getTopicBindingByScopeKey(scope.key),
  );
}

/**
 * Gate for a topic message without a binding. Returns true when the message is stopped here.
 * Silent when the ledger has no entry; otherwise see src/topic/unbound-gate.ts.
 */
async function handleUnboundGroupTopic(ctx: Context): Promise<boolean> {
  if (!isUnboundGroupTopicScope(ctx)) {
    return false;
  }
  const scope = getScopeFromContext(ctx);
  if (!scope || scope.threadId === null) {
    return false;
  }
  return answerUnboundTopic(scope.chatId, scope.threadId, (text, options) =>
    ctx.reply(text, options),
  );
}

function recordForumTopicCreated(ctx: Context): void {
  const threadId = ctx.message?.message_thread_id;
  if (ctx.chat?.id === undefined || threadId === undefined) {
    return;
  }
  recordTopicLedgerEvent({
    event: TOPIC_LEDGER_EVENT.CREATED,
    chatId: ctx.chat.id,
    threadId,
    source: "telegram",
  });
}

function shouldSilentlyIgnoreGroupGeneralPrompt(ctx: Context): boolean {
  return isGroupGeneralControlScope(ctx);
}

export const __testingReconciledDelivery = handleReconciledAssistantCompletion;

export const __testing = {
  deliverAssistantCompletion,
  finalizeSessionDelivery,
  prepareSessionForPrompt,
  sessionOutputCoordinator,
  getLiveStream: () => liveStream,
  bindBotInstance,
  ensureEventSubscription,
  ensureGeneralTopicName,
  isGroupGeneralControlScope,
  isUnboundGroupTopicScope,
  isUnconfiguredGroupScope,
  shouldSilentlyIgnoreGroupGeneralPrompt,
  handleUnboundGroupTopic,
  unboundReplyKeyFor,
  recordForumTopicCreated,
};

async function handleReconciledAssistantCompletion(
  route: SessionRoute,
  text: string,
  messageId: string,
): Promise<void> {
  try {
    await deliverAssistantCompletion(route, text, messageId, "reconciled");
  } catch (error) {
    if (!(error instanceof DeliveryExhaustedError)) throw error;
    logger.warn("[Delivery] reconciled completion exhausted", {
      sessionRoute: route,
      errorName: error.name,
      errorCategory: classifyTelegramDeliveryError(error),
    });
  }
}

function prepareDocumentCaption(caption: string): string {
  const normalizedCaption = caption.trim();
  if (!normalizedCaption) {
    return "";
  }

  if (normalizedCaption.length <= TELEGRAM_DOCUMENT_CAPTION_MAX_LENGTH) {
    return normalizedCaption;
  }

  return `${normalizedCaption.slice(0, TELEGRAM_DOCUMENT_CAPTION_MAX_LENGTH - 3)}...`;
}

// The exhausted status is persisted before the notice is sent, so a crash between the two
// never repeats the notice (at-most-once).
async function markAssistantDeliveryExhaustedAndNotify(
  route: SessionRoute,
  openCodeMessageId: string,
  target: { chatId: number; threadId: number | null },
): Promise<void> {
  const becameExhausted = await markAssistantDeliveryExhausted(route.serverId, route.sessionId, openCodeMessageId);
  if (!becameExhausted) return;
  try {
    await botInstance?.api.sendMessage(target.chatId, t("delivery.retry_exhausted"), getThreadSendOptions(target.threadId));
  } catch (error) {
    const errorCode = Reflect.get(Object(error), "error_code");
    logger.error("[Delivery] could not send retry exhaustion notice", {
      sessionRoute: route,
      openCodeMessageId,
      chatId: target.chatId,
      threadId: target.threadId,
      errorName: error instanceof Error ? error.name : typeof error,
      errorCategory: classifyTelegramDeliveryError(error),
      ...(typeof errorCode === "number" ? { error_code: errorCode } : {}),
    });
  }
}

async function deliverAssistantCompletion(
  sessionRoute: SessionRoute | string,
  messageText: string,
  openCodeMessageId?: string,
  deliveryPath: "streamed" | "reconciled" = "streamed",
  // True for every queued completion except the last one of the batch: the run footer and the end
  // of the run belong to the last delivered message.
  hasLaterCompletion: boolean = false,
): Promise<void> {
  const route = typeof sessionRoute === "string" ? defaultSessionRoute(sessionRoute) : sessionRoute;
  if (!openCodeMessageId) {
    clearPromptResponseMode(route);
    assistantRunState.clearRun(route, "delivery_missing_message_id");
    logger.warn("[Delivery] completion has no stable OpenCode message ID", {
      serverId: route.serverId,
      sessionId: route.sessionId,
      path: deliveryPath,
      result: "missing_message_id",
    });
    return;
  }
  const normalizedMessageText = messageText.trim();
  if (!normalizedMessageText) {
    return;
  }

  const currentRun = hasLaterCompletion ? null : assistantRunState.getRun(route);
  const finalMessageText = currentRun
    ? `${normalizedMessageText}\n\n${formatAssistantRunFooter(currentRun)}`
    : normalizedMessageText;

  if (!botInstance) {
    clearPromptResponseMode(route);
    assistantRunState.clearRun(route, "delivery_no_bot");
    logger.error("Bot not available for sending message");
    return;
  }

  const target = getTargetBySessionRoute(route);
  const origin = getDeliveryOrigin(route.serverId, route.sessionId);
  if (!target) {
    logger.warn("[Delivery] route lookup unresolved", {
      serverId: route.serverId,
      sessionId: route.sessionId,
      openCodeMessageId,
      chatId: origin?.chatId ?? null,
      threadId: origin?.threadId ?? null,
      ...(origin?.updateId !== undefined ? { updateId: origin.updateId } : {}),
      ...(origin?.messageId !== undefined ? { telegramOriginMessageId: origin.messageId } : {}),
      path: deliveryPath,
      result: "missing_route",
    });
    clearPromptResponseMode(route);
    assistantRunState.clearRun(route, "delivery_no_target");
    return;
  }

  const claim = await claimAssistantDelivery(route.serverId, route.sessionId, openCodeMessageId);
  if (claim === "exhausted") {
    clearPromptResponseMode(route);
    assistantRunState.clearRun(route, "delivery_exhausted");
    logger.error("[Delivery] completion retry budget exhausted", {
      serverId: route.serverId,
      sessionId: route.sessionId,
      openCodeMessageId,
      chatId: target.chatId,
      threadId: target.threadId,
      path: deliveryPath,
      result: "retry_exhausted",
    });
    throw new DeliveryExhaustedError("Assistant delivery retry limit reached; completion is exhausted");
  }
  if (claim !== "claimed") {
    logger.info("[Delivery] dedupe decision", {
      serverId: route.serverId,
      sessionId: route.sessionId,
      openCodeMessageId,
      chatId: target.chatId,
      threadId: target.threadId,
      path: deliveryPath,
      result: claim,
    });
    return;
  }
  const correlation = {
    serverId: route.serverId, sessionId: route.sessionId, openCodeMessageId,
    chatId: target.chatId, threadId: target.threadId,
    ...(origin?.updateId !== undefined ? { updateId: origin.updateId } : {}),
    ...(origin?.messageId !== undefined ? { telegramOriginMessageId: origin.messageId } : {}),
    path: deliveryPath,
  };
  logger.info("[Delivery] dedupe decision", { ...correlation, result: claim });

  syncKeyboardContextFromPinnedState(target.scopeKey);
  let permanentEditFallback = false;

  const telegramMessageIds = [
    ...(getAssistantDeliveries().find(
      (record) => record.serverId === route.serverId &&
        record.sessionId === route.sessionId &&
        record.openCodeMessageId === openCodeMessageId,
    )?.telegramMessageIds ?? []),
  ];
  try {
    const activeBot = botInstance;
    if (!activeBot) {
      clearPromptResponseMode(route);
      assistantRunState.clearRun(route, "delivery_no_bot");
      return;
    }

    const assistantParseMode = getAssistantParseMode();
    const format = assistantParseMode === "MarkdownV2" ? "markdown_v2" : "raw";
    const finalParts = renderAssistantFinalPartsSafe(finalMessageText);
    const formattedParts = formatSummaryWithRawFallback(finalMessageText);
    const ttsKeyboard = createTtsReplyKeyboard({
      route,
      chatId: target.chatId,
      threadId: target.threadId,
      text: normalizedMessageText,
    });

    if (formattedParts.length === 1) {
      const streamedMessageIds = liveStream.getLastDeliveredMessageIds(route, openCodeMessageId);
      let finalizedInPlace: boolean;
      try {
        finalizedInPlace = await liveStream.finalizeCurrentMessage(route, {
          assistantMessageId: openCodeMessageId,
          format,
          includeKeyboard: keyboardManager.isInitialized(target.scopeKey),
          rawFallbackText: formattedParts[0]?.rawFallbackText,
          renderedPart: finalParts[0],
          inlineKeyboard: ttsKeyboard ?? undefined,
        });
      } catch (error) {
        // Not-editable 400 and other permanent rejections are terminal for this message: fall back
        // to one full send, then mark exhausted so the queue moves on. Transient and ambiguous
        // errors still throw, so the queue stops and keeps order for the next run.
        if (!isTelegramMessageNotEditableError(error) && classifyTelegramDeliveryError(error) !== "permanent") {
          throw error;
        }
        permanentEditFallback = true;
        finalizedInPlace = false;
      }

      if (finalizedInPlace) {
        // The streamed message was already sent by Telegram; no send response is
        // available here, so only mark delivered without inventing a Telegram ID.
        const existingDelivery = getAssistantDeliveries().find(
          (record) =>
            record.serverId === route.serverId &&
            record.sessionId === route.sessionId &&
            record.openCodeMessageId === openCodeMessageId,
        );
        const knownMessageIds = [...(existingDelivery?.telegramMessageIds ?? []), ...streamedMessageIds];
        await persistAssistantDeliveryCompletion(
          route.serverId,
          route.sessionId,
          openCodeMessageId,
          knownMessageIds,
        );
        const promptActorId = consumePromptActor(route);
        const ttsSent = await sendTtsResponseForSession({
          api: activeBot.api,
          sessionRoute: route,
          chatId: target.chatId,
          threadId: target.threadId,
          actorId: promptActorId,
          text: normalizedMessageText,
          durableRecord: (telegramMessageId) => persistAssistantTtsMessage(route.serverId, route.sessionId, openCodeMessageId, telegramMessageId),
          durableDelivery: true,
        });

        logger.debug("[Bot] Assistant completion finalized in place", {
          sessionRoute: route,
          ttsSent,
        });
        if (!hasLaterCompletion) {
          assistantRunState.finishRun(route, "final_delivery_in_place");
        }
        return;
      }
    }

    const storedDelivery = getAssistantDeliveries().find(
      (record) =>
        record.serverId === route.serverId &&
        record.sessionId === route.sessionId &&
        record.openCodeMessageId === openCodeMessageId,
    );
    const chunkIndexes = getUndeliveredChunkIndexes(
      storedDelivery?.telegramMessageIds ?? [],
      finalParts.length,
    );
    for (const index of chunkIndexes) {
      const isLastPart = index === finalParts.length - 1;
      const MAX_ATTEMPTS = MAX_429_RETRIES + 1;
      let attempt = storedDelivery?.attemptsByChunk?.[String(index)] ?? 0;

      if (attempt >= MAX_ATTEMPTS) {
        await markAssistantDeliveryExhaustedAndNotify(route, openCodeMessageId, target);
        logger.error("[Delivery] bounded retries exhausted", { ...correlation, attempt, result: "retry_exhausted" });
        throw new DeliveryExhaustedError(`Assistant delivery retry limit reached for chunk ${index}`);
      }

      while (attempt < MAX_ATTEMPTS) {
        let sentMessageId: number;
        try {
          const sendAttempt = attempt + 1;
          await persistAssistantChunkAttempt(route.serverId, route.sessionId, openCodeMessageId, index, sendAttempt);
          logger.info("[Delivery] send attempt", { ...correlation, attempt: sendAttempt, result: "started" });
          const sentMessage = await sendBotRenderedPart({
            api: activeBot.api,
            chatId: target.chatId,
            part: finalParts[index],
            options: {
              ...(isLastPart && ttsKeyboard
                ? { reply_markup: ttsKeyboard }
                : isLastPart && keyboardManager.isInitialized(target.scopeKey)
                  ? { reply_markup: keyboardManager.getKeyboard(target.scopeKey) }
                  : {}),
              disable_notification: !isLastPart,
              ...getThreadSendOptions(target.threadId),
            },
          });
          sentMessageId = sentMessage.message_id;
        } catch (error) {
          attempt++;
          const errorCategory = classifyTelegramDeliveryError(error);
          await persistAssistantChunkRetry(route.serverId, route.sessionId, openCodeMessageId, attempt);
          // Telegram may accept a send before its response is lost. Bounded automatic
          // retry is at-least-once and can duplicate that chunk; exactly-once is impossible
          // across Telegram and local settings without a shared transaction.
          logger.warn("[Delivery] send failure", {
            ...correlation,
            attempt,
            result: errorCategory === "permanent" ? "permanent_failure" : "retrying",
            errorCategory,
          });
          if (permanentEditFallback && errorCategory !== "rate_limited") {
            // Terminal for this message only: mark it exhausted and notify, so the queue loop
            // moves on instead of re-attempting it on every later run.
            await markAssistantDeliveryExhaustedAndNotify(route, openCodeMessageId, target);
            logger.error("[Delivery] full fallback send failed", { ...correlation, result: "failed" });
            throw new DeliveryExhaustedError(`Full fallback send failed for chunk ${index}`, { cause: error });
          }
          if (attempt >= MAX_ATTEMPTS) {
            await markAssistantDeliveryExhaustedAndNotify(route, openCodeMessageId, target);
            logger.error("[Delivery] bounded retries exhausted", { ...correlation, attempt, result: "retry_exhausted" });
            throw new DeliveryExhaustedError(`Assistant delivery retry limit reached for chunk ${index}`, { cause: error });
          }
          if (errorCategory === "permanent") {
            // A permanent Telegram rejection will never succeed on retry. Mark only this
            // message exhausted (terminal, notified) so the queue loop can continue with the
            // next completion instead of stalling on it.
            await markAssistantDeliveryExhaustedAndNotify(route, openCodeMessageId, target);
            logger.error("[Delivery] permanent send failure, message exhausted", {
              ...correlation,
              attempt,
              result: "permanent_exhausted",
            });
            throw new DeliveryExhaustedError(`Assistant delivery permanently rejected for chunk ${index}`, { cause: error });
          }

          const retryAfterMs = getTelegramRetryAfterMs(error) ?? Math.min(250 * 2 ** (attempt - 1), 2000);
          await new Promise((resolve) => setTimeout(resolve, retryAfterMs + 100));
          continue;
        }
        try {
          await persistAssistantChunkMessage(route.serverId, route.sessionId, openCodeMessageId, index, sentMessageId);
        } catch (checkpointError) {
          await persistAssistantChunkRetry(route.serverId, route.sessionId, openCodeMessageId, attempt + 1);
          logger.warn("[Delivery] Telegram accepted chunk but checkpoint failed", {
            ...correlation,
            telegramMessageId: sentMessageId,
            attempt: attempt + 1,
            result: "checkpoint_failed_retryable",
            errorCategory: "local_persistence",
          });
          throw checkpointError;
        }
        telegramMessageIds.push(sentMessageId);
        logger.info("[Delivery] send success", {
          ...correlation,
          telegramMessageId: sentMessageId,
          attempt: attempt + 1,
          result: "sent",
        });
        break;
      }
    }

    await persistAssistantDeliveryCompletion(
      route.serverId,
      route.sessionId,
      openCodeMessageId,
      telegramMessageIds,
    );

    const promptActorId = consumePromptActor(route);
    const ttsSent = await sendTtsResponseForSession({
      api: activeBot.api,
      sessionRoute: route,
      chatId: target.chatId,
      threadId: target.threadId,
      actorId: promptActorId,
      text: normalizedMessageText,
      durableRecord: (telegramMessageId) => persistAssistantTtsMessage(route.serverId, route.sessionId, openCodeMessageId, telegramMessageId),
      durableDelivery: true,
    });

    logger.debug("[Bot] Assistant completion finalized", {
      sessionRoute: route,
      partCount: finalParts.length,
      ttsSent,
    });
    if (!hasLaterCompletion) {
      assistantRunState.finishRun(route, "final_delivery_sent");
    }
  } catch (err) {
    clearPromptResponseMode(route);
    assistantRunState.clearRun(route, "delivery_failed");
    logger.warn("[Delivery] terminal send failure", {
      ...correlation,
      result: "failed",
      errorCategory: classifyTelegramDeliveryError(err),
    });
    logger.warn("[Bot] Assistant message delivery failed; keeping event processing active");
    throw err;
  }
}

function syncKeyboardContextFromPinnedState(scopeKey: string): void {
  const contextInfo = contextStateManager.get(scopeKey);
  if (!contextInfo) {
    keyboardManager.clearContext(scopeKey);
    return;
  }

  keyboardManager.updateContext(contextInfo.tokensUsed, contextInfo.tokensLimit, scopeKey);
}

async function sendSessionTextMessage(
  sessionRoute: SessionRoute | string,
  text: string,
  format: "raw" | "markdown_v2" = "raw",
  includeKeyboard: boolean = false,
): Promise<number | null> {
  if (!botInstance) {
    return null;
  }

  const target = getTargetBySessionRoute(sessionRoute);
  if (!target) {
    return null;
  }

  const activeBot = botInstance;
  if (!activeBot) {
    return null;
  }

  const message = await sendBotText({
    api: activeBot.api,
    chatId: target.chatId,
    text,
    options: {
      ...(includeKeyboard && keyboardManager.isInitialized(target.scopeKey)
        ? { reply_markup: keyboardManager.getKeyboard(target.scopeKey) }
        : {}),
      disable_notification: true,
      ...getThreadSendOptions(target.threadId),
    },
    format,
  });

  return message.message_id;
}

async function editSessionTextMessage(
  sessionRoute: SessionRoute | string,
  messageId: number,
  text: string,
  format: "raw" | "markdown_v2" = "raw",
  _includeKeyboard: boolean = false,
  rawFallbackText?: string,
): Promise<void> {
  if (!botInstance) {
    return;
  }

  const target = getTargetBySessionRoute(sessionRoute);
  if (!target) {
    return;
  }

  const activeBot = botInstance;
  if (!activeBot) {
    return;
  }

  try {
    await editBotText({
      api: activeBot.api,
      chatId: target.chatId,
      messageId,
      text,
      rawFallbackText,
      format,
    });
  } catch (error) {
    if (isTelegramMessageNotModifiedError(error)) {
      logger.debug("[Bot] Suppressing no-op message edit", {
        sessionRoute,
        messageId,
      });
      return;
    }

    throw error;
  }
}

async function deleteSessionMessage(
  sessionRoute: SessionRoute | string,
  messageId: number,
): Promise<void> {
  if (!botInstance) {
    return;
  }

  const target = getTargetBySessionRoute(sessionRoute);
  if (!target) {
    return;
  }

  const activeBot = botInstance;
  if (!activeBot) {
    return;
  }

  await activeBot.api.deleteMessage(target.chatId, messageId);
}

async function sendSessionDocumentMessage(
  sessionRoute: SessionRoute | string,
  fileData: { filename: string; buffer: Buffer; caption: string },
): Promise<void> {
  if (!botInstance) {
    return;
  }

  const target = getTargetBySessionRoute(sessionRoute);
  if (!target) {
    return;
  }

  const activeBot = botInstance;
  if (!activeBot) {
    return;
  }

  logger.debug(
    `[Bot] Sending code file: ${fileData.filename} (${fileData.buffer.length} bytes, session=${typeof sessionRoute === "string" ? sessionRoute : sessionRoute.sessionId})`,
  );

  let attempt = 0;
  const MAX_ATTEMPTS = 3;

  while (true) {
    try {
      await activeBot.api.sendDocument(
        target.chatId,
        new InputFile(fileData.buffer, fileData.filename),
        {
          caption: fileData.caption,
          disable_notification: true,
          ...getThreadSendOptions(target.threadId),
        },
      );
      return;
    } catch (error) {
      attempt++;
      const retryAfterMs = getTelegramRetryAfterMs(error);
      if (!retryAfterMs || attempt > MAX_ATTEMPTS) {
        throw error;
      }

      logger.info(
        `[Bot] Telegram rate limit; retrying document send in ${retryAfterMs}ms (attempt ${attempt}/${MAX_ATTEMPTS})`,
        {
          sessionRoute,
          filename: fileData.filename,
        },
      );
      await new Promise((resolve) => setTimeout(resolve, retryAfterMs + 100));
    }
  }
}

const liveStream = new LiveStream({
  throttleMs: config.bot.responseStreamThrottleMs,
  sendText: async (
    sessionRoute,
    text: string,
    format: "raw" | "markdown_v2" = "raw",
    includeKeyboard: boolean = false,
  ) => await sendSessionTextMessage(sessionRoute, text, format, includeKeyboard),
  editText: async (
    sessionRoute,
    messageId: number,
    text: string,
    format: "raw" | "markdown_v2" = "raw",
    includeKeyboard: boolean = false,
    rawFallbackText?: string,
  ) =>
    await editSessionTextMessage(
      sessionRoute,
      messageId,
      text,
      format,
      includeKeyboard,
      rawFallbackText,
    ),
  editRenderedPart: async (
    sessionRoute,
    messageId,
    part,
    _includeKeyboard = false,
    inlineKeyboard,
  ) => {
    if (!botInstance) {
      return;
    }

    const target = getTargetBySessionRoute(sessionRoute);
    if (!target) {
      return;
    }

    await editBotRenderedPart({
      api: botInstance.api,
      chatId: target.chatId,
      messageId,
      part,
      options: inlineKeyboard ? { reply_markup: inlineKeyboard } : undefined,
    });
  },
  deleteText: async (sessionRoute, messageId) =>
    await deleteSessionMessage(sessionRoute, messageId),
});

async function ensureCommandsInitialized(ctx: Context, next: NextFunction): Promise<void> {
  if (!ctx.from || !config.telegram.allowedUserIds.includes(ctx.from.id)) {
    await next();
    return;
  }

  if (!ctx.chat) {
    logger.warn("[Bot] Cannot initialize commands: chat context is missing");
    await next();
    return;
  }

  if (initializedCommandChats.has(ctx.chat.id)) {
    await next();
    return;
  }

  try {
    if (ctx.chat.type === CHAT_TYPE.PRIVATE) {
      await ctx.api.setMyCommands(getLocalizedDmBotCommands(), {
        scope: {
          type: "chat",
          chat_id: ctx.chat.id,
        },
      });
    } else {
      await ctx.api.setMyCommands(BOT_COMMANDS, {
        scope: {
          type: "chat_member",
          chat_id: ctx.chat.id,
          user_id: ctx.from.id,
        },
      });
    }

    initializedCommandChats.add(ctx.chat.id);
    logger.info(
      `[Bot] Commands initialized for authorized user in chat (chat_id=${ctx.chat.id}, user_id=${ctx.from.id})`,
    );
  } catch (err) {
    logger.error("[Bot] Failed to set commands:", err);
  }

  await next();
}

async function ensureEventSubscription(serverId: string, directory: string): Promise<void> {
  if (!directory) {
    logger.error("No directory found for event subscription");
    return;
  }

  summaryAggregator.setOnCleared(() => {
    sessionOutputCoordinator.clearAll();
    void liveStream.clearAll("summary_aggregator_clear");
  });

  summaryAggregator.setOnMessageUpdated((sessionId, messageId, messageText, route) => {
    sessionOutputCoordinator.dispatch({
      kind: "assistant_update",
      sessionId,
      ...(route ? { sessionRoute: route } : {}),
      messageId,
      text: messageText,
    });
  });

  summaryAggregator.setOnComplete((sessionId, messageId, messageText, route) => {
    const resolvedRoute = route ?? defaultSessionRoute(sessionId);
    sessionOutputCoordinator.dispatch({
      kind: "assistant_complete", sessionId, sessionRoute: resolvedRoute, messageId, text: messageText,
    });
    sessionOutputCoordinator.scheduleFinalDelivery(resolvedRoute);
  });

  summaryAggregator.setOnTool(async (toolInfo) => {
    sessionOutputCoordinator.dispatch({
      kind: "tool",
      sessionId: toolInfo.sessionId,
      ...(toolInfo.route ? { sessionRoute: toolInfo.route } : {}),
      toolInfo,
      visibleToUser:
        getToolOutputPolicy(toolInfo.route ?? toolInfo.sessionId).showCalls &&
        !FILE_MUTATION_TOOLS.has(toolInfo.tool) &&
        toolInfo.tool !== "task",
    });
  });

  summaryAggregator.setOnSubagent((sessionId, subagents, route) => {
    sessionOutputCoordinator.dispatch({
      kind: "subagent",
      sessionId,
      ...(route ? { sessionRoute: route } : {}),
      subagents,
      visibleToUser: getToolOutputPolicy(route ?? sessionId).showCalls,
    });
  });

  summaryAggregator.setOnToolFile(async (fileInfo) => {
    sessionOutputCoordinator.dispatch({
      kind: "tool_file",
      sessionId: fileInfo.sessionId,
      ...(fileInfo.route ? { sessionRoute: fileInfo.route } : {}),
      fileInfo,
    });
  });

  summaryAggregator.setOnQuestion((sessionId, questions, requestID, route) => {
    sessionOutputCoordinator.dispatch({
      kind: "question",
      sessionId,
      ...(route ? { sessionRoute: route } : {}),
      questions,
      requestId: requestID,
    });
  });

  summaryAggregator.setOnQuestionError(async () => {
    logger.info(`[Bot] Question tool failed, clearing active poll and deleting messages`);

    const bindings = listAllTopicBindings();
    for (const binding of bindings) {
      const messageIds = questionManager.getMessageIds(binding.scopeKey);
      for (const messageId of messageIds) {
        await botInstance?.api.deleteMessage(binding.chatId, messageId).catch((err) => {
          logger.error(`[Bot] Failed to delete question message ${messageId}:`, err);
        });
      }

      clearAllInteractionState(INTERACTION_CLEAR_REASON.QUESTION_ERROR, binding.scopeKey);
    }

    clearAllInteractionState(INTERACTION_CLEAR_REASON.QUESTION_ERROR, GLOBAL_SCOPE_KEY);
  });

  summaryAggregator.setOnQuestionClosed(({ sessionID, formID, reason }, route) => {
    if (!botInstance) {
      return;
    }

    logger.info(
      `[Bot] Question closed server-side: formID=${formID}, sessionId=${sessionID}, reason=${reason}`,
    );
    void dismissQuestionRequest(botInstance.api, formID, {
      reason,
      serverId: route?.serverId,
    }).catch((error) => {
      logger.warn("[Bot] Failed to dismiss closed question", { formID, error });
    });
  });

  summaryAggregator.setOnPermission((request, route) => {
    sessionOutputCoordinator.dispatch({
      kind: "permission",
      sessionId: request.sessionID,
      ...(route ? { sessionRoute: route } : {}),
      request,
    });
  });

  summaryAggregator.setOnPermissionReplied(({ sessionID, requestID }, route) => {
    if (!botInstance) {
      return;
    }

    logger.info(
      `[Bot] Permission answered elsewhere: requestID=${requestID}, sessionId=${sessionID}, serverId=${route?.serverId ?? "default"}`,
    );
    void dismissPermissionRequest(botInstance.api, requestID, {
      serverId: route?.serverId ?? "default",
    }).catch((error) => {
      logger.warn("[Bot] Failed to dismiss answered permission prompt", { requestID, error });
    });
  });

  summaryAggregator.setOnTypingIndicator((sessionId, route) => {
    if (!botInstance) {
      return;
    }

    const target = getTargetBySessionRoute(route ?? sessionId);
    if (!target) {
      return;
    }

    void botInstance.api
      .sendChatAction(
        target.chatId,
        TELEGRAM_CHAT_ACTION.TYPING,
        getChatActionThreadOptions(target.threadId),
      )
      .catch((error) => {
        logger.debug("[Bot] Failed to send typing indicator", {
          sessionId,
          chatId: target.chatId,
          threadId: target.threadId,
          error,
        });
      });
  });

  summaryAggregator.setOnThinking(async (sessionId, route) => {
    sessionOutputCoordinator.dispatch({
      kind: "thinking",
      sessionId,
      ...(route ? { sessionRoute: route } : {}),
      visibleToUser: !config.bot.hideThinkingMessages,
    });
  });

  summaryAggregator.setOnTokens(async (sessionId, tokens, route) => {
    const target = getTargetBySessionRoute(route ?? sessionId);
    if (!target) {
      return;
    }

    try {
      logger.debug(`[Bot] Received tokens: input=${tokens.input}, output=${tokens.output}`);

      // Update keyboardManager SYNCHRONOUSLY before any await
      // This ensures keyboard has correct context when onComplete sends the reply
      const contextSize = tokens.input + tokens.cacheRead;
      let contextLimit = pinnedMessageManager.getContextLimit(target.scopeKey);
      if (contextLimit > 0) {
        keyboardManager.updateContext(contextSize, contextLimit, target.scopeKey);
      }

      if (pinnedMessageManager.isInitialized(target.scopeKey)) {
        await pinnedMessageManager.onMessageComplete(tokens, target.scopeKey);

        if (contextLimit <= 0) {
          contextLimit = pinnedMessageManager.getContextLimit(target.scopeKey);
          if (contextLimit > 0) {
            keyboardManager.updateContext(contextSize, contextLimit, target.scopeKey);
          }
        }
      }
    } catch (err) {
      logger.error("[Bot] Error updating pinned message with tokens:", err);
    }
  });

  summaryAggregator.setOnMetadataObservation((observation) => {
    try {
      const { route, sessionId } = observation;
      switch (observation.type) {
        case "step.started":
          assistantRunState.observeStepStarted(route, {
            sessionId,
            modelID: observation.modelID,
            providerID: observation.providerID,
          });
          assistantRunState.setObservedAgent(route, observation.agent, sessionId);
          if (sessionId === route.sessionId) {
            const target = getTargetBySessionRoute(route);
            if (target?.scopeKey) {
              const pending = getPendingSessionSelection(target.scopeKey);
              const isModelPending = Boolean(pending?.sessionId === route.sessionId && pending.model);
              if (!isModelPending) {
                const updatedModel: ModelInfo = {
                  ...getStoredModel(target.scopeKey),
                  modelID: observation.modelID,
                  providerID: observation.providerID,
                };
                selectModel(updatedModel, target.scopeKey);
                keyboardManager.updateModel(updatedModel, target.scopeKey);
              } else {
                const expected = getStoredModel(target.scopeKey);
                if (
                  observation.providerID === expected.providerID &&
                  observation.modelID === expected.modelID
                ) {
                  clearPendingSessionSelection(target.scopeKey, route.sessionId, "model");
                }
              }
              const isAgentPending = Boolean(pending?.sessionId === route.sessionId && pending.agent);
              if (!isAgentPending) {
                selectAgent(observation.agent, target.scopeKey);
                keyboardManager.updateAgent(observation.agent, target.scopeKey);
              } else if (observation.agent === getStoredAgent(target.scopeKey)) {
                clearPendingSessionSelection(target.scopeKey, route.sessionId, "agent");
              }
            }
          }
          break;
        case "step.ended":
          assistantRunState.observeStepEnded(route, {
            sessionId,
            eventId: observation.eventId,
            tokens: observation.tokens,
          });
          break;
        case "child.created":
          assistantRunState.observeChildSession(route, sessionId, {
            modelID: observation.modelID,
            providerID: observation.providerID,
          });
          break;
        case "model.selected":
          assistantRunState.observeStepStarted(route, {
            sessionId,
            modelID: observation.modelID,
            providerID: observation.providerID,
          });
          if (sessionId === route.sessionId) {
            const target = getTargetBySessionRoute(route);
            if (target?.scopeKey) {
              const pending = getPendingSessionSelection(target.scopeKey);
              const isModelPending = Boolean(pending?.sessionId === route.sessionId && pending.model);
              if (!isModelPending) {
                const currentModel = getStoredModel(target.scopeKey);
                const updatedModel: ModelInfo = {
                  ...currentModel,
                  providerID: observation.providerID,
                  modelID: observation.modelID,
                };
                selectModel(updatedModel, target.scopeKey);
                keyboardManager.updateModel(updatedModel, target.scopeKey);
              } else {
                const expected = getStoredModel(target.scopeKey);
                if (
                  observation.providerID === expected.providerID &&
                  observation.modelID === expected.modelID
                ) {
                  clearPendingSessionSelection(target.scopeKey, route.sessionId, "model");
                }
              }
            }
          }
          break;
        case "agent.selected":
          assistantRunState.setObservedAgent(route, observation.agent, sessionId);
          if (sessionId === route.sessionId) {
            const target = getTargetBySessionRoute(route);
            if (target?.scopeKey) {
              const pending = getPendingSessionSelection(target.scopeKey);
              const isAgentPending = Boolean(pending?.sessionId === route.sessionId && pending.agent);
              if (!isAgentPending) {
                selectAgent(observation.agent, target.scopeKey);
                keyboardManager.updateAgent(observation.agent, target.scopeKey);
              } else if (observation.agent === getStoredAgent(target.scopeKey)) {
                clearPendingSessionSelection(target.scopeKey, route.sessionId, "agent");
              }
            }
          }
          break;
      }
    } catch (error) {
      logger.debug("[Bot] Failed to update assistant run metadata", {
        sessionId: observation.sessionId,
        error,
      });
    }
  });

  summaryAggregator.setOnSessionCompacted(async (sessionId, directory, route) => {
    const target = getTargetBySessionRoute(route ?? sessionId);
    if (!target || !pinnedMessageManager.isInitialized(target.scopeKey)) {
      return;
    }

    try {
      logger.info(`[Bot] Session compacted, reloading context: ${sessionId}`);
      await pinnedMessageManager.onSessionCompacted(sessionId, directory, target.scopeKey);
      syncKeyboardContextFromPinnedState(target.scopeKey);
      await pinnedMessageManager.flush(target.scopeKey);

      if (consumePendingCompactionNotice(sessionId)) {
        const contextInfo = contextStateManager.get(target.scopeKey);
        const keyboard = keyboardManager.isInitialized(target.scopeKey)
          ? keyboardManager.getKeyboard(target.scopeKey)
          : undefined;
        const contextText = contextInfo
          ? t("context.after_compaction", { context: formatContextForButton(contextInfo) })
          : t("context.success");

        await botInstance?.api.sendMessage(target.chatId, contextText, {
          ...(keyboard ? { reply_markup: keyboard } : {}),
          ...getThreadSendOptions(target.threadId),
        });
      }
    } catch (err) {
      logger.error("[Bot] Error reloading context after compaction:", err);
    }
  });

  summaryAggregator.setOnSessionIdle((sessionId, route) => {
    sessionOutputCoordinator.dispatch({
      kind: "session_idle",
      sessionId,
      ...(route ? { sessionRoute: route } : {}),
    });
  });

  summaryAggregator.setOnSessionError(async (sessionId, message, route) => {
    sessionOutputCoordinator.dispatch({
      kind: "session_error",
      sessionId,
      ...(route ? { sessionRoute: route } : {}),
      message,
    });
  });

  summaryAggregator.setOnSessionRetry(async (retryInfo) => {
    sessionOutputCoordinator.dispatch({
      kind: "session_retry",
      sessionId: retryInfo.sessionId,
      ...(retryInfo.route ? { sessionRoute: retryInfo.route } : {}),
      retryInfo,
    });
  });

  summaryAggregator.setOnSessionDiff(async (sessionId, diffs, route) => {
    const target = getTargetBySessionRoute(route ?? sessionId);
    if (!target || !pinnedMessageManager.isInitialized(target.scopeKey)) {
      return;
    }

    try {
      await pinnedMessageManager.onSessionDiff(diffs, target.scopeKey);
    } catch (err) {
      logger.error("[Bot] Error updating session diff:", err);
    }
  });

  summaryAggregator.setOnFileChange((change, sessionId, route) => {
    const target = getTargetBySessionRoute(route ?? sessionId);
    if (!target || !pinnedMessageManager.isInitialized(target.scopeKey)) {
      return;
    }
    pinnedMessageManager.addFileChange(change, target.scopeKey);
  });

  const subscriptionKey = createServerDirectoryKey(serverId, directory);
  let eventCallback = eventCallbackByServerDirectory.get(subscriptionKey);

  if (!eventCallback) {
    eventCallback = (event: OpenCodeEvent): void => {
      if (event.type === "session.created") {
        const info = {
          directory: event.data.location.directory,
          time: { updated: event.created },
        };
        safeBackgroundTask({
          taskName: `session.cache.${event.type}`,
          task: () => ingestSessionInfoForCache(info),
        });
      }

      const sessionTitleUpdate = extractSessionTitleUpdate(event);
      if (sessionTitleUpdate) {
        const target = getTargetBySessionRoute({
          serverId,
          sessionId: sessionTitleUpdate.sessionId,
        });
        if (
          target &&
          pinnedMessageManager.isInitialized(target.scopeKey) &&
          pinnedMessageManager.getState(target.scopeKey).sessionId === sessionTitleUpdate.sessionId
        ) {
          safeBackgroundTask({
            taskName: "pinned.title.sync_from_event",
            task: () =>
              pinnedMessageManager.onSessionTitleUpdate(sessionTitleUpdate.title, target.scopeKey),
          });
        }
      }
      if (sessionTitleUpdate && botInstance) {
        const activeBot = botInstance;
        safeBackgroundTask({
          taskName: "topic.title.sync_from_event",
          task: () =>
            syncTopicTitleForSession(
              activeBot.api,
              serverId,
              sessionTitleUpdate.sessionId,
              sessionTitleUpdate.title,
            ),
          onError: (syncError) => {
            logger.debug("[Bot] Failed to sync topic title from session.updated", {
              sessionId: sessionTitleUpdate.sessionId,
              syncError,
            });
          },
        });
      }

      if (event.type === "permission.asked") {
        notePermissionDirectory(serverId, event.location?.directory);
      }

      if (event.type === "server.connected" && botInstance) {
        void recoverPendingPermissions(botInstance.api, { serverId });
        void recoverPendingQuestions({ serverId });
        const connectedServerId = serverId;
        safeBackgroundTask({
          taskName: "assistant.delivery.retryable_recovery",
          logError: false,
          task: async () => {
            const { client } = await getClientForServer(connectedServerId);
            for (const record of getAssistantDeliveries()) {
              if (record.serverId !== connectedServerId || (record.status !== "retryable" && record.status !== "unresolved")) continue;
              let assistant: import("@opencode/client").SessionMessageInfo | undefined;
              let cursor: string | undefined;
              const RECOVERY_PAGE_SIZE = 50;
              const MAX_RECOVERY_PAGES = 100;
              let page = 0;
              while (!assistant && page < MAX_RECOVERY_PAGES) {
                const messages = await client.message.list({ sessionID: record.sessionId, limit: RECOVERY_PAGE_SIZE, type: "assistant", ...(cursor ? { cursor } : {}) });
                assistant = messages.data.find((item) => item.type === "assistant" && item.id === record.openCodeMessageId);
                if (messages.data.length < RECOVERY_PAGE_SIZE) break;
                cursor = messages.cursor.next ?? undefined;
                if (!cursor) break;
                page += 1;
              }
              if (!assistant) {
                await markAssistantDeliveryUnresolved(record.serverId, record.sessionId, record.openCodeMessageId);
                logger.warn("[Delivery] recovery message not found within bounded history scan", {
                  serverId: record.serverId, sessionId: record.sessionId, openCodeMessageId: record.openCodeMessageId,
                  chatId: getDeliveryOrigin(record.serverId, record.sessionId)?.chatId,
                  threadId: getDeliveryOrigin(record.serverId, record.sessionId)?.threadId ?? null,
                  attempt: record.attempts, result: page >= MAX_RECOVERY_PAGES ? "unresolved_history_limit" : "unresolved_message_missing",
                });
                continue;
              }
              const text = assistant.type === "assistant"
                ? assistant.content.filter((part) => part.type === "text").map((part) => part.text).join("\n")
                : "";
              if (text && assistant.type === "assistant") {
                if (record.status === "unresolved") await markAssistantDeliveryRetryable(record.serverId, record.sessionId, record.openCodeMessageId);
                await handleReconciledAssistantCompletion(
                  { serverId: connectedServerId, sessionId: record.sessionId },
                  text,
                  record.openCodeMessageId,
                );
              }
            }
          },
          onError: (error) => logger.warn("[Delivery] retryable recovery failed", {
            serverId,
            path: "reconciled",
            result: "error",
            errorCategory: classifyTelegramDeliveryError(error),
          }),
        });
      }

      if (event.type === "session.text.ended" && botInstance && !summaryAggregator.isTrackingSession({
        serverId,
        sessionId: event.data.sessionID,
      })) {
        const { sessionID, assistantMessageID } = event.data;
        const completionEvent = event;
        const completionServerId = serverId;
        const origin = getDeliveryOrigin(completionServerId, sessionID);
        if (origin || getSessionRouteTarget(completionServerId, sessionID)) {
          safeBackgroundTask({
            taskName: "assistant.delivery.reconcile",
            logError: false,
            task: async () => {
              await handleReconciledAssistantCompletion(
                { serverId: completionServerId, sessionId: sessionID },
                completionEvent.data.text,
                assistantMessageID,
              );
            },
            onError: (error) => logger.warn("[Delivery] reconciliation failed", {
              serverId: completionServerId,
              sessionId: completionEvent.data.sessionID,
              openCodeMessageId: completionEvent.data.assistantMessageID,
              path: "reconciled",
              result: "error",
              errorCategory: classifyTelegramDeliveryError(error),
            }),
          });
        }
      }

      summaryAggregator.processEvent(event, { serverId });
    };

    eventCallbackByServerDirectory.set(subscriptionKey, eventCallback);
    logger.info(`[Bot] Subscribing to OpenCode events for project`, { serverId, directory });
  }

  subscribeToServerEvents(serverId, directory, eventCallback).catch((err) => {
    logger.error("Failed to subscribe to events:", err);
  });
}

export async function presentQuestion(
  sessionRoute: SessionRoute | string,
  questions: Question[],
  requestId: string,
): Promise<void> {
  if (!botInstance) {
    logger.error("Bot or chat ID not available for showing questions");
    return;
  }

  await liveStream.sealCurrentMessage(sessionRoute, true);

  if (wasQuestionClosed(requestId)) {
    logger.info(`[Bot] Skipping question that was already closed: requestID=${requestId}`);
    return;
  }

  const target = getTargetBySessionRoute(sessionRoute);
  if (!target) {
    return;
  }

  if (
    questionManager.getRequestID(target.scopeKey) === requestId &&
    questionManager.isActive(target.scopeKey)
  ) {
    logger.debug(`[Bot] Question is already shown: requestID=${requestId}`);
    return;
  }

  if (questionManager.isActive(target.scopeKey)) {
    logger.warn("[Bot] Replacing active poll with a new one");

    const previousMessageIds = questionManager.getMessageIds(target.scopeKey);
    for (const messageId of previousMessageIds) {
      await botInstance.api.deleteMessage(target.chatId, messageId).catch(() => {});
    }

    clearAllInteractionState(
      INTERACTION_CLEAR_REASON.QUESTION_REPLACED_BY_NEW_POLL,
      target.scopeKey,
    );
  }

  if (wasQuestionClosed(requestId)) {
    logger.info(`[Bot] Skipping question that was already closed: requestID=${requestId}`);
    return;
  }

  if (
    await resumePersistedQuestionForm(botInstance.api, target.chatId, target.scopeKey, target.threadId, requestId)
  ) {
    logger.info(`[Bot] Restored question form after restart: requestID=${requestId}`);
    return;
  }

  logger.info(`[Bot] Received ${questions.length} questions from agent, requestID=${requestId}`);
  questionManager.startQuestions(
    questions,
    requestId,
    target.scopeKey,
    typeof sessionRoute === "string" ? defaultSessionRoute(sessionRoute) : sessionRoute,
  );
  await showCurrentQuestion(botInstance.api, target.chatId, target.scopeKey, target.threadId);
}

async function presentRecoveredForm({
  route,
  directory,
  form,
}: Parameters<RecoveredFormHandler>[0]): Promise<void> {
  await ensureEventSubscription(route.serverId, directory);
  summaryAggregator.setSession(route);
  sessionOutputCoordinator.dispatch({
    kind: "question",
    sessionId: route.sessionId,
    ...(route.serverId === "default" ? {} : { sessionRoute: route }),
    questions: summaryAggregator.questionsFromForm(form),
    requestId: form.id,
  });
}

async function prepareSessionForPrompt(sessionRoute: SessionRoute): Promise<void> {
  try {
    await sessionOutputCoordinator.flushPendingFinalDelivery(sessionRoute);
  } finally {
    // Seal even when the flush failed: the prompt still goes out (prompt.ts), and an open stream
    // would carry the previous run's service lines into the next answer's first preview. Queued
    // completions stay with the coordinator, so sealing neither drops nor repeats a delivery.
    await liveStream.sealCurrentMessage(sessionRoute, true);
  }
}

function safeCallbackCategory(data?: string): string {
  if (!data) return "N/A";
  if (data.startsWith("tts:")) {
    const parts = data.split(":");
    return `tts:${parts[1] ?? "action"}`;
  }
  if (data.startsWith("ttscfg:")) {
    const parts = data.slice("ttscfg:".length).split(":");
    return `ttscfg:${parts[0] ?? "action"}`;
  }
  if (data.startsWith("book:")) {
    return "book:action";
  }
  return data;
}

export function createBot(): Bot<Context> {
  clearAllInteractionState(INTERACTION_CLEAR_REASON.BOT_STARTUP);

  const botOptions: ConstructorParameters<typeof Bot<Context>>[1] = {};

  if (config.telegram.proxyUrl) {
    const proxyUrl = config.telegram.proxyUrl;
    let agent;

    if (proxyUrl.startsWith("socks")) {
      agent = new SocksProxyAgent(proxyUrl);
      logger.info(`[Bot] Using SOCKS proxy: ${proxyUrl.replace(/\/\/.*@/, "//***@")}`);
    } else {
      agent = new HttpsProxyAgent(proxyUrl);
      logger.info(`[Bot] Using HTTP/HTTPS proxy: ${proxyUrl.replace(/\/\/.*@/, "//***@")}`);
    }

    botOptions.client = {
      baseFetchConfig: {
        agent,
        compress: true,
      },
    };
  }

  const bot = new Bot(config.telegram.token, botOptions);
  bindBotInstance(bot);
  configureRemoteServerAvailability(bot);
  startPermissionRecovery(() => botInstance?.api ?? null);
  startQuestionRecovery(() => botInstance?.api ?? null, presentRecoveredForm);

  bot.api.config.use((prev, method, payload, signal) => {
    return telegramRateLimiter.enqueue(method, payload, () => prev(method, payload, signal));
  });

  // Heartbeat for diagnostics: verify the event loop is not blocked
  let heartbeatCounter = 0;
  setInterval(() => {
    heartbeatCounter++;
    if (heartbeatCounter % 6 === 0) {
      // Log every 30 seconds (5 sec * 6)
      logger.debug(`[Bot] Heartbeat #${heartbeatCounter} - event loop alive`);
    }
  }, 5000);

  // Log all API calls for diagnostics
  let lastGetUpdatesTime = Date.now();
  bot.api.config.use(async (prev, method, payload, signal) => {
    if (method === "getUpdates") {
      const now = Date.now();
      const timeSinceLast = now - lastGetUpdatesTime;
      logger.debug(`[Bot API] getUpdates called (${timeSinceLast}ms since last)`);
      lastGetUpdatesTime = now;
    } else if (method === "sendMessage") {
      logger.debug(`[Bot API] sendMessage to chat ${(payload as { chat_id?: number }).chat_id}`);
    }
    return prev(method, payload, signal);
  });

  bot.use((ctx, next) => {
    bindBotInstance(bot);
    rememberScopeTarget(ctx);
    if (ctx.message && ctx.chat) {
      noteQuestionTopicMessage(ctx.chat.id, getScopeFromContext(ctx)?.threadId ?? null);
    }

    const hasCallbackQuery = !!ctx.callbackQuery;
    const hasMessage = !!ctx.message;
    const callbackData = safeCallbackCategory(ctx.callbackQuery?.data);
    logger.debug(
      `[DEBUG] Incoming update: hasCallbackQuery=${hasCallbackQuery}, hasMessage=${hasMessage}, callbackData=${callbackData}`,
    );
    return next();
  });

  bot.use(askMiddleware);
  bot.use((ctx, next) => transMiddleware(ctx, next));
  bot.use((ctx, next) => transCallbackMiddleware(ctx, next));
  bot.use(authMiddleware);
  bot.use(async (ctx, next) => {
    if (ctx.message && ctx.chat?.type !== CHAT_TYPE.PRIVATE) {
      await ensureGeneralTopicName(ctx);
    }

    await next();
  });
  bot.use(ensureCommandsInitialized);
  bot.use(interactionGuardMiddleware);
  bot.use(scheduledOutputTopicMiddleware);
  bot.use(async (ctx, next) => {
    if (ctx.chat?.type !== CHAT_TYPE.PRIVATE) {
      await next();
      return;
    }

    const text = ctx.message?.text;
    if (text) {
      const commandName = extractCommandName(text);
      if (commandName) {
        if (DM_ALLOWED_COMMAND_SET.has(commandName)) {
          await next();
          return;
        }

        await ctx.reply(t("dm.restricted.command"));
        return;
      }

      await ctx.reply(t("dm.restricted.prompt"));
      return;
    }

    if (ctx.message?.photo || ctx.message?.document || ctx.message?.voice || ctx.message?.audio) {
      await ctx.reply(t("dm.restricted.prompt"));
      return;
    }

    await next();
  });

  const blockMenuWhileInteractionActive = async (
    ctx: Context,
    menuKind?: "agent" | "model" | "variant" | "context",
  ): Promise<boolean> => {
    const activeInteraction = interactionManager.getSnapshot(
      getScopeFromContext(ctx)?.key ?? GLOBAL_SCOPE_KEY,
    );
    if (!activeInteraction) {
      return false;
    }

    const taskStage = String(activeInteraction.metadata.stage ?? "");
    const allowTaskDraftDefaultChange =
      activeInteraction.kind === "task" &&
      activeInteraction.expectedInput === "mixed" &&
      taskStage === "prompt" &&
      (menuKind === "agent" || menuKind === "model" || menuKind === "variant");

    if (allowTaskDraftDefaultChange) {
      return false;
    }

    logger.debug(
      `[Bot] Blocking menu open while interaction active: kind=${activeInteraction.kind}, expectedInput=${activeInteraction.expectedInput}`,
    );
    await ctx.reply(
      activeInteraction.kind === "task"
        ? t("task.blocked.only_defaults_before_prompt")
        : t("interaction.blocked.finish_current"),
    );
    return true;
  };

  bot.command(BOT_COMMAND.START, startCommand);
  bot.command(BOT_COMMAND.HELP, helpCommand);
  bot.command(BOT_COMMAND.STATUS, statusCommand);
  bot.command(BOT_COMMAND.KIT_STATUS, (ctx) => kitStatusCommand(ctx, { ensureEventSubscription }));
  bot.command(BOT_COMMAND.KIT_QUALITY, (ctx) =>
    kitQualityCommand(ctx, { ensureEventSubscription }),
  );
  bot.command(BOT_COMMAND.LAST, lastCommand);
  bot.command(BOT_COMMAND.LAST_USER, lastUserCommand);
  bot.command(BOT_COMMAND.TTS, ttsCommand);
  bot.command(BOT_COMMAND.TOOLVIEW, toolviewCommand);
  bot.command(BOT_COMMAND.OPENCODE_START, opencodeStartCommand);
  bot.command(BOT_COMMAND.OPENCODE_STOP, opencodeStopCommand);
  bot.command(BOT_COMMAND.OPENCODE_RESTART, opencodeRestartCommand);
  bot.command(BOT_COMMAND.SERVICE, serviceCommand);
  bot.command(BOT_COMMAND.REMOTE_SE, remoteSeCommand);
  bot.command(BOT_COMMAND.PROJECTS, projectsCommand);
  bot.command(BOT_COMMAND.WORKTREE, worktreeCommand);
  bot.command(BOT_COMMAND.OPEN, openCommand);
  bot.command(BOT_COMMAND.TASK, taskCommand);
  bot.command(BOT_COMMAND.TASKLIST, taskListCommand);
  bot.command(BOT_COMMAND.SESSIONS, sessionsCommand);
  bot.command(BOT_COMMAND.ACTIVE_SESSIONS, sessionsCommand);
  bot.command(BOT_COMMAND.SUBAGENTS, subagentsCommand);
  bot.command(BOT_COMMAND.NEW, createNewCommand({ ensureEventSubscription }));
  bot.command(BOT_COMMAND.END, endCommand);
  bot.command(BOT_COMMAND.ABORT, abortCommand);
  bot.command(BOT_COMMAND.RENAME, renameCommand);
  goalCommandHandler = createGoalCommand({ bot, ensureEventSubscription, prepareSessionForPrompt });
  bot.command(BOT_COMMAND.GOAL, goalCommandHandler);
  bot.command(BOT_COMMAND.COMMANDS, commandsCommand);
  bot.command(BOT_COMMAND.SKILLS, skillsCommand);
  bot.command(BOT_COMMAND.LS, lsCommand);
  bot.command(BOT_COMMAND.MCPS, mcpsCommand);
  bot.command(BOT_COMMAND.SERVERS, serversCommand);
  bot.command(BOT_COMMAND.SERVER, serverCommand);
  bot.command(BOT_COMMAND.SERVER_DELETE, serverDeleteCommand);
  const devopsCommands: Array<[string, (ctx: Context, mgr: DevopsManager) => Promise<void>]> = [
    [BOT_COMMAND.DEVOPS, (ctx, mgr) => handleDevopsCommand(ctx, mgr.topicManager)],
    [BOT_COMMAND.DEVOPS_GUIDE, (ctx) => handleDevopsGuideCommand(ctx)],
    [BOT_COMMAND.DEVOPS_STATUS, (ctx, mgr) => handleDevopsStatusCommand(ctx, mgr.client, mgr.topicManager)],
    [BOT_COMMAND.DEVOPS_CHECK, (ctx, mgr) => handleDevopsCheckCommand(ctx, mgr.scheduler)],
    [BOT_COMMAND.DEVOPS_DISCOVER, (ctx, mgr) => handleDevopsDiscoverCommand(ctx, mgr.client)],
    [BOT_COMMAND.DEVOPS_TASKS, (ctx, mgr) => handleDevopsTasksCommand(ctx, mgr.client)],
    [BOT_COMMAND.DEVOPS_SYNC, (ctx, mgr) => handleDevopsSyncCommand(ctx, mgr.client)],
    [BOT_COMMAND.DEVOPS_REPORT, (ctx, mgr) => handleDevopsReportCommand(ctx, mgr.client)],
  ];
  for (const [command, handler] of devopsCommands) {
    bot.command(command, async (ctx) => {
      const mgr = getDevopsManager(getForumChatId(ctx), ctx.api);
      if (mgr) {
        await handler(ctx, mgr);
      } else {
        await ctx.reply(t("devops.command.unavailable"));
      }
    });
  }
  bot.command(BOT_COMMAND.QUOTAS, handleQuotasCommand);
  bot.command(BOT_COMMAND.WHISPER, handleTranscribeCommand);
  bot.command(BOT_COMMAND.WHISPER_BOOK, handleWhisperBookCommand);
  bot.command(BOT_COMMAND.ALL_WHISPER_BOOK, handleAllBooksCommand);
  bot.command(BOT_COMMAND.WHISPER_MODEL, handleWhisperModelCommand);
  bot.command(BOT_COMMAND.ORCHESTRATOR, createOrchestratorCommand(orchestratorCommandDeps));

  bot.on("message:text", unknownCommandMiddleware);

  bot.on("callback_query:data", async (ctx) => {
    logger.debug(`[Bot] Received callback_query:data: ${safeCallbackCategory(ctx.callbackQuery?.data)}`);
    logger.debug(`[Bot] Callback context: from=${ctx.from?.id}, chat=${ctx.chat?.id}`);

    if (ctx.chat) {
      botInstance = bot;
      rememberScopeTarget(ctx);
    }

    try {
      const handledInlineCancel = await handleInlineMenuCancel(ctx);
      const handledServerConfirmation = await handleServerConfirmationCallback(ctx);
      const handledServerOnboardingCallback = await handleServerOnboardingCallback(ctx);
      const handledSession = await handleSessionSelect(ctx);
      const handledQueueSendNow =
        (await handleQueueSendNowCallback(ctx)) || (await handleQueueCancelCallback(ctx));
      const handledProject = await handleProjectSelect(ctx);
      const handledWorktree = await handleWorktreeCallback(ctx);
      const handledOpen = await handleOpenCallback(ctx);
      const handledTaskList = await handleTaskListCallback(ctx);
      const handledQuestion = await handleQuestionCallback(ctx);
      const handledPermission = await handlePermissionCallback(ctx);
      const handledAgent = await handleAgentSelect(ctx);
      const handledModel = await handleModelSelect(ctx);
      const handledModelSearch = await handleModelSearchCallback(ctx);
      const handledModelSearchResults = await handleModelSearchResults(ctx);
      const handledVariant = await handleVariantSelect(ctx);
      const handledOrchestration = await handleOrchestrationCallback(ctx);
      const handledCompactConfirm = await handleCompactConfirm(ctx);
      const handledTts = (await handleTtsCallback(ctx)) || (await handleTtsConfigCallback(ctx));
      const handledTranscribe = await handleTranscribeCallback(ctx);
      const handledJobCallback = await handleJobCallback(ctx, {
        resume: resumeTranscriptionJob,
        runInBackground: true,
      });
      const handledLargeMediaConfirmation = await handleLargeMediaConfirmation(ctx, { runInBackground: true });
      const handledWhisperModel = await handleWhisperModelCallback(ctx);
      const handledBook = await handleBookCallback(ctx);
      const handledToolview = await handleToolviewCallback(ctx);
      const handledRenameCancel = await handleRenameCancel(ctx);
      const handledCommands = await handleCommandsCallback(ctx, { ensureEventSubscription });
      const handledSkills = await handleSkillsCallback(ctx, {
        bot,
        ensureEventSubscription,
        prepareSessionForPrompt,
      });
      const handledLs = await handleLsCallback(ctx);
      const handledMcps = await handleMcpsCallback(ctx);
      const handledServers = await handleServersCallback(ctx);
      const handledServerMonitorMute = await handleServerMonitorMuteCallback(ctx);
      const handledRemoteSe = await handleRemoteSeCallback(ctx, { ensureEventSubscription });
      const handledQuotas = await handleQuotasCallback(ctx);
      const handledOrchestrator = await handleOrchestratorCallback(ctx, orchestratorCommandDeps);
      const handledSubagent = await handleSubagentCallback(ctx);
      let handledDevops = false;
      const callbackData = ctx.callbackQuery?.data;
      if (callbackData?.startsWith("devops:")) {
        const mgr = getDevopsManager(getForumChatId(ctx), ctx.api);
        if (mgr) {
          handledDevops = await handleDevopsCallback(ctx, {
            client: mgr.client,
            topicManager: mgr.topicManager,
            scheduler: mgr.scheduler,
          });
        }
      }

      logger.debug(
        `[Bot] Callback handled: inlineCancel=${handledInlineCancel}, session=${handledSession}, project=${handledProject}, worktree=${handledWorktree}, open=${handledOpen}, taskList=${handledTaskList}, question=${handledQuestion}, permission=${handledPermission}, agent=${handledAgent}, model=${handledModel}, modelSearch=${handledModelSearch}, modelSearchResults=${handledModelSearchResults}, variant=${handledVariant}, compactConfirm=${handledCompactConfirm}, rename=${handledRenameCancel}, commands=${handledCommands}, skills=${handledSkills}, ls=${handledLs}, mcps=${handledMcps}, servers=${handledServers}`,
      );

      if (
        !handledInlineCancel &&
        !handledServerConfirmation &&
        !handledServerOnboardingCallback &&
        !handledSession &&
        !handledQueueSendNow &&
        !handledProject &&
        !handledWorktree &&
        !handledOpen &&
        !handledTaskList &&
        !handledQuestion &&
        !handledPermission &&
        !handledAgent &&
        !handledModel &&
        !handledModelSearch &&
        !handledModelSearchResults &&
        !handledVariant &&
        !handledOrchestration &&
        !handledCompactConfirm &&
        !handledTts &&
        !handledTranscribe &&
        !handledLargeMediaConfirmation &&
        !handledJobCallback &&
        !handledWhisperModel &&
        !handledBook &&
        !handledToolview &&
        !handledRenameCancel &&
        !handledCommands &&
        !handledSkills &&
        !handledLs &&
        !handledMcps &&
        !handledServers &&
        !handledServerMonitorMute &&
        !handledRemoteSe &&
        !handledDevops &&
        !handledQuotas &&
        !handledOrchestrator &&
        !handledSubagent
      ) {
        logger.debug("Unknown callback query:", ctx.callbackQuery?.data);
        await ctx.answerCallbackQuery({ text: t("callback.unknown_command") });
      }
    } catch (err) {
      logger.error("[Bot] Error handling callback:", err);
      clearAllInteractionState(
        INTERACTION_CLEAR_REASON.CALLBACK_HANDLER_ERROR,
        getScopeFromContext(ctx)?.key ?? GLOBAL_SCOPE_KEY,
      );
      await ctx.answerCallbackQuery({ text: t("callback.processing_error") }).catch(() => {});
    }
  });

  // Handle Reply Keyboard button press (agent indicator)
  bot.hears(AGENT_MODE_BUTTON_TEXT_PATTERN, async (ctx) => {
    logger.debug(`[Bot] Agent mode button pressed: ${ctx.message?.text}`);

    try {
      if (await blockMenuWhileInteractionActive(ctx, "agent")) {
        return;
      }

      await showAgentSelectionMenu(ctx);
    } catch (err) {
      logger.error("[Bot] Error showing agent menu:", err);
      await ctx.reply(t("error.load_agents"));
    }
  });

  // Handle Reply Keyboard button press (model selector)
  // Model button text is produced by formatModelForButton() and always starts with "🤖 ".
  bot.hears(MODEL_BUTTON_TEXT_PATTERN, async (ctx) => {
    logger.debug(`[Bot] Model button pressed: ${ctx.message?.text}`);

    try {
      if (await blockMenuWhileInteractionActive(ctx, "model")) {
        return;
      }

      await showModelSelectionMenu(ctx);
    } catch (err) {
      logger.error("[Bot] Error showing model menu:", err);
      await ctx.reply(t("error.load_models"));
    }
  });

  bot.hears(ORCHESTRATION_BUTTON_TEXT_PATTERN, async (ctx) => {
    logger.debug(`[Bot] Orchestration button pressed: ${ctx.message?.text}`);

    try {
      if (await blockMenuWhileInteractionActive(ctx)) {
        return;
      }

      await showOrchestrationMenu(ctx);
    } catch (err) {
      logger.error("[Bot] Error showing orchestration menu:", err);
      await ctx.reply(
        t("orchestration.error"),
        getThreadSendOptions(getScopeFromContext(ctx)?.threadId ?? null),
      );
    }
  });

  bot.hears(t("keyboard.general_defaults"), async (ctx) => {
    await ctx.reply(
      t("keyboard.general_defaults_info"),
      getThreadSendOptions(getScopeFromContext(ctx)?.threadId ?? null),
    );
  });

  // Handle Reply Keyboard button press (context button)
  bot.hears(/^📊(?:\s|$)/, async (ctx) => {
    logger.debug(`[Bot] Context button pressed: ${ctx.message?.text}`);

    try {
      if (await blockMenuWhileInteractionActive(ctx, "context")) {
        return;
      }

      await handleContextButtonPress(ctx);
    } catch (err) {
      logger.error("[Bot] Error handling context button:", err);
      await ctx.reply(t("error.context_button"));
    }
  });

  // Handle Reply Keyboard button press (variant selector)
  // Keep support for both legacy "💭" and current "💡" prefix.
  bot.hears(VARIANT_BUTTON_TEXT_PATTERN, async (ctx) => {
    logger.debug(`[Bot] Variant button pressed: ${ctx.message?.text}`);

    try {
      if (await blockMenuWhileInteractionActive(ctx, "variant")) {
        return;
      }

      await showVariantSelectionMenu(ctx);
    } catch (err) {
      logger.error("[Bot] Error showing variant menu:", err);
      await ctx.reply(t("error.load_variants"));
    }
  });

  bot.on("message:text", async (ctx, next) => {
    const text = ctx.message?.text;
    if (text) {
      const isCommand = text.startsWith("/");
      logger.debug(
        `[Bot] Received text message: ${isCommand ? `command="${text}"` : `prompt (length=${text.length})`}, chatId=${ctx.chat.id}, threadId=${ctx.message?.message_thread_id ?? "none"}, isTopicMessage=${ctx.message?.is_topic_message === true}, scope=${getScopeFromContext(ctx)?.key ?? "none"}`,
      );
    }
    await next();
  });

  // Remove any previously set global commands to prevent unauthorized users from seeing them
  safeBackgroundTask({
    taskName: "bot.clearGlobalCommands",
    task: async () => {
      try {
        await Promise.all([
          bot.api.setMyCommands([], { scope: { type: "default" } }),
          bot.api.setMyCommands([], { scope: { type: "all_private_chats" } }),
        ]);
        return { success: true as const };
      } catch (error) {
        return { success: false as const, error };
      }
    },
    onSuccess: (result) => {
      if (result.success) {
        logger.info("[Bot] Cleared global commands (default and all_private_chats scopes)");
        return;
      }

      logger.warn("[Bot] Could not clear global commands:", result.error);
    },
  });

  // Voice and audio message handlers (STT transcription -> prompt)
  const voicePromptDeps = { bot, ensureEventSubscription, prepareSessionForPrompt };
  setQuestionPromptDeps(voicePromptDeps);

  bot.on("message:forum_topic_created", (ctx) => {
    recordForumTopicCreated(ctx);
  });

  bot.on("message:voice", async (ctx) => {
    logger.debug(`[Bot] Received voice message, chatId=${ctx.chat.id}`);
    botInstance = bot;
    rememberScopeTarget(ctx);

    if (await handleTranscribeTopicMessage(ctx)) {
      return;
    }

    if (await handleBookTopicMessage(ctx)) {
      return;
    }

    const scopeKey = getScopeFromContext(ctx)?.key ?? GLOBAL_SCOPE_KEY;

    if (questionManager.isActive(scopeKey)) {
      await handleVoiceMessage(ctx, {
        ...voicePromptDeps,
        processPrompt: async (voiceCtx, text, deps) => {
          if (await releaseDetachedQuestionForText(voiceCtx, text)) {
            return await processUserPrompt(voiceCtx, text, deps);
          }
          await handleQuestionTextAnswer(voiceCtx, text);
          return true;
        },
      });
      return;
    }

    if (await handleUnboundGroupTopic(ctx)) {
      return;
    }

    if (isUnconfiguredGroupScope(ctx)) {
      return;
    }

    if (shouldSilentlyIgnoreGroupGeneralPrompt(ctx)) {
      return;
    }

    await handleVoiceMessage(ctx, voicePromptDeps);
  });

  bot.on("message:audio", async (ctx) => {
    logger.debug(`[Bot] Received audio message, chatId=${ctx.chat.id}`);
    botInstance = bot;
    rememberScopeTarget(ctx);

    if (await handleTranscribeTopicMessage(ctx)) {
      return;
    }

    if (await handleBookTopicMessage(ctx)) {
      return;
    }

    const scopeKey = getScopeFromContext(ctx)?.key ?? GLOBAL_SCOPE_KEY;

    const handledRemoteSe = await handleRemoteSeInput(ctx);
    if (handledRemoteSe) {
      return;
    }
    if (questionManager.isActive(scopeKey)) {
      const questionPromptDeps = { ...voicePromptDeps, processPrompt: answerQuestionOrPrompt };
      if (!isSttConfigured()) {
        await handleAudioWithoutStt(ctx, questionPromptDeps);
        return;
      }
      await handleVoiceMessage(ctx, questionPromptDeps);
      return;
    }

    if (await handleUnboundGroupTopic(ctx)) {
      return;
    }

    if (isUnconfiguredGroupScope(ctx)) {
      return;
    }

    if (shouldSilentlyIgnoreGroupGeneralPrompt(ctx)) {
      return;
    }

    if (!isSttConfigured()) {
      await handleAudioWithoutStt(ctx, voicePromptDeps);
      return;
    }

    await handleVoiceMessage(ctx, voicePromptDeps);
  });

  // Video, animation and video note handler: saved to the project upload folder
  bot.on(["message:video", "message:animation", "message:video_note"], async (ctx) => {
    logger.debug(`[Bot] Received video message, chatId=${ctx.chat.id}`);
    botInstance = bot;
    rememberScopeTarget(ctx);

    if (await handleTranscribeTopicMessage(ctx)) {
      return;
    }

    if (await handleBookTopicMessage(ctx)) {
      return;
    }

    if (await handleUnboundGroupTopic(ctx)) {
      return;
    }

    if (isUnconfiguredGroupScope(ctx)) {
      return;
    }

    if (shouldSilentlyIgnoreGroupGeneralPrompt(ctx)) {
      return;
    }

    const source = getUploadSourceFromMessage(ctx);
    if (!source) {
      return;
    }

    const deps = { bot, ensureEventSubscription, prepareSessionForPrompt };
    await handleFileUpload(ctx, source, ctx.message?.caption || "", deps);
  });

  // Photo message handler
  bot.on("message:photo", async (ctx) => {
    logger.debug(`[Bot] Received photo message, chatId=${ctx.chat.id}`);

    if (await handleTranscribeTopicMessage(ctx)) {
      return;
    }

    if (await handleBookTopicMessage(ctx)) {
      return;
    }

    if (await handleUnboundGroupTopic(ctx)) {
      return;
    }

    if (isUnconfiguredGroupScope(ctx)) {
      return;
    }

    if (shouldSilentlyIgnoreGroupGeneralPrompt(ctx)) {
      return;
    }

    const photos = ctx.message?.photo;
    if (!photos || photos.length === 0) {
      return;
    }

    const caption = ctx.message.caption || "";

    try {
      // Get the largest photo (last element in array)
      const largestPhoto = photos[photos.length - 1];

      // Check model capabilities
      const scopeKey = getScopeFromContext(ctx)?.key ?? GLOBAL_SCOPE_KEY;
      const storedModel = getStoredModel(scopeKey);
      const { client } = await getClientForScope(scopeKey);
      const capabilities = await getModelCapabilities(
        storedModel.providerID,
        storedModel.modelID,
        client,
      );

      if (!supportsInput(capabilities, "image")) {
        logger.warn(
          `[Bot] Model ${storedModel.providerID}/${storedModel.modelID} doesn't support image input`,
        );
        await ctx.reply(t("bot.photo_model_no_image"));

        // Fall back to caption-only if present
        if (caption.trim().length > 0) {
          botInstance = bot;
          rememberScopeTarget(ctx);
          const promptDeps = { bot, ensureEventSubscription, prepareSessionForPrompt };
          await processUserPrompt(ctx, caption, promptDeps);
        }
        return;
      }

      // Download photo
      await ctx.reply(t("bot.photo_downloading"));
      const downloadedFile = await downloadTelegramFile(ctx.api, largestPhoto.file_id);

      // Convert to data URI (Telegram always converts photos to JPEG)
      const dataUri = toDataUri(downloadedFile.buffer, "image/jpeg");

      // Create file part
      const filePart = {
        mime: "image/jpeg",
        filename: "photo.jpg",
        url: dataUri,
      };

      logger.info(`[Bot] Sending photo (${downloadedFile.buffer.length} bytes) with prompt`);

      botInstance = bot;
      rememberScopeTarget(ctx);

      // Send via processUserPrompt with file part
      const promptDeps = { bot, ensureEventSubscription, prepareSessionForPrompt };
      await processUserPrompt(ctx, caption, promptDeps, [filePart]);
    } catch (err) {
      logger.error("[Bot] Error handling photo message:", err);
      await ctx.reply(t("bot.photo_download_error"));
    }
  });

  // Document message handler (PDF and text files)
  bot.on("message:document", async (ctx) => {
    logger.debug(`[Bot] Received document message, chatId=${ctx.chat.id}`);
    botInstance = bot;
    rememberScopeTarget(ctx);

    if (await handleTranscribeTopicMessage(ctx)) {
      return;
    }

    if (await handleBookTopicMessage(ctx)) {
      return;
    }

    if (await handleUnboundGroupTopic(ctx)) {
      return;
    }

    if (isUnconfiguredGroupScope(ctx)) {
      return;
    }

    if (shouldSilentlyIgnoreGroupGeneralPrompt(ctx)) {
      return;
    }

    const deps = { bot, ensureEventSubscription, prepareSessionForPrompt };
    await handleDocumentMessage(ctx, deps);
  });

  bot.on("message:text", async (ctx) => {
    const text = ctx.message?.text;
    if (!text) {
      return;
    }

    botInstance = bot;
    rememberScopeTarget(ctx);

    if (text.startsWith("/")) {
      return;
    }

    if (await handleTranscribeTopicMessage(ctx)) {
      return;
    }

    if (await handleBookTopicMessage(ctx)) {
      return;
    }

    if (await handleWhisperModelTextInput(ctx)) {
      return;
    }

    const scopeKey = getScopeFromContext(ctx)?.key ?? GLOBAL_SCOPE_KEY;

    const handledRemoteSe = await handleRemoteSeInput(ctx);
    if (handledRemoteSe) {
      return;
    }

    const handledOpenInput = await handleOpenTextInput(ctx);
    if (handledOpenInput) {
      return;
    }

    const handledServerOnboarding = await handleServerOnboardingText(ctx);
    if (handledServerOnboarding) {
      return;
    }

    if (questionManager.isActive(scopeKey)) {
      const handledOpenInput = await handleOpenTextInput(ctx);
      if (handledOpenInput) {
        return;
      }

      if (!(await releaseDetachedQuestionForText(ctx, text))) {
        await handleQuestionTextAnswer(ctx);
        return;
      }
    }

    const handledRename = await handleRenameTextAnswer(ctx);
    if (handledRename) {
      logger.debug(`[Bot] Text consumed as rename answer: scope=${scopeKey}`);
      return;
    }

    const handledTask = await handleTaskTextAnswer(ctx);
    if (handledTask) {
      logger.debug(`[Bot] Text consumed as task answer: scope=${scopeKey}`);
      return;
    }

    const handledModelSearch = await handleModelSearchTextInput(ctx);
    if (handledModelSearch) {
      logger.debug(`[Bot] Text consumed as model search: scope=${scopeKey}`);
      return;
    }

    if (taskCreationManager.isActive(scopeKey) && isReplyKeyboardControlText(text)) {
      logger.debug("[Bot] Ignoring reply keyboard control text during task setup");
      return;
    }

    const promptDeps = { bot, ensureEventSubscription, prepareSessionForPrompt };
    const handledCommandArgs = await handleCommandTextArguments(ctx, promptDeps);
    if (handledCommandArgs) {
      return;
    }

    const handledSkillArgs = await handleSkillTextArguments(ctx, promptDeps);
    if (handledSkillArgs) {
      return;
    }

    if (await handleUnboundGroupTopic(ctx)) {
      return;
    }

    if (isUnconfiguredGroupScope(ctx)) {
      logger.info(`[Bot] Ignoring prompt: group scope has no project, scope=${scopeKey}`);
      return;
    }

    if (shouldSilentlyIgnoreGroupGeneralPrompt(ctx)) {
      logger.debug(`[Bot] Ignoring prompt in General control topic, scope=${scopeKey}`);
      return;
    }

    await processUserPrompt(ctx, text, promptDeps);

    logger.debug("[Bot] message:text handler completed (prompt sent in background)");
  });

  bot.catch((err) => {
    logger.error("[Bot] Unhandled error in bot:", err);
    clearAllInteractionState(
      "bot_unhandled_error",
      err.ctx ? (getScopeFromContext(err.ctx)?.key ?? GLOBAL_SCOPE_KEY) : GLOBAL_SCOPE_KEY,
    );
    if (err.ctx) {
      logger.error(
        "[Bot] Error context - update type:",
        err.ctx.update ? Object.keys(err.ctx.update) : "unknown",
      );
    }
  });

  return bot;
}

export function cleanupBotRuntime(reason: string): void {
  stopPermissionRecovery();
  stopQuestionRecovery();
  devopsManager?.stop();
  devopsManager = null;
  stopOrchestratorRuntime();
  summaryAggregator.clear();
  sessionOutputCoordinator.clearAll();
  void liveStream.clearAll(reason);
  eventCallbackByServerDirectory.clear();
  initializedCommandChats.clear();
  renamedGeneralTopicChats.clear();
  botInstance = null;
}
