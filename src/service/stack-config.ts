import { promises as fs } from "fs";
import { getRuntimePaths } from "../runtime/paths.js";

export interface StackServiceHealthSpec {
  type: "http";
  url: string;
  authUsername?: string;
  authEnv?: string;
}

export interface StackServiceSpec {
  id: string;
  name: string;
  enabled: boolean;
  type: "shell" | "docker";
  marker?: string;
  dockerContainer?: string;
  health?: StackServiceHealthSpec;
  disabledReason?: string;
}

export interface StackServicesConfig {
  appName: string;
  stateDir: string;
  services: StackServiceSpec[];
}

export interface LoadStackServicesConfigOptions {
  filePath?: string;
}

const APP_NAME = "opencode-stack";
const DEFAULT_STATE_DIR = "/run/opencode-stack";

export function getDefaultStackServicesConfig(): StackServicesConfig {
  return {
    appName: APP_NAME,
    stateDir: DEFAULT_STATE_DIR,
    services: [
      {
        id: "opencode-server",
        name: "opencode-server",
        enabled: true,
        type: "shell",
        marker: `${APP_NAME}.opencode-server`,
        health: {
          type: "http",
          url: "http://127.0.0.1:4416/healthz",
          authUsername: "opencode",
          authEnv: "OPENCODE_SERVER_PASSWORD",
        },
      },
      {
        id: "telegram-bot",
        name: "telegram-bot",
        enabled: true,
        type: "shell",
        marker: `${APP_NAME}.telegram-bot`,
      },
      {
        id: "telegram-bot-ocsingle",
        name: "telegram-bot-ocsingle",
        enabled: true,
        type: "shell",
        marker: `${APP_NAME}.telegram-bot-ocsingle`,
      },
      {
        id: "cli-proxy-api",
        name: "cli-proxy-api",
        enabled: true,
        type: "docker",
        dockerContainer: "cli-proxy-api",
        health: { type: "http", url: "http://127.0.0.1:8317/healthz" },
      },
      {
        id: "cli-tg-bot",
        name: "cli-tg-bot",
        enabled: false,
        type: "shell",
        marker: `${APP_NAME}.cli-tg-bot`,
        disabledReason: "external supervisor owns it",
      },
    ],
  };
}

function assertStackServicesConfig(value: unknown): asserts value is StackServicesConfig {
  if (typeof value !== "object" || value === null) {
    throw new Error("stack-services.json must contain an object");
  }

  if (!Array.isArray(Reflect.get(value, "services"))) {
    throw new Error("stack-services.json must contain a services array");
  }
}

export async function loadStackServicesConfig(
  options: LoadStackServicesConfigOptions = {},
): Promise<StackServicesConfig> {
  const filePath = options.filePath ?? getRuntimePaths().stackServicesFilePath;

  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf-8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return getDefaultStackServicesConfig();
    }

    throw error;
  }

  const parsed: unknown = JSON.parse(raw);
  assertStackServicesConfig(parsed);

  return {
    appName: parsed.appName || APP_NAME,
    stateDir: parsed.stateDir || DEFAULT_STATE_DIR,
    services: parsed.services,
  };
}
