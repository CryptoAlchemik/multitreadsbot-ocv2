import type { Context } from "grammy";
import { setCurrentProject } from "../../settings/manager.js";
import type { ProjectInfo } from "../../settings/manager.js";
import { clearSession, getCurrentSession } from "../../session/manager.js";
import { summaryAggregator } from "../../summary/aggregator.js";
import { dropQueuedPromptRequestsForRoute } from "../handlers/prompt.js";
import { pinnedMessageManager } from "../../pinned/manager.js";
import { keyboardManager } from "../../keyboard/manager.js";
import { getStoredAgent, resolveProjectAgent } from "../../agent/manager.js";
import { getStoredModel } from "../../model/manager.js";
import { formatVariantForButton } from "../../variant/manager.js";
import { clearAllInteractionState } from "../../interaction/cleanup.js";
import { createMainKeyboard, getMainKeyboardOptionsForScope } from "./keyboard.js";
import { logger } from "../../utils/logger.js";
import { getScopeFromContext } from "../scope.js";

export async function switchToProject(
  ctx: Context,
  project: ProjectInfo,
  reason: string,
): Promise<ReturnType<typeof createMainKeyboard>> {
  const scope = getScopeFromContext(ctx);
  const scopeKey = scope?.key ?? "global";
  const usePinned = ctx.chat?.type !== "private";

  const previousSession = getCurrentSession(scopeKey);
  setCurrentProject(project, scopeKey);
  if (previousSession) {
    const previousRoute = {
      serverId: previousSession.serverId ?? "default",
      sessionId: previousSession.id,
    };
    dropQueuedPromptRequestsForRoute(previousRoute);
    summaryAggregator.clearSession(previousRoute);
  }
  clearSession(scopeKey);
  clearAllInteractionState(reason, scopeKey);

  if (usePinned) {
    try {
      await pinnedMessageManager.clear(scopeKey);
    } catch (error) {
      logger.error("[Bot] Error clearing pinned message:", error);
    }
  }

  if (ctx.chat) {
    keyboardManager.initialize(ctx.api, ctx.chat.id, scopeKey);
  }

  if (usePinned) {
    await pinnedMessageManager.refreshContextLimit(scopeKey);
  }

  const contextLimit = usePinned ? pinnedMessageManager.getContextLimit(scopeKey) : 0;
  if (contextLimit > 0) {
    keyboardManager.updateContext(0, contextLimit, scopeKey);
  } else {
    keyboardManager.clearContext(scopeKey);
  }

  const currentAgent = await resolveProjectAgent(getStoredAgent(scopeKey), scopeKey);
  const currentModel = getStoredModel(scopeKey);
  const contextInfo = { tokensUsed: 0, tokensLimit: contextLimit };
  const variantName = formatVariantForButton(currentModel.variant || "default");

  keyboardManager.updateAgent(currentAgent, scopeKey);

  return createMainKeyboard(
    currentAgent,
    currentModel,
    contextInfo,
    variantName,
    getMainKeyboardOptionsForScope(scopeKey),
  );
}
