import { createOpencodeClient } from "@opencode-ai/sdk/v2";
import type { ServerRegistry } from "./registry.js";
import type { ServerConfig } from "./types.js";

type CreateClient = typeof createOpencodeClient;
type OpenCodeClient = ReturnType<CreateClient>;

export interface OpenCodeClientProviderDeps {
  registry: ServerRegistry;
  createClient?: CreateClient;
}

function getAuthHeader(server: ServerConfig): Record<string, string> | undefined {
  if (!server.api.passwordEnv) {
    return undefined;
  }

  const password = process.env[server.api.passwordEnv];
  if (!password) {
    return undefined;
  }

  const username = server.api.username || "opencode";
  return { Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}` };
}

export class OpenCodeClientProvider {
  private readonly clients = new Map<string, OpenCodeClient>();
  private readonly createClient: CreateClient;

  constructor(private readonly deps: OpenCodeClientProviderDeps) {
    this.createClient = deps.createClient ?? createOpencodeClient;
  }

  getClient(serverId: string): OpenCodeClient {
    const cached = this.clients.get(serverId);
    if (cached) {
      return cached;
    }

    const client = this.getClientForServer(this.deps.registry.getServer(serverId));
    this.clients.set(serverId, client);
    return client;
  }

  getClientForServer(server: ServerConfig): OpenCodeClient {
    return this.createClient({
      baseUrl: server.api.url,
      headers: getAuthHeader(server),
    });
  }
}
