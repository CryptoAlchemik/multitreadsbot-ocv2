import { OpenCode } from "@opencode/client";

export type OpenCodeClientV2 = ReturnType<typeof OpenCode.make>;

const clientCache = new Map<string, OpenCodeClientV2>();

export function makeOpenCodeClient(baseUrl: string): OpenCodeClientV2 {
  const cachedClient = clientCache.get(baseUrl);
  if (cachedClient) {
    return cachedClient;
  }

  const client = OpenCode.make({ baseUrl });
  clientCache.set(baseUrl, client);
  return client;
}
