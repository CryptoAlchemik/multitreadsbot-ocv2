import { applySessionSelection } from "../../opencode/session/selection.js";
import { syncSessionOrchestrationForScope } from "../../orchestration/manager.js";
import { access } from "node:fs/promises";
import { Bot, Context, InlineKeyboard } from "grammy";
import { classifyPromptSubmitError } from "../../opencode/prompt-submit-error.js";
import { classifyTelegramDeliveryError } from "../utils/send-with-markdown-fallback.js";
import { resetLastCommandCursors } from "../commands/last-cursors.js";
import { clearSession, getCurrentSession, setCurrentSession } from "../../session/manager.js";
import { ingestSessionInfoForCache } from "../../session/cache-manager.js";
import {
  getCurrentProject,
  setCurrentProject,
  type ProjectInfo,
  type SessionInfo,
  getPendingSessionSelection,
  clearPendingSessionSelection,
} from "../../settings/manager.js";
import { getProjectByWorktree } from "../../project/manager.js";
import { isTtsEnabled } from "../../settings/manager.js";
import { getStoredAgent, resolveProjectAgent, selectAgent } from "../../agent/manager.js";
import { getStoredModel, selectModel } from "../../model/manager.js";
import type { ModelInfo } from "../../model/types.js";
import { formatVariantForButton } from "../../variant/manager.js";
import { createMainKeyboard, getMainKeyboardOptionsForScope } from "../utils/keyboard.js";
import { keyboardManager } from "../../keyboard/manager.js";
import { pinnedMessageManager } from "../../pinned/manager.js";
import { summaryAggregator } from "../../summary/aggregator.js";
import { interactionManager } from "../../interaction/manager.js";
import { clearAllInteractionState } from "../../interaction/cleanup.js";
import { safeBackgroundTask } from "../../utils/safe-background-task.js";
import { formatErrorDetails } from "../../utils/error-format.js";
import { logger } from "../../utils/logger.js";
import { t } from "../../i18n/index.js";
import {
  GLOBAL_SCOPE_KEY,
  SCOPE_CONTEXT,
  getScopeFromContext,
  getThreadSendOptions,
} from "../scope.js";
import { CHAT_TYPE } from "../constants.js";
import { INTERACTION_CLEAR_REASON } from "../../interaction/constants.js";
import { answerTopicWithoutSession, answerUnboundTopic } from "../../topic/unbound-gate.js";
import {
  getTopicBindingByScopeKey,
  persistSessionDeliveryOrigin,
  updateTopicBindingProjectByScopeKey,
} from "../../topic/manager.js";
import { getScheduledTaskTopicByChatAndThread } from "../../scheduled-task/store.js";
import { startAssistantRun, clearAssistantRun } from "../assistant-run-dispatch.js";
import { defaultSessionRoute, sessionRouteKey, type SessionRoute } from "../../session/route.js";
import { getClientForScope, getClientForServer } from "../../server/client-scope.js";
import { requiresServerConfirmation } from "../../server/policy.js";
import { loadServerRegistry } from "../../server/registry.js";
import { requestServerConfirmation } from "./server-confirmation.js";
import { queueUnavailablePrompt, type UnavailablePrompt } from "./offline-queue.js";

/** Module-level references for async callbacks that don't have ctx. */
let botInstance: Bot<Context> | null = null;
let chatIdInstance: number | null = null;

type PromptRequestOptions = {
  sessionID: string;
  text: string;
  files?: ReadonlyArray<{ uri: string; name?: string; description?: string }>;
  model?: { providerID: string; modelID: string };
  agent?: string;
  variant?: string;
  delivery?: "steer" | "queue";
};

type FileAttachmentInput = {
  readonly url: string;
  readonly filename?: string;
};

export type PromptResponseMode = "text_only" | "text_and_tts";

export type ProcessPromptOptions = {
  responseMode?: PromptResponseMode;
  confirmedSessionRoute?: SessionRoute;
  confirmedProject?: { readonly id: string; readonly worktree: string };
  /** Applies to this single prompt only; the stored topic model is not changed. */
  modelOverride?: { providerID: string; modelID: string };
  /**
   * Runs right before the prompt is submitted to OpenCode, whether it is sent at once or
   * dispatched from the queue. The hook reports its own failures to the user; when it
   * throws, the prompt is not sent.
   */
  beforeDispatch?: () => Promise<void>;
  /** Resend of a prompt saved by the offline queue: the original Telegram message id. */
  replay?: { readonly messageId: number };
  /** Reports what happened to the submitted prompt. Used by the offline queue resend. */
  onSubmitOutcome?: (outcome: PromptSubmitOutcome) => void;
};

export type PromptSubmitOutcome = "accepted" | "unavailable" | "failed";

type PromptErrorLogContext = {
  sessionId: string;
  directory: string;
  agent: string;
  modelProvider: string;
  modelId: string;
  variant: string;
  promptLength: number;
  fileCount: number;
};

interface QueuedPromptRequest {
  readonly sessionRoute: SessionRoute;
  sessionId: string;
  chatId: number;
  threadId: number | null;
  updateId?: number;
  originMessageId?: number;
  actorId?: number;
  responseMode: PromptResponseMode;
  promptOptions: PromptRequestOptions;
  promptErrorLogContext: PromptErrorLogContext;
  notifyOnQueue: boolean;
  scopeKey?: string;
  queueId?: string;
  beforeDispatch?: () => Promise<void>;
  onSubmitOutcome?: (outcome: PromptSubmitOutcome) => void;
  /** Where the prompt goes when OpenCode is unavailable; absent for replays and non-topic scopes. */
  offlineFallback?: UnavailablePrompt;
}

