import { makeOpenCodeClient } from "../opencode/client.js";
import type { OpenCodeClientV2 } from "../opencode/client.js";
import type { ServerRegistry } from "./registry.js";
import type { ServerConfig } from "./types.js";

export interface OpenCodeClientProviderDeps {
  readonly registry: ServerRegistry;
}

function getAuthorizationHeaders(server: ServerConfig): Record<string, string> | undefined {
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

function createFallbackFetch(server: ServerConfig): typeof fetch | undefined {
  if (!server.api.fallbackUrl) {
    return undefined;
  }

  const primaryOrigin = new URL(server.api.url).origin;
  const fallbackOrigin = new URL(server.api.fallbackUrl).origin;

  return async (input, init) => {
    try {
      return await fetch(input, init);
    } catch (error) {
      const primaryUrl =
        typeof input === "string" || input instanceof URL ? new URL(input) : new URL(input.url);
      if (primaryUrl.origin !== primaryOrigin) {
        throw error;
      }
      const fallbackUrl = new URL(`${primaryUrl.pathname}${primaryUrl.search}`, fallbackOrigin);
      return await fetch(fallbackUrl, init);
    }
  };
}

export class OpenCodeClientProvider {
  constructor(private readonly deps: OpenCodeClientProviderDeps) {}

  getClient(serverId: string): OpenCodeClientV2 {
    return this.getClientForServer(this.deps.registry.getServer(serverId));
  }

  getClientForServer(server: ServerConfig): OpenCodeClientV2 {
    const fallbackFetch = createFallbackFetch(server);
    if (!fallbackFetch) {
      return makeOpenCodeClient(server.api.url, getAuthorizationHeaders(server));
    }

    return makeOpenCodeClient(server.api.url, getAuthorizationHeaders(server), {
      fetch: fallbackFetch,
      fetchKey: `fallback:${server.api.fallbackUrl}`,
    });
  }
}
