import { promises as fs } from "fs";
import { getRuntimePaths } from "../runtime/paths.js";
import type { GoalProviderKind, ServerConfig, ServerGoalConfig, ServersConfigFile } from "./types.js";

const GOAL_PROVIDERS: readonly GoalProviderKind[] = ["off", "openchamber", "omo"];

const DEFAULT_STACK_SCRIPT =
  process.env.OPENCODE_STACK_SCRIPT ?? "/var/opt/opencode-telegram-group-topics-bot/opencode-stack.sh";

export interface LoadServerRegistryOptions {
  filePath?: string;
}

export class ServerRegistry {
  private readonly serversById: Map<string, ServerConfig>;

  constructor(
    private readonly servers: ServerConfig[],
    private readonly defaultServerId: string,
  ) {
    this.serversById = new Map(servers.map((server) => [server.id, server]));
  }

  getServers(): ServerConfig[] {
    return this.servers.map((server) => structuredClone(server));
  }

  getEnabledServers(): ServerConfig[] {
    return this.servers.filter((server) => server.enabled).map((server) => structuredClone(server));
  }

  getDefaultServer(): ServerConfig {
    return this.getServer(this.defaultServerId);
  }

  getServer(serverId: string): ServerConfig {
    const server = this.serversById.get(serverId);
    if (!server) {
      throw new Error(`Unknown server id: ${serverId}`);
    }

    return structuredClone(server);
  }

  hasServer(serverId: string): boolean {
    return this.serversById.has(serverId);
  }
}

function createLegacyDefaultServer(): ServerConfig {
  return {
    id: "default",
    name: "Default OpenCode",
    enabled: true,
    api: {
      url: process.env.OPENCODE_API_URL || "http://localhost:4096",
      username: process.env.OPENCODE_SERVER_USERNAME || "opencode",
      passwordEnv: process.env.OPENCODE_SERVER_PASSWORD ? "OPENCODE_SERVER_PASSWORD" : undefined,
    },
    management: {
      mode: "stack",
      stackScript: DEFAULT_STACK_SCRIPT,
      statusFormat: "json",
    },
    policy: {
      requiresConfirmation: false,
    },
  };
}

function assertServersConfig(value: unknown): asserts value is ServersConfigFile {
  if (typeof value !== "object" || value === null) {
    throw new Error("servers.json must contain an object");
  }

  if (!Array.isArray(Reflect.get(value, "servers"))) {
    throw new Error("servers.json must contain a servers array");
  }
}

function validateGoalConfig(serverId: string, goal: ServerGoalConfig): void {
  if (!GOAL_PROVIDERS.includes(goal.provider)) {
    throw new Error(
      `Server ${serverId} goal.provider must be one of: ${GOAL_PROVIDERS.join(", ")}`,
    );
  }

  if (goal.provider !== "openchamber") {
    return;
  }

  if (!goal.openchamber?.url || typeof goal.openchamber.url !== "string") {
    throw new Error(`Server ${serverId} goal.openchamber.url must be a non-empty string`);
  }

  if (
    goal.openchamber.passwordEnv !== undefined &&
    typeof goal.openchamber.passwordEnv !== "string"
  ) {
    throw new Error(`Server ${serverId} goal.openchamber.passwordEnv must be a string`);
  }
}

function validateServersConfig(configFile: ServersConfigFile): void {
  const seenIds = new Set<string>();

  for (const server of configFile.servers) {
    if (!server.id || typeof server.id !== "string") {
      throw new Error("Server id must be a non-empty string");
    }

    if (seenIds.has(server.id)) {
      throw new Error(`Duplicate server id: ${server.id}`);
    }
    seenIds.add(server.id);

    if (!server.name || typeof server.name !== "string") {
      throw new Error(`Server ${server.id} name must be a non-empty string`);
    }

    if (!server.api?.url || typeof server.api.url !== "string") {
      throw new Error(`Server ${server.id} api.url must be a non-empty string`);
    }

    if (!server.management?.mode) {
      throw new Error(`Server ${server.id} management.mode is required`);
    }

    if (
      server.management.mode === "stack" &&
      !server.management.stackScript &&
      !server.management.stackScriptEnv
    ) {
      throw new Error(`Server ${server.id} stack management requires stackScript or stackScriptEnv`);
    }

    if (server.goal) {
      validateGoalConfig(server.id, server.goal);
    }
  }

  if (configFile.defaultServerId && !seenIds.has(configFile.defaultServerId)) {
    throw new Error(`Default server id does not exist: ${configFile.defaultServerId}`);
  }
}

function resolveServerConfig(server: ServerConfig): ServerConfig {
  if (server.management.mode !== "stack") {
    return server;
  }

  const stackScript = server.management.stackScriptEnv
    ? process.env[server.management.stackScriptEnv]
    : server.management.stackScript;

  if (!stackScript) {
    throw new Error(
      `Server ${server.id} stack management env ${server.management.stackScriptEnv} is not set`,
    );
  }

  return {
    ...server,
    management: {
      ...server.management,
      stackScript,
    },
  };
}

export async function loadServerRegistry(
  options: LoadServerRegistryOptions = {},
): Promise<ServerRegistry> {
  const filePath = options.filePath ?? getRuntimePaths().serversFilePath;

  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf-8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      const legacyServer = createLegacyDefaultServer();
      return new ServerRegistry([legacyServer], legacyServer.id);
    }

    throw error;
  }

  const parsed: unknown = JSON.parse(raw);
  assertServersConfig(parsed);
  validateServersConfig(parsed);

  const defaultServerId = parsed.defaultServerId ?? parsed.servers[0]?.id;
  if (!defaultServerId) {
    throw new Error("At least one server must be configured");
  }

  return new ServerRegistry(parsed.servers.map(resolveServerConfig), defaultServerId);
}