const QUEUE_SEND_NOW_CALLBACK_PREFIX = "queue:now:";
const QUEUE_CANCEL_CALLBACK_PREFIX = "queue:cancel:";
let queuedPromptCounter = 0;

const queuedPromptRequests = new Map<string, QueuedPromptRequest[]>();
const drainingQueuedSessions = new Set<string>();
const activePromptResponseModes = new Map<string, PromptResponseMode>();

// If OpenCode headless/server mode gains a native per-session queue later, prefer that
// over this bot-side queue so Telegram matches the upstream client behavior more closely.
const QUEUED_PROMPT_PREVIEW_MAX_LENGTH = 280;

export function getPromptBotInstance(): Bot<Context> | null {
  return botInstance;
}

export function getPromptChatId(): number | null {
  return chatIdInstance;
}

function getQueuedPromptCount(sessionRoute: SessionRoute): number {
  return queuedPromptRequests.get(sessionRouteKey(sessionRoute))?.length ?? 0;
}

function createQueuedPromptId(): string {
  queuedPromptCounter += 1;
  return `${Date.now().toString(36)}${queuedPromptCounter.toString(36)}`;
}

function buildQueuedPromptKeyboard(queueId: string | undefined): InlineKeyboard | undefined {
  return queueId
    ? new InlineKeyboard()
        .text(t("bot.session_queue_send_now"), `${QUEUE_SEND_NOW_CALLBACK_PREFIX}${queueId}`)
        .text(t("bot.session_queue_cancel"), `${QUEUE_CANCEL_CALLBACK_PREFIX}${queueId}`)
    : undefined;
}

function takeQueuedPromptRequestById(queueId: string): QueuedPromptRequest | null {
  for (const [routeKey, queue] of queuedPromptRequests) {
    const index = queue.findIndex((request) => request.queueId === queueId);
    if (index === -1) {
      continue;
    }

    const [request] = queue.splice(index, 1);
    if (queue.length === 0) {
      queuedPromptRequests.delete(routeKey);
    }
    return request ?? null;
  }

  return null;
}

function enqueuePromptRequest(request: QueuedPromptRequest): number {
  const routeKey = sessionRouteKey(request.sessionRoute);
  const queue = queuedPromptRequests.get(routeKey) ?? [];
  queue.push(request);
  queuedPromptRequests.set(routeKey, queue);
  return queue.length;
}

function takeNextQueuedPromptRequest(sessionRoute: SessionRoute): QueuedPromptRequest | null {
  const routeKey = sessionRouteKey(sessionRoute);
  const queue = queuedPromptRequests.get(routeKey);
  if (!queue || queue.length === 0) {
    return null;
  }

  const nextRequest = queue.shift() ?? null;
  if (queue.length === 0) {
    queuedPromptRequests.delete(routeKey);
  } else {
    queuedPromptRequests.set(routeKey, queue);
  }

  return nextRequest;
}

export function dropQueuedPromptRequestsForRoute(sessionRoute: SessionRoute): number {
  const routeKey = sessionRouteKey(sessionRoute);
  const dropped = queuedPromptRequests.get(routeKey)?.length ?? 0;
  queuedPromptRequests.delete(routeKey);
  if (dropped > 0) {
    logger.warn(
      `[Bot] Dropped ${dropped} queued prompt(s) for detached session ${sessionRoute.sessionId}`,
    );
  }
  return dropped;
}

async function sendQueuedPromptNotice(
  bot: Bot<Context>,
  chatId: number,
  threadId: number | null,
  position: number,
  queueId?: string,
): Promise<void> {
  await bot.api
    .sendMessage(chatId, t("bot.session_queued", { position: String(position) }), {
      ...getThreadSendOptions(threadId),
      reply_markup: buildQueuedPromptKeyboard(queueId),
    })
    .catch(() => {});
}

function truncateQueuedPromptPreview(text: string): string {
  if (text.length <= QUEUED_PROMPT_PREVIEW_MAX_LENGTH) {
    return text;
  }

  return `${text.slice(0, QUEUED_PROMPT_PREVIEW_MAX_LENGTH - 3).trimEnd()}...`;
}

function getQueuedPromptPreview(request: QueuedPromptRequest): string {
  return truncateQueuedPromptPreview(request.promptOptions.text);
}

async function sendQueuedPromptStartedNotice(
  bot: Bot<Context>,
  request: QueuedPromptRequest,
): Promise<void> {
  await bot.api
    .sendMessage(
      request.chatId,
      t("bot.session_queue_started", {
        preview: getQueuedPromptPreview(request),
      }),
      {
        ...getThreadSendOptions(request.threadId),
      },
    )
    .catch(() => {});
}

