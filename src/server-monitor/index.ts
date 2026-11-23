import type { Bot, Context } from "grammy";
import { config } from "../config.js";
import { loadServerRegistry } from "../server/registry.js";
import { getClientForServer } from "../server/client-scope.js";
import {
  clearServerUnavailable,
  getKnownGroupChatIds,
  getServerAvailability,
  setServerUnavailable,
} from "../settings/manager.js";
import { runBiohackingFailoverCheck } from "./failover.js";
import { notifyServerHealthTransition } from "./notifier.js";
import { createServerMonitorRuntime } from "./runtime.js";
import type { ServerMonitorRuntime } from "./types.js";
import type { ServerConfig } from "../server/types.js";
import { logger } from "../utils/logger.js";

export function resolvePrimaryNotificationChatId(): number | null {
  if (config.telegram.primaryChatId !== undefined) {
    return config.telegram.primaryChatId;
  }

  const knownChats = getKnownGroupChatIds();
  const fallbackChatId = knownChats[0] ?? null;
  if (fallbackChatId !== null) {
    logger.debug(
      `[ServerMonitor] TELEGRAM_PRIMARY_CHAT_ID not set, using first known group ${fallbackChatId}`,
    );
  }
  return fallbackChatId;
}

const HEALTH_CHECK_TIMEOUT_MS = 10_000;

export async function checkServerHealth(server: ServerConfig): Promise<boolean> {
  try {
    const scoped = await getClientForServer(server.id);
    await scoped.client.server.info({ signal: AbortSignal.timeout(HEALTH_CHECK_TIMEOUT_MS) });
    return true;
  } catch (err) {
    logger.debug(`[ServerMonitor] Health check failed for ${server.id}`, err);
    return false;
  }
}

export function createAppServerMonitorRuntime(bot: Bot<Context>): ServerMonitorRuntime {
  return createServerMonitorRuntime({
    listServers: async () => {
      const registry = await loadServerRegistry();
      return registry.getServers();
    },
    checkHealth: checkServerHealth,
    runFailoverCheck: async () => {
      return runBiohackingFailoverCheck({
        scriptPath: config.serverMonitor.failoverScriptPath,
      });
    },
    notify: async (notification) => {
      await notifyServerHealthTransition(notification, {
        api: bot.api,
        resolvePrimaryChatId: resolvePrimaryNotificationChatId,
      });
    },
    biohackingServerId: config.serverMonitor.biohackingServerId,
    intervalMs: 60_000,
    getAvailability: getServerAvailability,
    setAvailability: setServerUnavailable,
    clearAvailability: clearServerUnavailable,
    now: Date.now,
  });
}
