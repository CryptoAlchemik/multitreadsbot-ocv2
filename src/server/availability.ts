import {
  clearServerUnavailable,
  getServerAvailability,
  setServerUnavailable,
  type ServerAvailabilityRecord,
} from "../settings/manager.js";
import {
  serverManagementManager,
  type ServerManagementResult,
  type ServerServiceAction,
  type ServerStackAction,
} from "./management.js";
import type { ServerConfig } from "./types.js";

const RETRY_DELAYS_MS = [60_000, 120_000, 240_000, 480_000] as const;

export interface ServerAvailabilityOrigin {
  readonly chatId: number;
  readonly threadId: number | null;
}

type RemoteServerAvailabilityNotifier = (
  server: ServerConfig,
  target: ServerAvailabilityOrigin,
) => Promise<void>;

export type ServerAvailabilityResult =
  | { readonly kind: "success"; readonly result: ServerManagementResult }
  | { readonly kind: "unavailable"; readonly record: ServerAvailabilityRecord };

interface RemoteServerAvailabilityManagerDeps {
  readonly run: (server: ServerConfig, action: ServerStackAction) => Promise<ServerManagementResult>;
  readonly runService: (
    server: ServerConfig,
    action: ServerServiceAction,
    serviceName: string,
  ) => Promise<ServerManagementResult>;
  readonly sleep: (delayMs: number) => Promise<void>;
  readonly now: () => Date;
  readonly getAvailability: (serverId: string) => ServerAvailabilityRecord | undefined;
  readonly setUnavailable: (record: ServerAvailabilityRecord) => void;
  readonly clearUnavailable: (serverId: string) => void;
  readonly notifyUnavailable: (server: ServerConfig, target: ServerAvailabilityOrigin) => Promise<void>;
}

export function isRemoteStackServer(server: ServerConfig): boolean {
  return server.management.mode === "stack" && Boolean(server.management.sshAlias);
}

export function getRemoteServerAlias(server: ServerConfig): string {
  return server.management.mode === "stack" ? server.management.sshAlias ?? server.id : server.id;
}

function createRecord(
  server: ServerConfig,
  result: ServerManagementResult,
  origin: ServerAvailabilityOrigin,
  now: Date,
): ServerAvailabilityRecord {
  return {
    serverId: server.id,
    unavailableSince: now.toISOString(),
    lastError: (result.error ?? "Unknown SSH error").slice(0, 500),
    notificationTargets: [{ chatId: origin.chatId, threadId: origin.chatId < 0 ? null : origin.threadId }],
  };
}

function hasNotificationTarget(
  targets: readonly ServerAvailabilityRecord["notificationTargets"][number][],
  origin: ServerAvailabilityOrigin,
): boolean {
  const targetThreadId = origin.chatId < 0 ? null : origin.threadId;
  return targets.some(
    (target) => target.chatId === origin.chatId && target.threadId === targetThreadId,
  );
}

export class RemoteServerAvailabilityManager {
  private readonly operations = new Map<string, Promise<ServerAvailabilityResult>>();

  constructor(private readonly deps: RemoteServerAvailabilityManagerDeps) {}

  async run(
    server: ServerConfig,
    action: ServerStackAction,
    origin: ServerAvailabilityOrigin,
  ): Promise<ServerAvailabilityResult> {
    return await this.execute(server, origin, async () => await this.deps.run(server, action));
  }

  async runService(
    server: ServerConfig,
    action: ServerServiceAction,
    serviceName: string,
    origin: ServerAvailabilityOrigin,
  ): Promise<ServerAvailabilityResult> {
    return await this.execute(
      server,
      origin,
      async () => await this.deps.runService(server, action, serviceName),
    );
  }

  async probe(server: ServerConfig): Promise<boolean> {
    if (!isRemoteStackServer(server) || !this.deps.getAvailability(server.id)) {
      return false;
    }

    const result = await this.deps.run(server, "status");
    if (!result.success) {
      return false;
    }

    this.deps.clearUnavailable(server.id);
    return true;
  }

  private async execute(
    server: ServerConfig,
    origin: ServerAvailabilityOrigin,
    operation: () => Promise<ServerManagementResult>,
  ): Promise<ServerAvailabilityResult> {
    if (!isRemoteStackServer(server)) {
      return { kind: "success", result: await operation() };
    }

    const unavailable = this.deps.getAvailability(server.id);
    if (unavailable) {
      if (!hasNotificationTarget(unavailable.notificationTargets, origin)) {
        const updated = {
          ...unavailable,
          notificationTargets: [
            ...unavailable.notificationTargets,
            { chatId: origin.chatId, threadId: origin.chatId < 0 ? null : origin.threadId },
          ],
        };
        this.deps.setUnavailable(updated);
        await this.deps.notifyUnavailable(server, origin);
        return { kind: "unavailable", record: updated };
      }
      return { kind: "unavailable", record: unavailable };
    }

    const active = this.operations.get(server.id);
    if (active) {
      return await active;
    }

    const pending = this.retry(server, origin, operation);
    this.operations.set(server.id, pending);
    try {
      return await pending;
    } finally {
      this.operations.delete(server.id);
    }
  }

  private async retry(
    server: ServerConfig,
    origin: ServerAvailabilityOrigin,
    operation: () => Promise<ServerManagementResult>,
  ): Promise<ServerAvailabilityResult> {
    let result = await operation();
    for (const delayMs of RETRY_DELAYS_MS) {
      if (result.success) {
        return { kind: "success", result };
      }
      await this.deps.sleep(delayMs);
      result = await operation();
    }

    if (result.success) {
      return { kind: "success", result };
    }

    const record = createRecord(server, result, origin, this.deps.now());
    this.deps.setUnavailable(record);
    await this.deps.notifyUnavailable(server, origin);
    return { kind: "unavailable", record };
  }
}

let remoteServerAvailabilityNotifier: RemoteServerAvailabilityNotifier = async () => {};

export const remoteServerAvailabilityManager = new RemoteServerAvailabilityManager({
  run: async (server, action) => await serverManagementManager.run(server, action),
  runService: async (server, action, serviceName) =>
    await serverManagementManager.runService(server, action, serviceName),
  sleep: async (delayMs) => await new Promise((resolve) => setTimeout(resolve, delayMs)),
  now: () => new Date(),
  getAvailability: getServerAvailability,
  setUnavailable: setServerUnavailable,
  clearUnavailable: clearServerUnavailable,
  notifyUnavailable: async (server, target) =>
    await remoteServerAvailabilityNotifier(server, target),
});

export function setRemoteServerAvailabilityNotifier(
  notifier: RemoteServerAvailabilityNotifier,
): void {
  remoteServerAvailabilityNotifier = notifier;
}
