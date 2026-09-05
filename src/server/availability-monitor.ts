import type { ServerAvailabilityRecord } from "../settings/manager.js";
import { getServerAvailability, getUnavailableServerIds } from "../settings/manager.js";
import { logger } from "../utils/logger.js";
import { isRemoteStackServer, remoteServerAvailabilityManager } from "./availability.js";
import { loadServerRegistry } from "./registry.js";
import type { ServerConfig } from "./types.js";

const RECOVERY_INTERVAL_MS = 14_400_000;

interface ServerRegistryLike {
  getServers(): ServerConfig[];
}

interface RemoteServerAvailabilityMonitorDeps {
  readonly loadRegistry: () => Promise<ServerRegistryLike>;
  readonly getUnavailableServerIds: () => readonly string[];
  readonly getAvailability: (serverId: string) => ServerAvailabilityRecord | undefined;
  readonly probe: (server: ServerConfig) => Promise<boolean>;
  readonly sendRecovery: (server: ServerConfig, record: ServerAvailabilityRecord) => Promise<void>;
  readonly setInterval: (callback: () => void, delayMs: number) => ReturnType<typeof setInterval>;
  readonly clearInterval: (handle: ReturnType<typeof setInterval>) => void;
}

type RemoteServerAvailabilityRecoveryNotifier = (
  server: ServerConfig,
  record: ServerAvailabilityRecord,
) => Promise<void>;

let remoteServerAvailabilityRecoveryNotifier: RemoteServerAvailabilityRecoveryNotifier = async () => {};

export class RemoteServerAvailabilityMonitor {
  private interval: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly deps: RemoteServerAvailabilityMonitorDeps) {}

  start(): void {
    if (this.interval) {
      return;
    }
    this.interval = this.deps.setInterval(() => {
      void this.runOnce();
    }, RECOVERY_INTERVAL_MS);
  }

  stop(): void {
    if (!this.interval) {
      return;
    }
    this.deps.clearInterval(this.interval);
    this.interval = undefined;
  }

  async runOnce(): Promise<void> {
    const unavailableIds = new Set(this.deps.getUnavailableServerIds());
    if (unavailableIds.size === 0) {
      return;
    }

    const registry = await this.deps.loadRegistry();
    const candidates = registry
      .getServers()
      .filter((server) => server.enabled && isRemoteStackServer(server) && unavailableIds.has(server.id));

    for (const server of candidates) {
      const record = this.deps.getAvailability(server.id);
      if (!record) {
        continue;
      }
      try {
        if (await this.deps.probe(server)) {
          await this.deps.sendRecovery(server, record);
        }
      } catch (error) {
        logger.debug("[RemoteServerAvailabilityMonitor] Recovery probe failed", error);
      }
    }
  }
}

export const remoteServerAvailabilityMonitor = new RemoteServerAvailabilityMonitor({
  loadRegistry: loadServerRegistry,
  getUnavailableServerIds,
  getAvailability: getServerAvailability,
  probe: async (server) => await remoteServerAvailabilityManager.probe(server),
  sendRecovery: async (server, record) =>
    await remoteServerAvailabilityRecoveryNotifier(server, record),
  setInterval,
  clearInterval,
});

export function setRemoteServerAvailabilityRecoveryNotifier(
  notifier: RemoteServerAvailabilityRecoveryNotifier,
): void {
  remoteServerAvailabilityRecoveryNotifier = notifier;
}
