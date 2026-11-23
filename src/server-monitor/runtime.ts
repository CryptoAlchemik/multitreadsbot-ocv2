import type { ServerConfig } from "../server/types.js";
import type { ServerAvailabilityRecord } from "../settings/manager.js";
import { logger } from "../utils/logger.js";
import type {
  FailoverCheckResult,
  ServerHealthTransitionKind,
  ServerMonitorRuntime,
  ServerMonitorRuntimeDeps,
} from "./types.js";

const DEFAULT_INTERVAL_MS = 60 * 1000;
const FIRST_REMINDER_INTERVAL_MS = 60 * 1000;
const MAX_REMINDER_INTERVAL_MS = 12 * 60 * 60 * 1000;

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

  const notifyTransition = async (
    server: ServerConfig,
    kind: ServerHealthTransitionKind,
  ): Promise<void> => {
    const now = (deps.now ?? Date.now)();
    let failover: FailoverCheckResult | undefined;
    if (server.id === deps.biohackingServerId && deps.runFailoverCheck) {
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

    await deps.notify({ kind, server, failover });
    if (kind === "up") {
      deps.clearAvailability?.(server.id);
      return;
    }
    if (!deps.setAvailability || deps.getAvailability?.(server.id)) {
      return;
    }

    deps.setAvailability({
      serverId: server.id,
      unavailableSince: new Date(now).toISOString(),
      lastError: "Health check failed",
      notificationTargets: [],
      nextNotificationAt: new Date(now + FIRST_REMINDER_INTERVAL_MS).toISOString(),
      notificationIntervalMs: FIRST_REMINDER_INTERVAL_MS,
      notificationsMuted: false,
    });
  };

  const notifyDownOrReminder = async (
    server: ServerConfig,
    previousHealth: boolean | undefined,
  ): Promise<void> => {
    const now = (deps.now ?? Date.now)();
    const record = deps.getAvailability?.(server.id);
    if (record?.notificationsMuted) {
      return;
    }

    const reminderDue =
      record?.nextNotificationAt !== undefined &&
      Date.parse(record.nextNotificationAt) <= now;
    const newOutage = record === undefined && previousHealth !== false;
    if (!newOutage && !reminderDue) {
      return;
    }

    const reminderDelay = record?.notificationIntervalMs ?? FIRST_REMINDER_INTERVAL_MS;
    const nextInterval = reminderDue
      ? Math.min(reminderDelay * 2, MAX_REMINDER_INTERVAL_MS)
      : reminderDelay;
    try {
      if (reminderDue) {
        await deps.notify({ kind: "down", server, reminder: true });
      } else {
        await notifyTransition(server, "down");
      }
      const nextRecord: ServerAvailabilityRecord = {
        serverId: server.id,
        unavailableSince: record?.unavailableSince ?? new Date(now).toISOString(),
        lastError: record?.lastError ?? "Health check failed",
        notificationTargets: record?.notificationTargets ?? [],
        nextNotificationAt: new Date(now + (reminderDue ? nextInterval : reminderDelay)).toISOString(),
        notificationIntervalMs: nextInterval,
        notificationsMuted: false,
      };
      deps.setAvailability?.(nextRecord);
    } catch (error) {
      logger.error(`[ServerMonitor] Failed to send notification for ${server.id}:`, error);
    }
  };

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
        }

        const previousHealth = lastHealthByServerId.get(server.id);
        lastHealthByServerId.set(server.id, isHealthy);

        if (isHealthy) {
          if (previousHealth === false || deps.getAvailability?.(server.id)) {
            try {
              await notifyTransition(server, "up");
            } catch (error) {
              logger.error(`[ServerMonitor] Failed to send notification for ${server.id}:`, error);
            }
          }
          continue;
        }

        await notifyDownOrReminder(server, previousHealth);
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