function buildPromptRequest(
  currentSession: { id: string; directory: string },
  currentAgent: string | null,
  storedModel: { providerID?: string | null; modelID?: string | null; variant?: string | null },
  text: string,
  fileParts: readonly FileAttachmentInput[],
  modelOverride?: { providerID: string; modelID: string },
): { promptOptions: PromptRequestOptions; promptErrorLogContext: PromptErrorLogContext } {
  const promptText = text.trim().length > 0 ? text : fileParts.length > 0 ? "See attached file" : text;
  const files = fileParts.map((file) => ({ uri: file.url, name: file.filename }));

  const promptOptions: PromptRequestOptions = {
    sessionID: currentSession.id,
    text: promptText,
    ...(files.length > 0 ? { files } : {}),
    agent: currentAgent ?? undefined,
  };

  if (modelOverride) {
    promptOptions.model = { ...modelOverride };
  } else if (storedModel.providerID && storedModel.modelID) {
    promptOptions.model = {
      providerID: storedModel.providerID,
      modelID: storedModel.modelID,
    };

    if (storedModel.variant) {
      promptOptions.variant = storedModel.variant;
    }
  }

  return {
    promptOptions,
    promptErrorLogContext: {
      sessionId: currentSession.id,
      directory: currentSession.directory,
      agent: currentAgent || "default",
      modelProvider: promptOptions.model?.providerID || "default",
      modelId: promptOptions.model?.modelID || "default",
      variant: promptOptions.variant || "default",
      promptLength: text.length,
      fileCount: fileParts.length,
    },
  };
}

function setActivePromptResponseMode(sessionRoute: SessionRoute, responseMode: PromptResponseMode): void {
  activePromptResponseModes.set(sessionRouteKey(sessionRoute), responseMode);
}

export function getDefaultPromptResponseMode(): PromptResponseMode {
  return isTtsEnabled() ? "text_and_tts" : "text_only";
}

export function activatePromptResponseMode(
  sessionRoute: SessionRoute | string,
  responseMode: PromptResponseMode,
): void {
  setActivePromptResponseMode(
    typeof sessionRoute === "string" ? defaultSessionRoute(sessionRoute) : sessionRoute,
    responseMode,
  );
}

const activePromptActors = new Map<string, number>();

export function setActivePromptActor(sessionRoute: SessionRoute | string, actorId: number): void {
  const routeKey = sessionRouteKey(
    typeof sessionRoute === "string" ? defaultSessionRoute(sessionRoute) : sessionRoute,
  );
  activePromptActors.set(routeKey, actorId);
}

export function clearPromptActor(sessionRoute: SessionRoute | string): void {
  const routeKey = sessionRouteKey(
    typeof sessionRoute === "string" ? defaultSessionRoute(sessionRoute) : sessionRoute,
  );
  activePromptActors.delete(routeKey);
}

export function consumePromptActor(sessionRoute: SessionRoute | string): number | undefined {
  const routeKey = sessionRouteKey(
    typeof sessionRoute === "string" ? defaultSessionRoute(sessionRoute) : sessionRoute,
  );
  const actorId = activePromptActors.get(routeKey);
  activePromptActors.delete(routeKey);
  return actorId;
}

export function clearPromptResponseMode(sessionRoute: SessionRoute | string): void {
  activePromptResponseModes.delete(
    sessionRouteKey(typeof sessionRoute === "string" ? defaultSessionRoute(sessionRoute) : sessionRoute),
  );
  clearPromptActor(sessionRoute);
}

export function consumePromptResponseMode(sessionRoute: SessionRoute | string): PromptResponseMode | null {
  const routeKey = sessionRouteKey(
    typeof sessionRoute === "string" ? defaultSessionRoute(sessionRoute) : sessionRoute,
  );
  const responseMode = activePromptResponseModes.get(routeKey) ?? null;
  activePromptResponseModes.delete(routeKey);
  return responseMode;
}

class BeforeDispatchError extends Error {}

/**
 * Runs the request's beforeDispatch hook. It is called right before session.prompt, so the
 * hook's side effects land as close as possible to the prompt that starts the turn.
 */
async function runBeforeDispatch(request: QueuedPromptRequest): Promise<void> {
  if (!request.beforeDispatch) {
    return;
  }

  try {
    await request.beforeDispatch();
  } catch (error) {
    throw new BeforeDispatchError("beforeDispatch hook failed", { cause: error });
  }
}

async function pinPromptMessage(bot: Bot<Context>, request: QueuedPromptRequest): Promise<void> {
  if (request.originMessageId === undefined) {
    return;
  }

  try {
    await bot.api.pinChatMessage(request.chatId, request.originMessageId, {
      disable_notification: true,
    });
  } catch (error) {
    logger.warn("[Bot] Failed to pin prompt message", {
      sessionId: request.sessionId,
      chatId: request.chatId,
      messageId: request.originMessageId,
      error,
    });
  }
}

