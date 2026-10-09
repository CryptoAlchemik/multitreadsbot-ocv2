import type { ServerConfig } from "../types.js";

export type ServerIp = string & { readonly __brand: "ServerIp" };

export type ServerOnboardingFailureStage =
  | "invalid_input"
  | "ssh_key_missing"
  | "ssh_connection_failed"
  | "restore_failed"
  | "remote_stack_failed"
  | "config_write_failed";

export interface ServerOnboardingDefaultsInput {
  readonly ip: ServerIp | string;
  readonly alias?: string;
  readonly serverId?: string;
  readonly serverName?: string;
  readonly localPort?: number;
}

export interface ServerOnboardingDefaults {
  readonly ip: ServerIp;
  readonly serverId: string;
  readonly serverName: string;
  readonly sshAlias: string;
  readonly apiUrl: string;
  readonly fallbackUrl: string;
  readonly localPort: number;
  readonly passwordEnv: string;
  readonly stackScript: string;
}

export interface AddServerRequest {
  readonly ip?: string;
  readonly alias?: string;
  readonly sshKeyPath?: string;
  readonly serverId?: string;
  readonly serverName?: string;
  readonly dryRun?: boolean;
  readonly allowUpdate?: boolean;
  readonly remoteBotMode?: RemoteBotMode;
  readonly remoteBotTokenEnv?: string;
  readonly restoreSelectionPath?: string;
  readonly useGit?: boolean;
}

export type RemoteBotMode = "disable" | "keep" | "new-token";

export type ServerOnboardingProgressStage =
  | "ssh_alias"
  | "ssh_probe"
  | "restore"
  | "remote_bot:disable"
  | "remote_bot:keep"
  | "remote_bot:new-token"
  | "remote_stack"
  | "config";

export interface ServerOnboardingProgressEvent {
  readonly stage: ServerOnboardingProgressStage;
  readonly message: string;
}

export interface AddServerSuccess {
  readonly success: true;
  readonly server: ServerConfig;
  readonly passwordEnv: string;
  readonly dryRun: boolean;
}

export interface AddServerFailure {
  readonly success: false;
  readonly stage: ServerOnboardingFailureStage;
  readonly error: string;
}

export type AddServerResult = AddServerSuccess | AddServerFailure;
