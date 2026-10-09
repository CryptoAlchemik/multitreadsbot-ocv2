import { Context, InlineKeyboard } from "grammy";
import { permissionManager } from "../../permission/manager.js";
import { getClientForServer } from "../../server/client-scope.js";
import { getTopicSessionBinding } from "../../settings/manager.js";
import { summaryAggregator } from "../../summary/aggregator.js";
import { interactionManager } from "../../interaction/manager.js";
import { INTERACTION_CLEAR_REASON } from "../../interaction/constants.js";
import { logger } from "../../utils/logger.js";
import { PermissionRequest, PermissionReply } from "../../permission/types.js";
import type { I18nKey } from "../../i18n/en.js";
import { t } from "../../i18n/index.js";
import { sendBotText } from "../utils/telegram-text.js";
import {
  getScopeFromContext,
  getScopeFromKey,
  getScopeKeyFromContext,
  getThreadSendOptions,
} from "../scope.js";
import type { SessionRoute } from "../../session/route.js";

const MAX_TRACKED_REPLIED_REQUEST_IDS = 500;
const inFlightRequestIDs = new Set<string>();
const repliedRequestIDs = new Set<string>();

function rememberRepliedRequestID(requestID: string): void {
  repliedRequestIDs.delete(requestID);
  repliedRequestIDs.add(requestID);
  if (repliedRequestIDs.size > MAX_TRACKED_REPLIED_REQUEST_IDS) {
    const oldest = repliedRequestIDs.values().next().value;
    if (oldest !== undefined) {
      repliedRequestIDs.delete(oldest);
    }
  }
}

const PERMISSION_CALLBACK = {
  PREFIX: "permission:",
  SEPARATOR: ":",
  ACTION_INDEX: 1,
  REQUEST_ID_INDEX: 2,
} as const;

const TELEGRAM_PERMISSION_SEND_RETRY_LIMIT = 3;

type PermissionCallbackAction = PermissionReply;

