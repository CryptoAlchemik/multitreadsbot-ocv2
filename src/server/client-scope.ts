import type { OpenCodeClientV2 } from "../opencode/client.js";
import { OpenCodeClientProvider } from "./client-provider.js";
import { loadServerRegistry } from "./registry.js";
import { resolveCurrentServerId } from "./scope.js";
import type { ServerConfig } from "./types.js";

export type OpenCodeClient = OpenCodeClientV2;

export interface ScopedOpenCodeClient {
  serverId: string;
  server: ServerConfig;
  client: OpenCodeClient;
}

export async function getClientForServer(serverId: string): Promise<ScopedOpenCodeClient> {
  const registry = await loadServerRegistry();
  const server = registry.getServer(serverId);
  const client = new OpenCodeClientProvider({ registry }).getClientForServer(server);

  return { serverId, server, client };
}

export async function getClientForScope(scopeKey: string): Promise<ScopedOpenCodeClient> {
  const registry = await loadServerRegistry();
  const serverId = await resolveCurrentServerId(scopeKey, registry);
  const server = registry.getServer(serverId);
  const client = new OpenCodeClientProvider({ registry }).getClientForServer(server);

  return { serverId, server, client };
}

export const getOpenCodeClientForScope = getClientForScope;
