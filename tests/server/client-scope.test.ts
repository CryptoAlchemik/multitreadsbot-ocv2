import { describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  getCurrentServerId: vi.fn(),
  resolveCurrentServerId: vi.fn(),
  getServer: vi.fn(),
  makeOpenCodeClient: vi.fn(),
}));

vi.mock("../../src/server/scope.js", () => ({
  getCurrentServerId: mocked.getCurrentServerId,
  resolveCurrentServerId: mocked.resolveCurrentServerId,
}));

vi.mock("../../src/server/registry.js", () => ({
  loadServerRegistry: vi.fn(async () => ({ getServer: mocked.getServer })),
}));

vi.mock("../../src/server/client-provider.js", () => ({
  OpenCodeClientProvider: vi.fn(() => ({ getClientForServer: mocked.makeOpenCodeClient })),
}));

describe("server/client-scope", () => {
  it("returns default client for default scope server", async () => {
    mocked.getCurrentServerId.mockReturnValue("default");
    mocked.resolveCurrentServerId.mockResolvedValue("default");
    mocked.getServer.mockReturnValue({
      id: "default",
      name: "Local",
      api: { url: "http://localhost:4096" },
    });
    mocked.makeOpenCodeClient.mockReturnValue({ marker: "default-client" });
    const { getOpenCodeClientForScope } = await import("../../src/server/client-scope.js");

    const result = await getOpenCodeClientForScope("chat:-100");

    expect(result.serverId).toBe("default");
    expect(result.client).toMatchObject({ marker: "default-client" });
    expect(mocked.makeOpenCodeClient).toHaveBeenCalledWith(
      expect.objectContaining({ api: { url: "http://localhost:4096" } }),
    );
  });

  it("returns provider client for selected non-default scope server", async () => {
    const scopedClient = { marker: "staging-client" };
    mocked.getCurrentServerId.mockReturnValue("staging");
    mocked.resolveCurrentServerId.mockResolvedValue("staging");
    mocked.getServer.mockReturnValue({
      id: "staging",
      name: "Staging",
      api: { url: "https://staging.example.com" },
    });
    mocked.makeOpenCodeClient.mockReturnValue(scopedClient);
    const { getOpenCodeClientForScope } = await import("../../src/server/client-scope.js");

    const result = await getOpenCodeClientForScope("chat:-100");

    expect(result.serverId).toBe("staging");
    expect(result.client).toBe(scopedClient);
    expect(mocked.makeOpenCodeClient).toHaveBeenCalledWith(
      expect.objectContaining({ api: { url: "https://staging.example.com" } }),
    );
  });
});
