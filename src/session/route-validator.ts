import { getSessionRouteTarget } from "../topic/manager.js";
import { getClientForServer } from "../server/client-scope.js";
import { logger } from "../utils/logger.js";

export type RouteValidationFailure =
  | "route_binding_missing"
  | "route_transferred"
  | "route_unavailable"
  | "route_stale";

export type RouteValidationResult =
  | { ok: true }
  | { ok: false; reason: RouteValidationFailure };

export interface ValidateRouteBindingParams {
  serverId: string;
  sessionId: string;
  capturedChatId: number;
  capturedThreadId: number | null;
  callbackChatId: number;
  callbackThreadId: number | null;
}

/**
 * Validates the Telegram chat/thread binding and OpenCode session existence
 * for a pending retry operation before any mutation or audio synthesis.
 */
export async function validateSessionRouteBinding(
  params: ValidateRouteBindingParams,
): Promise<RouteValidationResult> {
  const {
    serverId,
    sessionId,
    capturedChatId,
    capturedThreadId,
    callbackChatId,
    callbackThreadId,
  } = params;

  // 1. Direct callback location comparison against captured operation location
  if (callbackChatId !== capturedChatId || callbackThreadId !== capturedThreadId) {
    logger.warn("[RouteValidator] Callback chat/thread differs from captured operation", {
      captured: { chatId: capturedChatId, threadId: capturedThreadId },
      callback: { chatId: callbackChatId, threadId: callbackThreadId },
    });
    return { ok: false, reason: "route_transferred" };
  }

  // 2. Persisted topic-to-session binding check
  const target = getSessionRouteTarget(serverId, sessionId);
  if (!target) {
    logger.warn("[RouteValidator] No topic/session binding target found", {
      serverId,
      sessionId,
    });
    return { ok: false, reason: "route_binding_missing" };
  }

  const targetThreadId = target.threadId ?? null;
  if (target.chatId !== capturedChatId || targetThreadId !== capturedThreadId) {
    logger.warn("[RouteValidator] Topic binding target location differs from captured", {
      target: { chatId: target.chatId, threadId: targetThreadId },
      captured: { chatId: capturedChatId, threadId: capturedThreadId },
    });
    return { ok: false, reason: "route_transferred" };
  }

  // 3. OpenCode session existence check
  try {
    const scoped = await getClientForServer(serverId);
    const session = await scoped.client.session.get({ sessionID: sessionId });
    if (!session || session.id !== sessionId) {
      logger.warn("[RouteValidator] OpenCode session ID mismatch or missing", {
        expected: sessionId,
        actual: session?.id,
      });
      return { ok: false, reason: "route_stale" };
    }
  } catch (error) {
    logger.warn("[RouteValidator] Failed to verify OpenCode session existence", {
      serverId,
      sessionId,
      error,
    });
    return { ok: false, reason: "route_unavailable" };
  }

  return { ok: true };
}
