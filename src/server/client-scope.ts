import { opencodeClient } from "../opencode/client.js";
import { OpenCodeClientProvider } from "./client-provider.js";
import { loadServerRegistry } from "./registry.js";
import { getCurrentServerId } from "./scope.js";
import type { ServerConfig } from "./types.js";

type OpenCodeClient = typeof opencodeClient;

export interface ScopedOpenCodeClient {
  serverId: string;
  server: ServerConfig;
  client: OpenCodeClient;
}

export async function getClientForServer(serverId: string): Promise<ScopedOpenCodeClient> {
  const registry = await loadServerRegistry();
  const server = registry.getServer(serverId);
  const client =
    serverId === "default"
      ? opencodeClient
      : new OpenCodeClientProvider({ registry }).getClient(serverId);

  return { serverId, server, client };
}

export async function getClientForScope(scopeKey: string): Promise<ScopedOpenCodeClient> {
  return getClientForServer(getCurrentServerId(scopeKey));
}

export const getOpenCodeClientForScope = getClientForScope;
