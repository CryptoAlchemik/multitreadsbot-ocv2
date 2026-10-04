import { makeOpenCodeClient } from "../opencode/client.js";
import type { OpenCodeClientV2 } from "../opencode/client.js";
import type { ServerRegistry } from "./registry.js";
import type { ServerConfig } from "./types.js";

export interface OpenCodeClientProviderDeps {
  readonly registry: ServerRegistry;
}

export class OpenCodeClientProvider {
  constructor(private readonly deps: OpenCodeClientProviderDeps) {}

  getClient(serverId: string): OpenCodeClientV2 {
    return this.getClientForServer(this.deps.registry.getServer(serverId));
  }

  getClientForServer(server: ServerConfig): OpenCodeClientV2 {
    return makeOpenCodeClient(server.api.url);
  }
}
