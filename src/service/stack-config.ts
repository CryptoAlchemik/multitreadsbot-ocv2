import { promises as fs } from "node:fs";
import path from "node:path";

export interface StackServiceHealthSpec {
  readonly type: "http";
  readonly url: string;
  readonly authUsername?: string;
  readonly authEnv?: string;
}

export interface StackServiceSpec {
  readonly id: string;
  readonly name: string;
  readonly type: "shell" | "docker" | "systemd";
  readonly marker?: string;
  readonly dockerContainer?: string;
  readonly systemdService?: string;
  readonly health?: StackServiceHealthSpec;
  readonly versionCommand?: string;
}

export interface StackServicesConfig {
  readonly appName: string;
  readonly stateDir: string;
  readonly services: readonly StackServiceSpec[];
}

export interface LoadStackServicesConfigOptions {
  readonly filePath?: string;
}

type ShellConfig = Readonly<Record<string, string>>;

const APP_NAME = "opencode-stack";
const DEFAULT_STATE_DIR = "/run/opencode-stack";

function parseConfigValue(rawValue: string): string {
  const trimmed = rawValue.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\(["\\$`])/g, "$1");
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseShellConfig(rawConfig: string): ShellConfig {
  const entries: Array<readonly [string, string]> = [];
  for (const line of rawConfig.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) {
      continue;
    }
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(trimmed);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      entries.push([match[1], parseConfigValue(match[2])]);
    }
  }
  return Object.fromEntries(entries);
}

function isEnabled(config: ShellConfig, key: string, defaultValue: boolean): boolean {
  const value = config[key];
  if (value === undefined) {
    return defaultValue;
  }
  return value === "1" || value.toLowerCase() === "true";
}

function getDefaultConfigPath(): string {
  const configPath = process.env.OPENCODE_STACK_SERVICES_CONFIG;
  if (configPath) {
    return path.resolve(configPath);
  }

  const stackScript = process.env.OPENCODE_STACK_SCRIPT;
  return stackScript
    ? path.join(path.dirname(stackScript), "opencode-stack.services.conf")
    : "/var/opt/opencode-stack-scripts/opencode-stack.services.repo.conf";
}

function buildServiceSpecs(config: ShellConfig): readonly StackServiceSpec[] {
  const services: StackServiceSpec[] = [];
  const processIds = (config.STACK_PROCESS_SERVICES ?? "").replaceAll(",", " ").split(/\s+/).filter(Boolean);
  const systemdIds = (config.STACK_SYSTEMD_SERVICES ?? "").replaceAll(",", " ").split(/\s+/).filter(Boolean);
  const isGeneric = (id: string): boolean => processIds.includes(id) || systemdIds.includes(id);
  if (!isGeneric("opencode-server") && isEnabled(config, "OPENCODE_ENABLED", true)) {
    services.push({
      id: "opencode-server",
      name: "opencode-server",
      type: "shell",
      marker: `${APP_NAME}.opencode-server`,
      health: {
        type: "http",
        url: "http://127.0.0.1:4416/healthz",
        authUsername: "opencode",
        authEnv: "OPENCODE_SERVER_PASSWORD",
      },
      versionCommand: config.OPENCODE_VERSION_CMD,
    });
  }
  if (!isGeneric("telegram-bot") && isEnabled(config, "TELEGRAM_BOT_ENABLED", true)) {
    services.push({
      id: "telegram-bot",
      name: "telegram-bot",
      type: "shell",
      marker: `${APP_NAME}.telegram-bot`,
      versionCommand: config.TELEGRAM_BOT_VERSION_CMD,
    });
  }
  if (!isGeneric("openchamber") && isEnabled(config, "OPENCHAMBER_ENABLED", true)) {
    services.push({
      id: "openchamber",
      name: "openchamber",
      type: "shell",
      marker: `${APP_NAME}.openchamber`,
      health: {
        type: "http",
        url: `http://127.0.0.1:${config.OPENCHAMBER_PORT ?? "3010"}/health`,
      },
      versionCommand: config.OPENCHAMBER_VERSION_CMD,
    });
  }
  if (!isGeneric("agentmemory") && isEnabled(config, "AGENTMEMORY_ENABLED", false)) {
    services.push({
      id: "agentmemory",
      name: "agentmemory",
      type: "systemd",
      systemdService: config.AGENTMEMORY_SYSTEMD_SERVICE ?? "agentmemory.service",
      versionCommand: config.AGENTMEMORY_VERSION_CMD,
    });
  }
  if (!isGeneric("cli-proxy-api") && isEnabled(config, "CLI_PROXY_ENABLED", true)) {
    services.push({
      id: "cli-proxy-api",
      name: "cli-proxy-api",
      type: "docker",
      dockerContainer: config.CLI_PROXY_CONTAINER ?? "cli-proxy-api",
      health: {
        type: "http",
        url: config.CLI_PROXY_HEALTH_URL ?? "http://127.0.0.1:8317/healthz",
      },
      versionCommand: config.CLI_PROXY_VERSION_CMD,
    });
  }
  if (!isGeneric("opencode-rewind") && isEnabled(config, "REWIND_ENABLED", false)) {
    services.push({
      id: "opencode-rewind",
      name: "opencode-rewind",
      type: "shell",
      marker: config.REWIND_MARKER ?? `${APP_NAME}.opencode-rewind`,
      versionCommand: config.REWIND_VERSION_CMD,
    });
  }
  if (!isGeneric("cli-tg-bot") && isEnabled(config, "CLI_TG_ENABLED", false)) {
    services.push({
      id: "cli-tg-bot",
      name: "cli-tg-bot",
      type: "shell",
      marker: `${APP_NAME}.cli-tg-bot`,
      versionCommand: config.CLI_TG_VERSION_CMD,
    });
  }
  for (const id of processIds) {
    const prefix = id.toUpperCase().replaceAll("-", "_");
    if (isEnabled(config, `${prefix}_ENABLED`, false)) {
      services.push({
        id,
        name: config[`${prefix}_NAME`] ?? id,
        type: "shell",
        marker: config[`${prefix}_MARKER`] ?? `${APP_NAME}.${id}`,
        versionCommand: config[`${prefix}_VERSION_CMD`],
      });
    }
  }
  for (const id of systemdIds) {
    const prefix = id.toUpperCase().replaceAll("-", "_");
    if (isEnabled(config, `${prefix}_ENABLED`, true)) {
      services.push({
        id,
        name: config[`${prefix}_NAME`] ?? id,
        type: "systemd",
        systemdService: config[`${prefix}_UNIT`] ?? `${id}.service`,
        versionCommand: config[`${prefix}_VERSION_CMD`],
      });
    }
  }
  return services;
}

export async function loadStackServicesConfig(
  options: LoadStackServicesConfigOptions = {},
): Promise<StackServicesConfig> {
  const filePath = options.filePath ?? getDefaultConfigPath();
  let config: ShellConfig = {};
  try {
    config = parseShellConfig(await fs.readFile(filePath, "utf-8"));
  } catch (error) {
    if (!(error instanceof Error) || !Object.hasOwn(error, "code") || Reflect.get(error, "code") !== "ENOENT") {
      throw error;
    }
  }
  return {
    appName: APP_NAME,
    stateDir: process.env.OPENCODE_STACK_STATE_DIR ?? DEFAULT_STATE_DIR,
    services: buildServiceSpecs(config),
  };
}
