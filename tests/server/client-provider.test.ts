import { describe, expect, it, vi } from "vitest";
import type { ServerConfig } from "../../src/server/types.js";

const mocked = vi.hoisted(() => ({
  makeOpenCodeClient: vi.fn(),
}));

vi.mock("../../src/opencode/client.js", () => ({
  makeOpenCodeClient: mocked.makeOpenCodeClient,
}));

describe("server/client-provider", () => {
  it("reuses the factory client across provider instances for the same server", async () => {
    // Given: two providers that resolve the same server
    const server: ServerConfig = {
      id: "staging",
      name: "Staging",
      enabled: true,
      api: { url: "https://staging.example.com" },
      management: { mode: "external" },
    };
    const registry = { getServer: vi.fn(() => server) };
    const { OpenCodeClientProvider } = await import("../../src/server/client-provider.js");
    const firstProvider = new OpenCodeClientProvider({ registry: registry as never });
    const secondProvider = new OpenCodeClientProvider({ registry: registry as never });
    const client = { marker: "staging-client" };
    mocked.makeOpenCodeClient.mockReturnValue(client);

    // When: each provider resolves the server client
    const firstClient = firstProvider.getClient("staging");
    const secondClient = secondProvider.getClient("staging");

    // Then: both delegate to the URL-keyed client factory
    expect(firstClient).toBe(secondClient);
    expect(mocked.makeOpenCodeClient).toHaveBeenCalledWith("https://staging.example.com");
  });
});