function submitPromptRequest(bot: Bot<Context>, request: QueuedPromptRequest): void {
  setActivePromptResponseMode(request.sessionRoute, request.responseMode);
  if (request.actorId) {
    setActivePromptActor(request.sessionRoute, request.actorId);
  }
  logger.info(
    `[Bot] Calling session.prompt (fire-and-forget) with agent=${request.promptOptions.agent}, fileCount=${request.promptErrorLogContext.fileCount}...`,
  );

  safeBackgroundTask({
    taskName: "session.prompt",
    task: async () => {
      const { client } = await getClientForServer(request.sessionRoute.serverId);
      const { agent, model, variant, ...promptInput } = request.promptOptions;
      const scopeKey = request.scopeKey;
      const pendingSelection = scopeKey ? getPendingSessionSelection(scopeKey) : undefined;
      const hasPendingChoice = pendingSelection?.sessionId === promptInput.sessionID;
      const pendingModel = pendingSelection?.model && scopeKey ? getStoredModel(scopeKey) : undefined;
      const pendingAgent = pendingSelection?.agent && scopeKey ? getStoredAgent(scopeKey) : undefined;
      const selection = hasPendingChoice
        ? {
            agent: pendingAgent ?? agent,
            providerID: pendingModel?.providerID ?? model?.providerID,
            modelID: pendingModel?.modelID ?? model?.modelID,
            variant: pendingModel?.variant ?? variant,
          }
        : { agent, providerID: model?.providerID, modelID: model?.modelID, variant };
      await applySessionSelection(client, promptInput.sessionID, {
        ...selection,
      });
      if (hasPendingChoice && scopeKey) {
        const latestPending = getPendingSessionSelection(scopeKey);
        if (latestPending?.sessionId === promptInput.sessionID) {
          if (pendingModel && model?.modelID === pendingModel.modelID && model.providerID === pendingModel.providerID) {
            clearPendingSessionSelection(scopeKey, promptInput.sessionID, "model");
          }
          if (pendingAgent && agent === pendingAgent) {
            clearPendingSessionSelection(scopeKey, promptInput.sessionID, "agent");
          }
        }
      }
      if (request.scopeKey) {
        await syncSessionOrchestrationForScope(
          client,
          request.sessionRoute.serverId,
          promptInput.sessionID,
          request.scopeKey,
        );
      }
      await runBeforeDispatch(request);
      await persistSessionDeliveryOrigin({
        serverId: request.sessionRoute.serverId,
        sessionId: request.sessionRoute.sessionId,
        chatId: request.chatId,
        threadId: request.threadId,
        scopeKey: request.scopeKey,
        updateId: request.updateId, messageId: request.originMessageId,
      });
      startAssistantRun(request.sessionRoute, { agent, model });
      const response = await client.session.prompt(promptInput);
      await pinPromptMessage(bot, request);
      return response;
    },
    onSuccess: () => {
      logger.info("[Bot] session.prompt accepted");
      request.onSubmitOutcome?.("accepted");
    },
    onError: async (error) => {
      if (error instanceof BeforeDispatchError) {
        request.onSubmitOutcome?.("failed");
        logger.error("[Bot] Prompt not sent: beforeDispatch hook failed", {
          sessionId: request.sessionId,
          error: error.cause,
        });
        clearPromptResponseMode(request.sessionRoute);
        clearAssistantRun(request.sessionRoute, "prompt_before_dispatch_failed");
        void bot.api
          .sendMessage(request.chatId, t("bot.prompt_before_dispatch_error"), {
            ...getThreadSendOptions(request.threadId),
          })
          .catch(() => {});
        return;
      }

      const details = formatErrorDetails(error, 6000);
      const errorType = classifyPromptSubmitError(error);
      logger.error(
        "[Bot] session.prompt background task failed",
        request.promptErrorLogContext,
      );
      logger.error("[Bot] session.prompt background failure details:", details);
      logger.error("[Bot] session.prompt raw background error object:", error);

      if (errorType === "busy") {
        clearPromptResponseMode(request.sessionRoute);
        clearAssistantRun(request.sessionRoute, "prompt_busy_background_requeued");
        // The busy-session queue owns a replayed prompt from here on.
        request.onSubmitOutcome?.("accepted");
        const position = enqueuePromptRequest({
          ...request,
          onSubmitOutcome: undefined,
          notifyOnQueue: false,
        });
        if (request.notifyOnQueue) {
          void sendQueuedPromptNotice(bot, request.chatId, request.threadId, position, request.queueId);
        }
        return;
      }

      clearPromptResponseMode(request.sessionRoute);
      clearAssistantRun(request.sessionRoute, "prompt_submit_background_error");

      if (errorType === "unavailable") {
        if (request.onSubmitOutcome) {
          request.onSubmitOutcome("unavailable");
          return;
        }
        if (request.offlineFallback && (await queueUnavailablePrompt(bot.api, request.offlineFallback))) {
          return;
        }
      } else {
        request.onSubmitOutcome?.("failed");
      }

      const errorMessageKey =
        errorType === "session_not_found"
          ? "bot.prompt_send_error_session_not_found"
          : "bot.prompt_send_error";

      void bot.api
        .sendMessage(request.chatId, t(errorMessageKey), {
          ...getThreadSendOptions(request.threadId),
        })
        .catch(() => {});
    },
  });
}

export async function dispatchNextQueuedPrompt(sessionRoute: SessionRoute | string): Promise<boolean> {
  const normalizedRoute =
    typeof sessionRoute === "string" ? defaultSessionRoute(sessionRoute) : sessionRoute;
  const routeKey = sessionRouteKey(normalizedRoute);
  if (
    !botInstance ||
    drainingQueuedSessions.has(routeKey) ||
    getQueuedPromptCount(normalizedRoute) === 0
  ) {
    return false;
  }

  const nextRequest = takeNextQueuedPromptRequest(normalizedRoute);
  if (!nextRequest) {
    return false;
  }

  drainingQueuedSessions.add(routeKey);
  try {
    const sessionBusy = await isSessionBusy(
      normalizedRoute.sessionId,
      normalizedRoute.serverId,
    );
    if (sessionBusy) {
      enqueuePromptRequest(nextRequest);
      return false;
    }

    await sendQueuedPromptStartedNotice(botInstance, nextRequest);
    submitPromptRequest(botInstance, {
      ...nextRequest,
      notifyOnQueue: false,
    });
    return true;
  } finally {
    drainingQueuedSessions.delete(routeKey);
  }
}

