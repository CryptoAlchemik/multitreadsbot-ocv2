import { OpenCode } from "@opencode/client";
import { createHash } from "node:crypto";
import { config } from "../config.js";

export type OpenCodeClientV2 = ReturnType<typeof OpenCode.make>;

const clientCache = new Map<string, OpenCodeClientV2>();

function getClientCacheKey(baseUrl: string, headers: RequestInit["headers"]): string {
  const normalizedHeaders = Array.from(new Headers(headers).entries()).sort(([left], [right]) =>
    left.localeCompare(right),
  );
  const headersHash = createHash("sha256").update(JSON.stringify(normalizedHeaders)).digest("hex");

  return `${baseUrl}\u0000${headersHash}`;
}

export interface MakeOpenCodeClientOptions {
  /** Distinguishes cached clients that use a custom fetch (for example a fallback URL). */
  readonly fetchKey?: string;
  readonly fetch?: typeof globalThis.fetch;
}

export function makeOpenCodeClient(
  baseUrl: string,
  headers?: RequestInit["headers"],
  options: MakeOpenCodeClientOptions = {},
): OpenCodeClientV2 {
  const baseCacheKey = getClientCacheKey(baseUrl, headers);
  const cacheKey = options.fetch
    ? `${baseCacheKey}\u0000${options.fetchKey ?? "custom"}`
    : baseCacheKey;
  const cachedClient = clientCache.get(cacheKey);
  if (cachedClient) {
    return cachedClient;
  }

  const client = OpenCode.make({
    baseUrl,
    ...(headers ? { headers } : {}),
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  clientCache.set(cacheKey, client);
  return client;
}

export const opencodeClient = makeOpenCodeClient(
  config.opencode.apiUrl,
  config.opencode.password
    ? {
        Authorization: `Basic ${Buffer.from(
          `${config.opencode.username}:${config.opencode.password}`,
        ).toString("base64")}`,
      }
    : undefined,
);