function getRetryAfterMs(error: unknown): number | null {
  if (!error || typeof error !== "object") {
    return null;
  }

  const params = Reflect.get(error, "parameters");
  if (!params || typeof params !== "object") {
    return null;
  }

  const retryAfter = Reflect.get(params, "retry_after");
  if (typeof retryAfter !== "number" || retryAfter <= 0) {
    return null;
  }

  return retryAfter * 1000;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface ParsedPermissionCallback {
  action: PermissionCallbackAction;
  requestIDFromPayload: string | null;
}

interface ResolvedPermissionRequest {
  messageId: number | null;
  request: PermissionRequest;
  sessionRoute: SessionRoute | null;
  scopeKey: string;
}

// Permission type display names
const PERMISSION_NAME_KEYS: Record<string, I18nKey> = {
  bash: "permission.name.bash",
  edit: "permission.name.edit",
  write: "permission.name.write",
  read: "permission.name.read",
  webfetch: "permission.name.webfetch",
  websearch: "permission.name.websearch",
  glob: "permission.name.glob",
  grep: "permission.name.grep",
  list: "permission.name.list",
  task: "permission.name.task",
  lsp: "permission.name.lsp",
  external_directory: "permission.name.external_directory",
};

// Permission type emojis
const PERMISSION_EMOJIS: Record<string, string> = {
  bash: "⚡",
  edit: "✏️",
  write: "📝",
  read: "📖",
  webfetch: "🌐",
  websearch: "🔍",
  glob: "📁",
  grep: "🔎",
  list: "📂",
  task: "⚙️",
  lsp: "🔧",
  external_directory: "📁",
};

function getCallbackMessageId(ctx: Context): number | null {
  const message = ctx.callbackQuery?.message;
  if (!message || !("message_id" in message)) {
    return null;
  }

  const messageId = (message as { message_id?: number }).message_id;
  return typeof messageId === "number" ? messageId : null;
}

function clearPermissionInteraction(reason: string, scopeKey: string): void {
  const state = interactionManager.getSnapshot(scopeKey);
  if (state?.kind === "permission") {
    interactionManager.clear(reason, scopeKey);
  }
}

function syncPermissionInteractionState(
  scopeKey: string,
  metadata: Record<string, unknown> = {},
): void {
  const pendingCount = permissionManager.getPendingCount(scopeKey);

  if (pendingCount === 0) {
    clearPermissionInteraction(INTERACTION_CLEAR_REASON.PERMISSION_NO_PENDING_REQUESTS, scopeKey);
    return;
  }

  const nextMetadata: Record<string, unknown> = {
    pendingCount,
    ...metadata,
  };

  const state = interactionManager.getSnapshot(scopeKey);
  if (state?.kind === "permission") {
    interactionManager.transition(
      {
        expectedInput: "callback",
        metadata: nextMetadata,
      },
      scopeKey,
    );
    return;
  }

  interactionManager.start(
    {
      kind: "permission",
      expectedInput: "callback",
      metadata: nextMetadata,
    },
    scopeKey,
  );
}

function isPermissionReply(value: string): value is PermissionReply {
  return value === "once" || value === "always" || value === "reject";
}

function parsePermissionCallback(data: string): ParsedPermissionCallback | null {
  if (!data.startsWith(PERMISSION_CALLBACK.PREFIX)) {
    return null;
  }

  const parts = data.split(PERMISSION_CALLBACK.SEPARATOR);
  const action = parts[PERMISSION_CALLBACK.ACTION_INDEX] ?? "";
  if (!isPermissionReply(action)) {
    return null;
  }

  const payloadRequestID = parts[PERMISSION_CALLBACK.REQUEST_ID_INDEX] ?? "";
  const requestIDFromPayload = payloadRequestID.length > 0 ? payloadRequestID : null;

  return {
    action,
    requestIDFromPayload,
  };
}

function resolvePermissionRequest(
  messageId: number | null,
  requestIDFromPayload: string | null,
  scopeKey: string,
): ResolvedPermissionRequest | null {
  const requestByMessageId = permissionManager.getRequest(messageId, scopeKey);
  if (requestByMessageId) {
    return {
      messageId,
      request: requestByMessageId,
      sessionRoute: permissionManager.getSessionRoute(messageId, scopeKey),
      scopeKey,
    };
  }

  if (!requestIDFromPayload) {
    return null;
  }

  const matchByID = permissionManager.getRequestByID(requestIDFromPayload, scopeKey);
  if (matchByID) {
    return {
      messageId: matchByID.messageId,
      request: matchByID.request,
      sessionRoute: permissionManager.getSessionRoute(matchByID.messageId, scopeKey),
      scopeKey,
    };
  }

  const matchAcrossScopes = permissionManager.getRequestByIDAcrossScopes(requestIDFromPayload);
  if (!matchAcrossScopes) {
    return null;
  }

  return {
    messageId: matchAcrossScopes.messageId,
    request: matchAcrossScopes.request,
    sessionRoute: permissionManager.getSessionRoute(matchAcrossScopes.messageId, matchAcrossScopes.scopeKey),
    scopeKey: matchAcrossScopes.scopeKey,
  };
}

/**
 * Handle permission callback from inline buttons
 */
export async function handlePermissionCallback(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data) return false;

  const parsedCallback = parsePermissionCallback(data);
  if (!parsedCallback) {
    return false;
  }

  logger.debug(`[PermissionHandler] Received callback: ${data}`);
  const scopeKey = getScopeKeyFromContext(ctx);

  const callbackMessageId = getCallbackMessageId(ctx);
  const resolvedRequest = resolvePermissionRequest(
    callbackMessageId,
    parsedCallback.requestIDFromPayload,
    scopeKey,
  );
  if (!resolvedRequest) {
    await ctx.answerCallbackQuery({ text: t("permission.inactive_callback"), show_alert: true });
    return true;
  }

  try {
    await handlePermissionReply(ctx, parsedCallback.action, resolvedRequest);
  } catch (err) {
    logger.error("[PermissionHandler] Error handling callback:", err);
    await ctx.answerCallbackQuery({
      text: t("permission.processing_error_callback"),
      show_alert: true,
    });
  }

  return true;
}

/**
 * Handle permission reply (once/always/reject)
 */
