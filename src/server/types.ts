export type ServerStage = "dev" | "staging" | "prod" | "custom";

export interface ServerApiConfig {
  url: string;
  fallbackUrl?: string;
  tlsCaFile?: string;
  username?: string;
  passwordEnv?: string;
}

export type ServerManagementMode = "stack" | "external" | "systemd" | "command" | "tunnel";

export interface StackServerManagementConfig {
  mode: "stack";
  sshAlias?: string;
  stackScript?: string;
  restoreKitRoot?: string;
  stackScriptEnv?: string;
  statusFormat?: "json" | "text";
}

export interface ExternalServerManagementConfig {
  mode: "external";
}

export interface SystemdServerManagementConfig {
  mode: "systemd";
  sshAlias?: string;
  serviceName: string;
  scope?: "user" | "system";
}

export interface CommandServerManagementConfig {
  mode: "command";
  sshAlias?: string;
  startCommand?: string;
  stopCommand?: string;
  restartCommand?: string;
  statusCommand?: string;
}

export interface TunnelServerManagementConfig {
  mode: "tunnel";
  sshAlias: string;
  localPort: number;
  remoteHost: string;
  remotePort: number;
}

export type ServerManagementConfig =
  | StackServerManagementConfig
  | ExternalServerManagementConfig
  | SystemdServerManagementConfig
  | CommandServerManagementConfig
  | TunnelServerManagementConfig;

export interface ServerPolicyConfig {
  requiresConfirmation?: boolean;
  protectedActions?: Array<"prompt" | "start" | "stop" | "restart" | "commands" | "scheduledTask" | "service">;
}

export type GoalProviderKind = "off" | "openchamber" | "omo";

export interface ServerGoalOpenChamberConfig {
  url: string;
  passwordEnv?: string;
}

export interface ServerGoalConfig {
  provider: GoalProviderKind;
  openchamber?: ServerGoalOpenChamberConfig;
}

export interface ServerConfig {
  id: string;
  name: string;
  stage?: ServerStage | string;
  enabled: boolean;
  api: ServerApiConfig;
  management: ServerManagementConfig;
  policy?: ServerPolicyConfig;
  goal?: ServerGoalConfig;
}

export interface ServersConfigFile {
  defaultServerId?: string;
  servers: ServerConfig[];
}

export interface ServerStatusSummary {
  serverId: string;
  apiHealthy: boolean | null;
  managementHealthy: boolean | null;
  message?: string;
}