export async function handleQueueCancelCallback(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data?.startsWith(QUEUE_CANCEL_CALLBACK_PREFIX)) {
    return false;
  }

  const request = takeQueuedPromptRequestById(data.slice(QUEUE_CANCEL_CALLBACK_PREFIX.length));
  await ctx.deleteMessage().catch(async () => {
    await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard() }).catch(() => {});
  });

  if (!request) {
    await ctx.answerCallbackQuery({ text: t("bot.session_queue_send_now_inactive") });
    return true;
  }

  logger.info(`[Bot] Cancelled queued prompt for session ${request.sessionId}`);
  await ctx.answerCallbackQuery({ text: t("bot.session_queue_cancel_done") });
  return true;
}

export async function handleQueueSendNowCallback(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data?.startsWith(QUEUE_SEND_NOW_CALLBACK_PREFIX)) {
    return false;
  }

  const request = botInstance
    ? takeQueuedPromptRequestById(data.slice(QUEUE_SEND_NOW_CALLBACK_PREFIX.length))
    : null;
  await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard() }).catch(() => {});

  if (!request || !botInstance) {
    await ctx.answerCallbackQuery({ text: t("bot.session_queue_send_now_inactive") });
    return true;
  }

  logger.info(`[Bot] Sending queued prompt now (steer) for session ${request.sessionId}`);
  submitPromptRequest(botInstance, {
    ...request,
    notifyOnQueue: false,
    promptOptions: { ...request.promptOptions, delivery: "steer" },
  });
  await ctx.answerCallbackQuery({ text: t("bot.session_queue_send_now_done") });
  return true;
}

export function __resetQueuedPromptsForTests(): void {
  queuedPromptRequests.clear();
  drainingQueuedSessions.clear();
  activePromptResponseModes.clear();
}

async function isSessionBusy(sessionId: string, serverId: string): Promise<boolean> {
  try {
    const { client } = await getClientForServer(serverId);
    const activeSessions = await client.session.active();
    return Boolean(activeSessions[sessionId]);
  } catch (err) {
    logger.warn("[Bot] Error checking session status before prompt:", err);
    return false;
  }
}

export async function projectDirectoryExists(directory: string): Promise<boolean> {
  try {
    await access(directory);
    return true;
  } catch {
    return false;
  }
}

function resetMismatchedSessionContextForScope(scopeKey: string): void {
  clearAllInteractionState(INTERACTION_CLEAR_REASON.SESSION_MISMATCH_RESET, scopeKey);
  clearSession(scopeKey);
}

export async function syncTopicSessionState(
  scopeKey: string,
  storedSession: SessionInfo,
  onFailure?: (error: unknown) => void,
): Promise<{
  session: SessionInfo;
  project?: ProjectInfo;
  model: ModelInfo | null;
  agent: string | null;
} | null> {
  const serverId = storedSession.serverId ?? "default";
  try {
    const { client } = await getClientForServer(serverId);
    const remote = await client.session.get({ sessionID: storedSession.id });
    const pending = getPendingSessionSelection(scopeKey);
    const pendingForSession = pending?.sessionId === storedSession.id ? pending : undefined;
    const remoteModel: ModelInfo | undefined =
      remote.model?.id && remote.model.providerID
        ? {
            providerID: remote.model.providerID,
            modelID: remote.model.id,
            variant: remote.model.variant ?? "default",
          }
        : undefined;
    const agent = remote.agent || undefined;
    if (pending && !pendingForSession) {
      clearPendingSessionSelection(scopeKey, pending.sessionId);
    }
    const effectiveModel = pendingForSession?.model ? getStoredModel(scopeKey) : remoteModel;
    const effectiveAgent = pendingForSession?.agent ? getStoredAgent(scopeKey) : agent;
    const storedModel = getStoredModel(scopeKey);
    if (
      pendingForSession?.model &&
      remoteModel?.providerID === storedModel.providerID &&
      remoteModel.modelID === storedModel.modelID &&
      remoteModel.variant === (storedModel.variant ?? "default")
    ) {
      clearPendingSessionSelection(scopeKey, storedSession.id, "model");
    }
    if (pendingForSession?.agent && agent === getStoredAgent(scopeKey)) {
      clearPendingSessionSelection(scopeKey, storedSession.id, "agent");
    }
    if (effectiveModel) {
      const currentModel = getStoredModel(scopeKey);
      const updatedModel: ModelInfo = {
        ...currentModel,
        providerID: effectiveModel.providerID,
        modelID: effectiveModel.modelID,
        variant: effectiveModel.variant ?? "default",
      };
      if (!pendingForSession?.model) {
        selectModel(updatedModel, scopeKey);
      }
      keyboardManager.updateModel(updatedModel, scopeKey);
    }
    if (effectiveAgent) {
      if (!pendingForSession?.agent) {
        selectAgent(effectiveAgent, scopeKey);
      }
      keyboardManager.updateAgent(effectiveAgent, scopeKey);
    }

    const actualDirectory = remote.location?.directory;
    const directoryChanged = Boolean(actualDirectory && actualDirectory !== storedSession.directory);
    const project = directoryChanged
      ? await getProjectByWorktree(actualDirectory, client, serverId)
      : getCurrentProject(scopeKey);
    const session =
      directoryChanged && actualDirectory
        ? { ...storedSession, directory: actualDirectory }
        : storedSession;
    if (directoryChanged && actualDirectory && project) {
      logger.warn(
        `[Bot] Session directory changed in OpenCode: session=${storedSession.id}, stored=${storedSession.directory}, actual=${actualDirectory}. Syncing topic scope.`,
      );
      setCurrentProject(project, scopeKey);
      setCurrentSession(session, scopeKey);
      updateTopicBindingProjectByScopeKey(scopeKey, project.id, project.worktree);
    }
    const projectForScope = getCurrentProject(scopeKey) ?? project;
    return {
      session,
      ...(projectForScope ? { project: projectForScope } : {}),
      model: effectiveModel ?? remoteModel ?? null,
      agent: effectiveAgent ?? null,
    };
  } catch (err) {
    logger.warn(`[Bot] Could not sync session state: session=${storedSession.id}`, err);
    onFailure?.(err);
    return null;
  }
}

