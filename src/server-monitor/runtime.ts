import { logger } from "../utils/logger.js";
import type { ServerConfig } from "../server/types.js";
import type {
  FailoverCheckResult,
  ServerMonitorRuntime,
  ServerMonitorRuntimeDeps,
} from "./types.js";

const DEFAULT_INTERVAL_MS = 60 * 60 * 1000;

export function isRemoteServer(server: ServerConfig): boolean {
  if (server.management.mode === "stack" && Boolean(server.management.sshAlias)) {
    return true;
  }

  try {
    const parsed = new URL(server.api.url);
    return parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1";
  } catch {
    return false;
  }
}

export function createServerMonitorRuntime(
  deps: ServerMonitorRuntimeDeps,
): ServerMonitorRuntime {
  const lastHealthByServerId = new Map<string, boolean>();
  let isRunningCheck = false;
  let timer: NodeJS.Timeout | null = null;
  const intervalMs = deps.intervalMs ?? DEFAULT_INTERVAL_MS;

  const runCheck = async (): Promise<void> => {
    if (isRunningCheck) {
      return;
    }

    isRunningCheck = true;
    try {
      const allServers = await deps.listServers();
      const remoteServers = allServers.filter(
        (server) => server.enabled && isRemoteServer(server),
      );

      for (const server of remoteServers) {
        let isHealthy = false;
        try {
          isHealthy = await deps.checkHealth(server);
        } catch (error) {
          logger.warn(`[ServerMonitor] Health check threw for ${server.id}:`, error);
          isHealthy = false;
        }

        const previousHealth = lastHealthByServerId.get(server.id);

        if (previousHealth === undefined) {
          lastHealthByServerId.set(server.id, isHealthy);
          continue;
        }

        if (previousHealth === isHealthy) {
          continue;
        }

        lastHealthByServerId.set(server.id, isHealthy);
        const kind = isHealthy ? "up" : "down";

        let failover: FailoverCheckResult | undefined;
        const matchesBiohacking =
          deps.biohackingServerId !== undefined &&
          server.id === deps.biohackingServerId;

        if (matchesBiohacking && deps.runFailoverCheck) {
          try {
            failover = await deps.runFailoverCheck();
          } catch (error) {
            logger.error(`[ServerMonitor] Failover check threw for ${server.id}:`, error);
            failover = {
              success: false,
              output: error instanceof Error ? error.message : String(error),
            };
          }
        }

        try {
          await deps.notify({ kind, server, failover });
        } catch (error) {
          logger.error(`[ServerMonitor] Failed to send notification for ${server.id}:`, error);
        }
      }
    } finally {
      isRunningCheck = false;
    }
  };

  return {
    start: () => {
      if (timer !== null) {
        return;
      }
      timer = setInterval(() => {
        void runCheck();
      }, intervalMs);
      void runCheck();
      logger.info(`[ServerMonitor] Started remote server monitor with interval ${intervalMs}ms`);
    },
    stop: () => {
      if (timer === null) {
        return;
      }
      clearInterval(timer);
      timer = null;
    },
    runCheck,
  };
}
