import { makeOpenCodeClient } from "../opencode/client.js";
import type { OpenCodeClientV2 } from "../opencode/client.js";
import { logger } from "../utils/logger.js";
import type { ServerRegistry } from "./registry.js";
import type { ServerConfig } from "./types.js";

export interface OpenCodeClientProviderDeps {
  readonly registry: ServerRegistry;
}

const serverIdsWithEmptyPassword = new Set<string>();

function getAuthorizationHeaders(server: ServerConfig): Record<string, string> | undefined {
  if (!server.api.passwordEnv) {
    return undefined;
  }

  const password = process.env[server.api.passwordEnv];
  if (!password) {
    if (!serverIdsWithEmptyPassword.has(server.id)) {
      serverIdsWithEmptyPassword.add(server.id);
      logger.warn(
        "[ServerClient] Password env var is empty or unset; requests will be unauthenticated",
        { serverId: server.id, passwordEnv: server.api.passwordEnv },
      );
    }
    return undefined;
  }

  const username = server.api.username || "opencode";
  return { Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}` };
}

const CONNECT_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "EAI_AGAIN",
]);

function getErrorCode(value: unknown): unknown {
  return typeof value === "object" && value !== null && "code" in value ? value.code : undefined;
}

// Only connect-phase failures are replayed, so a request that may have reached the server (e.g. POST session.prompt) is never sent twice.
// Private CAs for fallbackUrl must be supplied via NODE_EXTRA_CA_CERTS; api.tlsCaFile is not read.
function isConnectError(error: unknown): boolean {
  const cause = typeof error === "object" && error !== null && "cause" in error ? error.cause : undefined;
  const codes = [getErrorCode(error), getErrorCode(cause)];
  return codes.some((code) => typeof code === "string" && CONNECT_ERROR_CODES.has(code));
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
      if (!isConnectError(error) || primaryUrl.origin !== primaryOrigin) {
        throw error;
      }
      logger.debug("[ServerClient] Primary connect failed; retrying on fallback origin", {
        serverId: server.id,
        path: primaryUrl.pathname,
      });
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