export interface ProcessPromptDeps {
  bot: Bot<Context>;
  ensureEventSubscription: (serverId: string, directory: string) => Promise<void>;
  prepareSessionForPrompt?: (sessionRoute: SessionRoute) => Promise<void>;
}

/**
 * Processes a user prompt: ensures project/session, subscribes to events, and sends
 * the prompt to OpenCode. Used by text, voice, and photo message handlers.
 *
 * @param ctx - Grammy context
 * @param text - Text content of the prompt
 * @param deps - Dependencies (bot and event subscription)
 * @param fileParts - Optional file parts (for photo/document attachments)
 * @returns true if the prompt was dispatched, false if it was blocked/failed early.
 */
export async function processUserPrompt(
  ctx: Context,
  text: string,
  deps: ProcessPromptDeps,
  fileParts: readonly FileAttachmentInput[] = [],
  options: ProcessPromptOptions = {},
): Promise<boolean> {
  const { bot, ensureEventSubscription, prepareSessionForPrompt } = deps;
  const scope = getScopeFromContext(ctx);
  const responseMode = options.responseMode ?? getDefaultPromptResponseMode();
  const scopeKey = scope?.key ?? GLOBAL_SCOPE_KEY;
  const usePinned = ctx.chat?.type !== CHAT_TYPE.PRIVATE;
  const originMessageId = options.replay?.messageId ?? ctx.message?.message_id;
  const updateId = options.replay ? undefined : ctx.update?.update_id;
  // Thread prompts that cannot reach OpenCode go to the offline queue; a replay reports its outcome instead.
  const offlineFallbackFor = (serverId: string): UnavailablePrompt | undefined =>
    !options.replay &&
    scope?.context === SCOPE_CONTEXT.GROUP_TOPIC &&
    typeof scope.threadId === "number" &&
    ctx.chat &&
    originMessageId !== undefined
      ? {
          chatId: ctx.chat.id,
          threadId: scope.threadId,
          messageId: originMessageId,
          userId: ctx.from?.id,
          serverId,
          text,
          hasFiles: fileParts.length > 0,
        }
      : undefined;
  /** True when the unavailable failure was taken over by the offline queue or the replay caller. */
  const takeOverUnavailable = async (serverId: string): Promise<boolean> => {
    if (options.onSubmitOutcome) {
      options.onSubmitOutcome("unavailable");
      return true;
    }
    const fallback = offlineFallbackFor(serverId);
    return fallback ? await queueUnavailablePrompt(bot.api, fallback) : false;
  };

  if (
    scope?.context === SCOPE_CONTEXT.GROUP_TOPIC &&
    ctx.chat &&
    typeof scope.threadId === "number" &&
    (await getScheduledTaskTopicByChatAndThread(ctx.chat.id, scope.threadId))
  ) {
    await ctx.reply(t("task.output_topic_blocked"), getThreadSendOptions(scope.threadId));
    return false;
  }

  let currentProject = getCurrentProject(scopeKey);
  if (!currentProject) {
    await ctx.reply(t("bot.project_not_selected"));
    return false;
  }

  if (
    options.confirmedProject &&
    (currentProject.id !== options.confirmedProject.id ||
      currentProject.worktree !== options.confirmedProject.worktree)
  ) {
    return false;
  }

  if (
    scope?.context === SCOPE_CONTEXT.GROUP_TOPIC &&
    currentProject.id.includes(":") &&
    !(await projectDirectoryExists(currentProject.worktree))
  ) {
    await ctx.reply(t("topic.worktree_missing"), getThreadSendOptions(scope.threadId));
    return false;
  }

  botInstance = bot;
  chatIdInstance = ctx.chat!.id;

  // Initialize pinned message manager if not already
  if (usePinned && !pinnedMessageManager.isInitialized(scopeKey)) {
    pinnedMessageManager.initialize(bot.api, ctx.chat!.id, scopeKey, scope?.threadId ?? null);
  }

  // Initialize keyboard manager if not already
  keyboardManager.initialize(bot.api, ctx.chat!.id, scopeKey);

  let currentSession = getCurrentSession(scopeKey);
  let remoteModelOverride: { providerID: string; modelID: string } | undefined;
  let remoteAgentOverride: string | undefined;

  if (
    scope?.context === SCOPE_CONTEXT.GROUP_TOPIC &&
    scope.threadId !== null &&
    !getTopicBindingByScopeKey(scopeKey)
  ) {
    const handled = await answerUnboundTopic(
      scope.chatId,
      scope.threadId,
      (text, options) => ctx.reply(text, options),
      async (serverId) => {
        await takeOverUnavailable(serverId);
      },
    );
    if (handled) {
      return false;
    }
    currentSession = getCurrentSession(scopeKey);
  }

  if (currentSession && scope?.context === SCOPE_CONTEXT.GROUP_TOPIC) {
    let syncError: unknown;
    const synced = await syncTopicSessionState(scopeKey, currentSession, (error) => {
      syncError = error;
    });
    if (!synced) {
      if (
        classifyPromptSubmitError(syncError) === "unavailable" &&
        (await takeOverUnavailable(currentSession.serverId ?? "default"))
      ) {
        return Boolean(options.onSubmitOutcome);
      }
      await ctx.reply(t("error.generic"), getThreadSendOptions(scope.threadId));
      return false;
    }
    remoteModelOverride = synced.model ?? undefined;
    remoteAgentOverride = synced.agent ?? undefined;
    currentSession = synced.session;
    if (synced.project) {
      currentProject = synced.project;
    }
  }

  if (currentSession && currentSession.directory !== currentProject.worktree) {
    logger.warn(
      `[Bot] Session/project mismatch detected. sessionDirectory=${currentSession.directory}, projectDirectory=${currentProject.worktree}. Resetting session context.`,
    );
    resetMismatchedSessionContextForScope(scopeKey);
    await ctx.reply(t("bot.session_reset_project_mismatch"));
    return false;
  }

  if (!currentSession) {
    if (scope?.context === SCOPE_CONTEXT.GROUP_TOPIC && scope.threadId !== null) {
      // A binding exists here but no session is attached. Answer only what the ledger says
      // (unbound/moved away); otherwise stay silent like the unbound-topic gate (D-11).
      await answerTopicWithoutSession(scope.chatId, scope.threadId, (text, options) =>
        ctx.reply(text, options),
      );
      return false;
    }

    await ctx.reply(t("bot.creating_session"));

    const { client, serverId } = await getClientForScope(scopeKey);
    let session: Awaited<ReturnType<typeof client.session.create>>;
    try {
      session = await client.session.create({
        location: { directory: currentProject.worktree },
      });
    } catch (err) {
      logger.error(
        "[Bot] Failed to create session for prompt",
        { scopeKey, directory: currentProject.worktree, serverId },
        err,
      );
      await ctx.reply(t("bot.create_session_error"));
      return false;
    }

    logger.info(
      `[Bot] Created new session: id=${session.id}, title="${session.title}", project=${currentProject.worktree}`,
    );

    const createdSession = {
      id: session.id,
      title: session.title ?? t("session.default_title"),
      directory: currentProject.worktree,
      serverId,
    };

    currentSession = createdSession;
    setCurrentSession(createdSession, scopeKey);
    await ingestSessionInfoForCache(session);

    // Create pinned message for new session
    if (usePinned) {
      try {
        await pinnedMessageManager.onSessionChange(session.id, createdSession.title, scopeKey);
      } catch (err) {
        logger.error("[Bot] Error creating pinned message for new session:", err);
      }
    }

    if (usePinned && pinnedMessageManager.getContextLimit(scopeKey) === 0) {
      await pinnedMessageManager.refreshContextLimit(scopeKey);
    }

    const currentAgent =
      remoteAgentOverride ?? (await resolveProjectAgent(getStoredAgent(scopeKey), scopeKey));
    const currentModel = remoteModelOverride
      ? { ...getStoredModel(scopeKey), ...remoteModelOverride }
      : getStoredModel(scopeKey);
    const contextInfo =
      (usePinned ? pinnedMessageManager.getContextInfo(scopeKey) : null) ??
      keyboardManager.getContextInfo(scopeKey) ??
      (usePinned && pinnedMessageManager.getContextLimit(scopeKey) > 0
        ? { tokensUsed: 0, tokensLimit: pinnedMessageManager.getContextLimit(scopeKey) }
        : null);
    const variantName = formatVariantForButton(currentModel.variant || "default");
    const keyboard = createMainKeyboard(
      currentAgent,
      currentModel,
      contextInfo ?? undefined,
      variantName,
      getMainKeyboardOptionsForScope(scopeKey),
    );

    await ctx.reply(t("bot.session_created", { title: createdSession.title }), {
      reply_markup: keyboard,
    });
  } else {
    logger.info(
      `[Bot] Using existing session: id=${currentSession.id}, title="${currentSession.title}"`,
    );

    // Ensure pinned message exists for existing session
    if (usePinned && !pinnedMessageManager.getState(scopeKey).messageId) {
      try {
        await pinnedMessageManager.onSessionChange(
          currentSession.id,
          currentSession.title,
          scopeKey,
        );
      } catch (err) {
        logger.error("[Bot] Error creating pinned message for existing session:", err);
      }
    }
  }

  const activeSession = currentSession;
  if (!activeSession) {
    return false;
  }

  const sessionRoute = {
    serverId: activeSession.serverId ?? "default",
    sessionId: activeSession.id,
  };
  const confirmedRoute = options.confirmedSessionRoute;
  if (
    confirmedRoute &&
    (confirmedRoute.serverId !== sessionRoute.serverId || confirmedRoute.sessionId !== sessionRoute.sessionId)
  ) {
    return false;
  }

  let server: ReturnType<Awaited<ReturnType<typeof loadServerRegistry>>["getServer"]>;
  try {
    server = (await loadServerRegistry()).getServer(sessionRoute.serverId);
  } catch (err) {
    if (classifyPromptSubmitError(err) === "unavailable" && (await takeOverUnavailable(sessionRoute.serverId))) {
      return Boolean(options.onSubmitOutcome);
    }
    throw err;
  }
  const topicBinding = getTopicBindingByScopeKey(scopeKey);
  const canBypassConfirmation = topicBinding?.isRemote === true;
  if (!confirmedRoute && !canBypassConfirmation && requiresServerConfirmation(server, "prompt")) {
    await requestServerConfirmation(ctx, {
      server,
      action: "prompt",
      onConfirm: async () => {
        await processUserPrompt(ctx, text, deps, fileParts, {
          responseMode,
          confirmedSessionRoute: sessionRoute,
          confirmedProject: { id: currentProject.id, worktree: currentProject.worktree },
          modelOverride: options.modelOverride,
          beforeDispatch: options.beforeDispatch,
          replay: options.replay,
          onSubmitOutcome: options.onSubmitOutcome,
        });
      },
    });
    return true;
  }

  try {
    await ensureEventSubscription(sessionRoute.serverId, activeSession.directory);
  } catch (err) {
    if (classifyPromptSubmitError(err) === "unavailable" && (await takeOverUnavailable(sessionRoute.serverId))) {
      return Boolean(options.onSubmitOutcome);
    }
    throw err;
  }

  summaryAggregator.setSession(sessionRoute);

  const sessionIsBusy = await isSessionBusy(
    activeSession.id,
    sessionRoute.serverId,
  );
  if (sessionIsBusy) {
    const currentAgent =
      remoteAgentOverride ?? (await resolveProjectAgent(getStoredAgent(scopeKey), scopeKey));
    const storedModel = remoteModelOverride
      ? { ...getStoredModel(scopeKey), ...remoteModelOverride }
      : getStoredModel(scopeKey);
    resetLastCommandCursors(scopeKey, activeSession.id);
    const queuedRequest = buildPromptRequest(
      activeSession,
      currentAgent,
      storedModel,
      text,
      fileParts,
      options.modelOverride,
    );
    const queueId = createQueuedPromptId();
    const position = enqueuePromptRequest({
      sessionRoute,
      sessionId: activeSession.id,
      chatId: ctx.chat!.id,
      threadId: scope?.threadId ?? null,
      updateId,
      originMessageId,
      actorId: ctx.from?.id,
      responseMode,
      promptOptions: queuedRequest.promptOptions,
      promptErrorLogContext: queuedRequest.promptErrorLogContext,
      notifyOnQueue: true,
      scopeKey,
      queueId,
      beforeDispatch: options.beforeDispatch,
      offlineFallback: offlineFallbackFor(sessionRoute.serverId),
    });
    // The busy-session queue owns a replayed prompt from here on.
    options.onSubmitOutcome?.("accepted");

    logger.info(
      `[Bot] Queued prompt for busy session ${activeSession.id} at position ${position}`,
    );
    await ctx.reply(t("bot.session_queued", { position: String(position) }), {
      reply_markup: buildQueuedPromptKeyboard(queueId),
    });
    return true;
  }

  try {
    const currentAgent =
      remoteAgentOverride ?? (await resolveProjectAgent(getStoredAgent(scopeKey), scopeKey));
    const storedModel = remoteModelOverride
      ? { ...getStoredModel(scopeKey), ...remoteModelOverride }
      : getStoredModel(scopeKey);
    if (prepareSessionForPrompt) {
      // Finalizing the previous stream message is independent of this prompt. A failure there
      // (for example an uneditable message, 400) must not cancel the user's prompt; the prior
      // delivery keeps its queued or exhausted state and is logged for the operator.
      try {
        await prepareSessionForPrompt({
          ...sessionRoute,
        });
      } catch (prepareError) {
        logger.warn("[Bot] Previous stream finalization failed before prompt; submitting prompt anyway", {
          sessionRoute,
          scopeKey,
          threadId: scope?.threadId ?? null,
          operation: "prepare_session_for_prompt",
          errorName: prepareError instanceof Error ? prepareError.name : typeof prepareError,
          errorCategory: classifyTelegramDeliveryError(prepareError),
        });
      }
    }

    const request = buildPromptRequest(
      activeSession,
      currentAgent,
      storedModel,
      text,
      fileParts,
      options.modelOverride,
    );
    resetLastCommandCursors(scopeKey, activeSession.id);
    submitPromptRequest(bot, {
      sessionRoute: {
        ...sessionRoute,
      },
      sessionId: activeSession.id,
      chatId: ctx.chat!.id,
      threadId: scope?.threadId ?? null,
      updateId,
      originMessageId,
      actorId: ctx.from?.id,
      responseMode,
      promptOptions: request.promptOptions,
      promptErrorLogContext: request.promptErrorLogContext,
      notifyOnQueue: true,
      scopeKey,
      beforeDispatch: options.beforeDispatch,
      onSubmitOutcome: options.onSubmitOutcome,
      offlineFallback: offlineFallbackFor(sessionRoute.serverId),
    });

    return true;
  } catch (err) {
    logger.error("Error in prompt handler:", err);
    if (interactionManager.getSnapshot(scopeKey)) {
      clearAllInteractionState(INTERACTION_CLEAR_REASON.MESSAGE_HANDLER_ERROR, scopeKey);
    }
    if (classifyPromptSubmitError(err) === "unavailable" && (await takeOverUnavailable(sessionRoute.serverId))) {
      return Boolean(options.onSubmitOutcome);
    }
    await ctx.reply(t("error.generic"));
    return false;
  }
}
