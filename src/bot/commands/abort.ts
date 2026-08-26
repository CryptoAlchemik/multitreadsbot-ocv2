import { CommandContext, Context } from "grammy";
import { clearAllInteractionState } from "../../interaction/cleanup.js";
import { INTERACTION_CLEAR_REASON } from "../../interaction/constants.js";
import { getCurrentSession } from "../../session/manager.js";
import { interactionManager } from "../../interaction/manager.js";
import { TOPIC_SESSION_STATUS } from "../../settings/manager.js";
import { summaryAggregator } from "../../summary/aggregator.js";
import { updateTopicBindingStatusBySessionId } from "../../topic/manager.js";
import { t } from "../../i18n/index.js";
import { logger } from "../../utils/logger.js";
import { getScopeKeyFromContext } from "../scope.js";
import { getClientForServer } from "../../server/client-scope.js";
import { formatServerLabel } from "../../server/labels.js";

type SessionState = "idle" | "busy" | "not-found";

export interface AbortCurrentOperationOptions {
  notifyUser?: boolean;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function stopLocalStreaming(scopeKey: string, sessionId?: string, serverId: string = "default"): void {
  clearAllInteractionState(INTERACTION_CLEAR_REASON.STOP_COMMAND, scopeKey);

  if (!sessionId) {
    return;
  }

  summaryAggregator.clearSession({ serverId, sessionId });
  updateTopicBindingStatusBySessionId(serverId, sessionId, TOPIC_SESSION_STATUS.ABANDONED);
}

async function pollSessionStatus(
  client: {
    session: {
      status: (input: { directory: string }) => Promise<{
        data?: Record<string, { type?: string }>;
        error?: unknown;
      }>;
    };
  },
  sessionId: string,
  directory: string,
  maxWaitMs: number = 5000,
): Promise<SessionState> {
  const startedAt = Date.now();
  const pollIntervalMs = 500;

  while (Date.now() - startedAt < maxWaitMs) {
    try {
      const { data, error } = await client.session.status({ directory });

      if (error || !data) {
        break;
      }

      const sessionStatus = (data as Record<string, { type?: string }>)[sessionId];
      if (!sessionStatus) {
        return "not-found";
      }

      if (sessionStatus.type === "idle" || sessionStatus.type === "error") {
        return "idle";
      }

      if (sessionStatus.type !== "busy") {
        return "not-found";
      }

      await sleep(pollIntervalMs);
    } catch (error) {
      logger.warn("[Abort] Failed to poll session status:", error);
      break;
    }
  }

  return "busy";
}

export async function abortCurrentOperation(
  ctx: CommandContext<Context> | Context,
  options: AbortCurrentOperationOptions = {},
): Promise<void> {
  const scopeKey = getScopeKeyFromContext(ctx);
  const currentSession = getCurrentSession(scopeKey);
  const activeInteraction = interactionManager.getSnapshot(scopeKey);

  if (!currentSession) {
    stopLocalStreaming(scopeKey);
    if (options.notifyUser !== false) {
      await ctx.reply(
        activeInteraction ? t("stop.cancelled_interaction") : t("stop.no_active_session"),
      );
    }
    return;
  }

  stopLocalStreaming(scopeKey, currentSession.id, currentSession.serverId ?? "default");
  const { client, server } = await getClientForServer(currentSession.serverId ?? "default");

  const waitingMessage =
    options.notifyUser === false ? null : await ctx.reply(`${t("stop.in_progress")}\n${formatServerLabel(server)}`);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000);

  try {
    const { data: abortResult, error: abortError } = await client.session.abort(
      {
        sessionID: currentSession.id,
        directory: currentSession.directory,
      },
      { signal: controller.signal },
    );

    clearTimeout(timeoutId);

    if (options.notifyUser === false) {
      if (abortError) {
        logger.warn("[Abort] Abort request failed during silent abort:", abortError);
      }
      return;
    }

    if (abortError) {
      logger.warn("[Abort] Abort request failed:", abortError);
      await ctx.api.editMessageText(
        ctx.chat!.id,
        waitingMessage!.message_id,
        `${t("stop.warn_unconfirmed")}\n${formatServerLabel(server)}`,
      );
      return;
    }

    if (abortResult !== true) {
      await ctx.api.editMessageText(
        ctx.chat!.id,
        waitingMessage!.message_id,
        `${t("stop.warn_maybe_finished")}\n${formatServerLabel(server)}`,
      );
      return;
    }

    const finalStatus = await pollSessionStatus(client, currentSession.id, currentSession.directory, 5000);

    if (finalStatus === "idle" || finalStatus === "not-found") {
      await ctx.api.editMessageText(ctx.chat!.id, waitingMessage!.message_id, `${t("stop.success")}\n${formatServerLabel(server)}`);
    } else {
      await ctx.api.editMessageText(
        ctx.chat!.id,
        waitingMessage!.message_id,
        `${t("stop.warn_still_busy")}\n${formatServerLabel(server)}`,
      );
    }
  } catch (error) {
    clearTimeout(timeoutId);

    if (options.notifyUser === false) {
      if (!(error instanceof Error && error.name === "AbortError")) {
        logger.error("[Abort] Error while aborting session during silent abort:", error);
      }
      return;
    }

    if (error instanceof Error && error.name === "AbortError") {
      await ctx.api.editMessageText(
        ctx.chat!.id,
        waitingMessage!.message_id,
        `${t("stop.warn_timeout")}\n${formatServerLabel(server)}`,
      );
    } else {
      logger.error("[Abort] Error while aborting session:", error);
      await ctx.api.editMessageText(
        ctx.chat!.id,
        waitingMessage!.message_id,
        `${t("stop.warn_local_only")}\n${formatServerLabel(server)}`,
      );
    }
  }
}

export async function abortCommand(ctx: CommandContext<Context>) {
  try {
    await abortCurrentOperation(ctx);
  } catch (error) {
    logger.error("[Abort] Unexpected error:", error);
    await ctx.reply(t("stop.error"));
  }
}