async function handlePermissionReply(
  ctx: Context,
  reply: PermissionReply,
  resolvedRequest: ResolvedPermissionRequest,
): Promise<void> {
  const { request, messageId: callbackMessageId, sessionRoute, scopeKey } = resolvedRequest;
  const requestID = request.id;
  const chatId = ctx.chat?.id;
  const serverId = sessionRoute?.serverId ?? "default";

  if (!chatId) {
    permissionManager.clear(scopeKey);
    clearPermissionInteraction(
      INTERACTION_CLEAR_REASON.PERMISSION_INVALID_RUNTIME_CONTEXT,
      scopeKey,
    );

    await ctx.answerCallbackQuery({
      text: t("permission.no_active_request_callback"),
      show_alert: true,
    });
    return;
  }

  // Reply labels for user feedback
  const replyLabels: Record<PermissionReply, string> = {
    once: t("permission.reply.once"),
    always: t("permission.reply.always"),
    reject: t("permission.reply.reject"),
  };

  await ctx.answerCallbackQuery({ text: replyLabels[reply] });

  // Stop typing indicator since we're responding
  summaryAggregator.stopTypingIndicator(request.sessionID);

  logger.info(`[PermissionHandler] Sending permission reply: ${reply}, requestID=${requestID}`);

  try {
    const { client } = await getClientForServer(serverId);
    await client.permission.reply({
      sessionID: request.sessionID,
      requestID,
      decision: reply,
    });
  } catch (error) {
    logger.error("[PermissionHandler] Failed to send permission reply:", error);
    const threadId = getScopeFromContext(ctx)?.threadId ?? null;
    await ctx.api
      .sendMessage(chatId, t("permission.send_reply_error"), getThreadSendOptions(threadId))
      .catch(() => {});

    // Drop the stale request so an expired prompt cannot block the scope forever
    await ctx.deleteMessage().catch(() => {});
    permissionManager.removeByMessageId(callbackMessageId, scopeKey);
    syncPermissionInteractionState(scopeKey, {
      failedRequestID: requestID,
    });
    return;
  }

  logger.info("[PermissionHandler] Permission reply sent successfully");

  // Delete the permission message only after successful reply
  await ctx.deleteMessage().catch(() => {});

  permissionManager.removeByMessageId(callbackMessageId, scopeKey);

  if (!permissionManager.isActive(scopeKey)) {
    clearPermissionInteraction(INTERACTION_CLEAR_REASON.PERMISSION_REPLIED, scopeKey);
    return;
  }

  syncPermissionInteractionState(scopeKey, {
    lastRepliedRequestID: requestID,
  });
}

/**
 * Show permission request message with inline buttons
 */
export async function showPermissionRequest(
  bot: Context["api"],
  chatId: number,
  request: PermissionRequest,
  scopeKey: string,
  threadId: number | null,
  sessionRoute: SessionRoute | null = null,
): Promise<void> {
  logger.debug(`[PermissionHandler] Showing permission request: ${request.permission}`);

  if (inFlightRequestIDs.has(request.id)) {
    logger.debug(`[PermissionHandler] Permission request already being shown: requestID=${request.id}`);
    return;
  }

  inFlightRequestIDs.add(request.id);
  try {
    await sendPermissionRequest(bot, chatId, request, scopeKey, threadId, sessionRoute);
  } finally {
    inFlightRequestIDs.delete(request.id);
  }
}

/**
 * Remove a permission prompt that was answered elsewhere (or is no longer pending on the server):
 * drop the local request, delete the Telegram message and unblock the scope.
 */
export async function dismissPermissionRequest(
  api: Context["api"],
  requestID: string,
  {
    reason = "replied_elsewhere",
    remember = true,
    serverId,
  }: { reason?: string; remember?: boolean; serverId?: string } = {},
): Promise<boolean> {
  if (serverId) {
    const local = permissionManager.listAll().find((entry) => entry.request.id === requestID);
    if (local?.sessionRoute && (local.sessionRoute.serverId || "default") !== serverId) {
      return false;
    }
  }

  if (remember) {
    rememberRepliedRequestID(requestID);
  }

  const match = permissionManager.getRequestByIDAcrossScopes(requestID);
  if (!match) {
    return false;
  }

  permissionManager.removeByMessageId(match.messageId, match.scopeKey);
  syncPermissionInteractionState(match.scopeKey, { dismissedRequestID: requestID });
  logger.info(
    `[PermissionHandler] Dismissed permission prompt: requestID=${requestID}, scope=${match.scopeKey}, reason=${reason}`,
  );

  const chatId = getScopeFromKey(match.scopeKey)?.chatId;
  if (chatId !== undefined) {
    await api.deleteMessage(chatId, match.messageId).catch((error) => {
      logger.debug("[PermissionHandler] Failed to delete dismissed permission message", {
        requestID,
        messageId: match.messageId,
        error,
      });
    });
  }

  return true;
}

