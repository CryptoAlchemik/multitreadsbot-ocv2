import { promises as fs } from "node:fs";
import type { ServerConfig, ServersConfigFile } from "../types.js";

export interface UpsertServerConfigOptions {
  readonly filePath: string;
  readonly server: ServerConfig;
  readonly allowUpdate?: boolean;
}

export interface DisableServerBySshAliasOptions {
  readonly filePath: string;
  readonly alias: string;
}

async function readServersConfig(filePath: string): Promise<ServersConfigFile> {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf-8")) as ServersConfigFile;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return { servers: [] };
    }
    throw error;
  }
}

export async function upsertServerConfig(options: UpsertServerConfigOptions): Promise<void> {
  const config = await readServersConfig(options.filePath);
  const index = config.servers.findIndex((server) => server.id === options.server.id);

  if (index >= 0 && options.allowUpdate !== true) {
    throw new Error(`Server ${options.server.id} already exists`);
  }

  const servers = [...config.servers];
  if (index >= 0) {
    servers[index] = options.server;
  } else {
    servers.push(options.server);
  }

  const nextConfig: ServersConfigFile = {
    defaultServerId: config.defaultServerId ?? servers[0]?.id,
    servers,
  };

  await fs.writeFile(options.filePath, `${JSON.stringify(nextConfig, null, 2)}\n`, "utf-8");
}

export async function disableServerBySshAlias(
  options: DisableServerBySshAliasOptions,
): Promise<ServerConfig> {
  const config = await readServersConfig(options.filePath);
  const index = config.servers.findIndex(
    (server) =>
      server.management.mode === "stack" && server.management.sshAlias === options.alias,
  );
  if (index < 0) {
    throw new Error(`Remote server alias ${options.alias} was not found`);
  }

  const server = config.servers[index];
  if (!server) {
    throw new Error(`Remote server alias ${options.alias} was not found`);
  }
  if (!server.enabled) {
    throw new Error(`Remote server alias ${options.alias} is already disabled`);
  }

  const disabledServer: ServerConfig = { ...server, enabled: false };
  const servers = [...config.servers];
  servers[index] = disabledServer;
  await fs.writeFile(
    options.filePath,
    `${JSON.stringify({ ...config, servers }, null, 2)}\n`,
    "utf-8",
  );
  return disabledServer;
}
