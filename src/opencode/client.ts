import { OpenCode } from "@opencode/client";
import { createHash } from "node:crypto";

export type OpenCodeClientV2 = ReturnType<typeof OpenCode.make>;

const clientCache = new Map<string, OpenCodeClientV2>();

function getClientCacheKey(baseUrl: string, headers: RequestInit["headers"]): string {
  const normalizedHeaders = Array.from(new Headers(headers).entries()).sort(([left], [right]) =>
    left.localeCompare(right),
  );
  const headersHash = createHash("sha256").update(JSON.stringify(normalizedHeaders)).digest("hex");

  return `${baseUrl}\u0000${headersHash}`;
}

export function makeOpenCodeClient(baseUrl: string, headers?: RequestInit["headers"]): OpenCodeClientV2 {
  const cacheKey = getClientCacheKey(baseUrl, headers);
  const cachedClient = clientCache.get(cacheKey);
  if (cachedClient) {
    return cachedClient;
  }

  const client = OpenCode.make(headers ? { baseUrl, headers } : { baseUrl });
  clientCache.set(cacheKey, client);
  return client;
}
