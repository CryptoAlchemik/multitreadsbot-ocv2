import type { ServerConfig } from "../server/types.js";

export type ServerHealthTransitionKind = "down" | "up";

export interface FailoverCheckResult {
  readonly success: boolean;
  readonly output: string;
}

export interface ServerHealthNotification {
  readonly kind: ServerHealthTransitionKind;
  readonly server: ServerConfig;
  readonly failover?: FailoverCheckResult;
}

export interface ServerMonitorRuntimeDeps {
  readonly listServers: () => Promise<readonly ServerConfig[]>;
  readonly checkHealth: (server: ServerConfig) => Promise<boolean>;
  readonly runFailoverCheck?: () => Promise<FailoverCheckResult>;
  readonly notify: (notification: ServerHealthNotification) => Promise<void> | void;
  readonly biohackingServerId?: string;
  readonly intervalMs?: number;
}

export interface ServerMonitorRuntime {
  readonly start: () => void;
  readonly stop: () => void;
  readonly runCheck: () => Promise<void>;
}