async function sendPermissionRequest(
  bot: Context["api"],
  chatId: number,
  request: PermissionRequest,
  scopeKey: string,
  threadId: number | null,
  sessionRoute: SessionRoute | null,
): Promise<void> {
  if (repliedRequestIDs.has(request.id)) {
    logger.debug(`[PermissionHandler] Skipping already replied permission request: requestID=${request.id}`);
    return;
  }

  if (permissionManager.hasRequestID(request.id, scopeKey)) {
    logger.info(
      `[PermissionHandler] Skipping duplicate permission request by id: requestID=${request.id}, scope=${scopeKey}`,
    );
    syncPermissionInteractionState(scopeKey, {
      requestID: request.id,
    });
    summaryAggregator.stopTypingIndicator(request.sessionID);
    return;
  }

  const equivalentRequest = permissionManager.findEquivalentRequest(request, scopeKey);
  if (equivalentRequest) {
    logger.info(
      `[PermissionHandler] Skipping equivalent active permission request: requestID=${request.id}, existingRequestID=${equivalentRequest.request.id}, scope=${scopeKey}`,
    );
    syncPermissionInteractionState(scopeKey, {
      requestID: equivalentRequest.request.id,
      messageId: equivalentRequest.messageId,
    });
    summaryAggregator.stopTypingIndicator(request.sessionID);
    return;
  }

  const binding = getTopicSessionBinding(`${chatId}:${threadId ?? 1}`);
  const adminRoute =
    binding?.isRemote &&
    binding.approvalMode === "admin" &&
    typeof binding.originChatId === "number"
      ? { chatId: binding.originChatId, threadId: binding.originThreadId ?? null }
      : null;
  const targetChatId = adminRoute?.chatId ?? chatId;
  const targetThreadId = adminRoute?.threadId ?? threadId;
  const targetScopeKey = adminRoute ? `chat:${adminRoute.chatId}` : scopeKey;
  const text = formatPermissionText(request);
  const keyboard = buildPermissionKeyboard(request.id);

  try {
    let message: Awaited<ReturnType<typeof sendBotText>> | null = null;

    for (let attempt = 1; attempt <= TELEGRAM_PERMISSION_SEND_RETRY_LIMIT; attempt++) {
      try {
        message = await sendBotText({
          api: bot,
          chatId: targetChatId,
          text,
          options: {
            reply_markup: keyboard,
            ...getThreadSendOptions(targetThreadId),
          },
        });
        break;
      } catch (err) {
        const retryAfterMs = getRetryAfterMs(err);
        const shouldRetry = retryAfterMs !== null && attempt < TELEGRAM_PERMISSION_SEND_RETRY_LIMIT;

        if (!shouldRetry) {
          throw err;
        }

        logger.warn(
          `[PermissionHandler] Retrying permission message after Telegram 429: requestID=${request.id}, attempt=${attempt}, retryAfterMs=${retryAfterMs}`,
        );
        await delay(retryAfterMs + 100);
      }
    }

    if (!message) {
      throw new Error("Permission message send failed without Telegram response");
    }

    logger.debug(`[PermissionHandler] Message sent, messageId=${message.message_id}`);
    permissionManager.startPermission(request, message.message_id, targetScopeKey, sessionRoute);

    syncPermissionInteractionState(targetScopeKey, {
      requestID: request.id,
      messageId: message.message_id,
    });

    summaryAggregator.stopTypingIndicator(request.sessionID);

    if (repliedRequestIDs.has(request.id)) {
      await dismissPermissionRequest(bot, request.id, { reason: "replied_while_sending" });
    }
  } catch (err) {
    logger.error("[PermissionHandler] Failed to send permission message:", err);
    throw err;
  }
}

/**
 * Format permission request text
 */
function formatPermissionText(request: PermissionRequest): string {
  const emoji = PERMISSION_EMOJIS[request.permission] || "🔐";
  const nameKey = PERMISSION_NAME_KEYS[request.permission];
  const name = nameKey ? t(nameKey) : request.permission;

  let text = t("permission.header", { emoji, name });

  // Show patterns (commands/files)
  if (request.patterns.length > 0) {
    request.patterns.forEach((pattern) => {
      text += `• ${pattern}\n`;
    });
  }

  return text;
}

/**
 * Build inline keyboard with permission buttons
 */
function buildPermissionKeyboard(requestID: string): InlineKeyboard {
  const keyboard = new InlineKeyboard();

  keyboard
    .text(
      t("permission.button.allow"),
      `${PERMISSION_CALLBACK.PREFIX}once${PERMISSION_CALLBACK.SEPARATOR}${requestID}`,
    )
    .row();
  keyboard
    .text(
      t("permission.button.always"),
      `${PERMISSION_CALLBACK.PREFIX}always${PERMISSION_CALLBACK.SEPARATOR}${requestID}`,
    )
    .row();
  keyboard.text(
    t("permission.button.reject"),
    `${PERMISSION_CALLBACK.PREFIX}reject${PERMISSION_CALLBACK.SEPARATOR}${requestID}`,
  );

  return keyboard;
}
