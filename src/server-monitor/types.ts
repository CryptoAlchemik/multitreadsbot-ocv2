import type { ServerConfig } from "../server/types.js";
import type { ServerAvailabilityRecord } from "../settings/manager.js";

export type ServerHealthTransitionKind = "down" | "up";

export interface FailoverCheckResult {
  readonly success: boolean;
  readonly output: string;
}

export interface ServerHealthNotification {
  readonly kind: ServerHealthTransitionKind;
  readonly server: ServerConfig;
  readonly failover?: FailoverCheckResult;
  readonly reminder?: boolean;
}

export interface ServerMonitorRuntimeDeps {
  readonly listServers: () => Promise<readonly ServerConfig[]>;
  readonly checkHealth: (server: ServerConfig) => Promise<boolean>;
  readonly runFailoverCheck?: () => Promise<FailoverCheckResult>;
  readonly notify: (notification: ServerHealthNotification) => Promise<void> | void;
  readonly biohackingServerId?: string;
  readonly intervalMs?: number;
  readonly now?: () => number;
  readonly getAvailability?: (serverId: string) => ServerAvailabilityRecord | undefined;
  readonly setAvailability?: (record: ServerAvailabilityRecord) => void;
  readonly clearAvailability?: (serverId: string) => void;
}

export interface ServerMonitorRuntime {
  readonly start: () => void;
  readonly stop: () => void;
  readonly runCheck: () => Promise<void>;
}
