import { describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  getCurrentServerId: vi.fn(),
  resolveCurrentServerId: vi.fn(),
  getServer: vi.fn(),
  getClient: vi.fn(),
}));

vi.mock("../../src/server/scope.js", () => ({
  getCurrentServerId: mocked.getCurrentServerId,
  resolveCurrentServerId: mocked.resolveCurrentServerId,
}));

vi.mock("../../src/server/registry.js", () => ({
  loadServerRegistry: vi.fn(async () => ({ getServer: mocked.getServer })),
}));

vi.mock("../../src/server/client-provider.js", () => ({
  OpenCodeClientProvider: vi.fn(() => ({ getClient: mocked.getClient })),
}));

vi.mock("../../src/opencode/client.js", () => ({
  opencodeClient: { marker: "default-client" },
}));

describe("server/client-scope", () => {
  it("returns default client for default scope server", async () => {
    mocked.getCurrentServerId.mockReturnValue("default");
    mocked.resolveCurrentServerId.mockResolvedValue("default");
    mocked.getServer.mockReturnValue({ id: "default", name: "Local" });
    const { getOpenCodeClientForScope } = await import("../../src/server/client-scope.js");

    const result = await getOpenCodeClientForScope("chat:-100");

    expect(result.serverId).toBe("default");
    expect(result.client).toMatchObject({ marker: "default-client" });
    expect(mocked.getClient).not.toHaveBeenCalled();
  });

  it("returns provider client for selected non-default scope server", async () => {
    const scopedClient = { marker: "staging-client" };
    mocked.getCurrentServerId.mockReturnValue("staging");
    mocked.resolveCurrentServerId.mockResolvedValue("staging");
    mocked.getServer.mockReturnValue({ id: "staging", name: "Staging" });
    mocked.getClient.mockReturnValue(scopedClient);
    const { getOpenCodeClientForScope } = await import("../../src/server/client-scope.js");

    const result = await getOpenCodeClientForScope("chat:-100");

    expect(result.serverId).toBe("staging");
    expect(result.client).toBe(scopedClient);
    expect(mocked.getClient).toHaveBeenCalledWith("staging");
  });
});
