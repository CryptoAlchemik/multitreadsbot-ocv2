import type { Bot, Context } from "grammy";
import { config } from "../config.js";
import { loadServerRegistry } from "../server/registry.js";
import { getClientForServer } from "../server/client-scope.js";
import { getKnownGroupChatIds } from "../settings/manager.js";
import { runBiohackingFailoverCheck } from "./failover.js";
import { notifyServerHealthTransition } from "./notifier.js";
import { createServerMonitorRuntime } from "./runtime.js";
import type { ServerMonitorRuntime } from "./types.js";
import type { ServerConfig } from "../server/types.js";

export function resolvePrimaryNotificationChatId(): number | null {
  if (config.telegram.primaryChatId !== undefined) {
    return config.telegram.primaryChatId;
  }

  const knownChats = getKnownGroupChatIds();
  return knownChats[0] ?? null;
}

export async function checkServerHealth(server: ServerConfig): Promise<boolean> {
  try {
    const scoped = await getClientForServer(server.id);
    await scoped.client.server.info();
    return true;
  } catch {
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
    intervalMs: config.serverMonitor.intervalMs,
  });
}
