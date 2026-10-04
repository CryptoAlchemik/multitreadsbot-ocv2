import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerConfig } from "../../src/server/types.js";

const mocked = vi.hoisted(() => ({
  makeOpenCodeClient: vi.fn(),
}));

vi.mock("../../src/opencode/client.js", () => ({
  makeOpenCodeClient: mocked.makeOpenCodeClient,
}));

describe("server/client-provider", () => {
  afterEach(() => {
    mocked.makeOpenCodeClient.mockReset();
    vi.unstubAllEnvs();
  });

  it("uses a custom username with the password environment variable", async () => {
    // Given: a server with a custom Basic-auth username and configured password
    const server: ServerConfig = {
      id: "staging",
      name: "Staging",
      enabled: true,
      api: {
        url: "https://staging.example.com",
        username: "deploy",
        passwordEnv: "OPENCODE_STAGING_PASSWORD",
      },
      management: { mode: "external" },
    };
    const registry = { getServer: vi.fn(() => server) };
    const { OpenCodeClientProvider } = await import("../../src/server/client-provider.js");
    const provider = new OpenCodeClientProvider({ registry: registry as never });
    vi.stubEnv("OPENCODE_STAGING_PASSWORD", "secret");

    // When: the provider resolves the server client
    provider.getClient("staging");

    // Then: it supplies a V2-compatible Basic authorization header
    expect(mocked.makeOpenCodeClient).toHaveBeenCalledWith("https://staging.example.com", {
      Authorization: `Basic ${Buffer.from("deploy:secret").toString("base64")}`,
    });
  });

  it("defaults the Basic-auth username to opencode", async () => {
    // Given: a server that omits its username but configures a password
    const server: ServerConfig = {
      id: "staging",
      name: "Staging",
      enabled: true,
      api: { url: "https://staging.example.com", passwordEnv: "OPENCODE_STAGING_PASSWORD" },
      management: { mode: "external" },
    };
    const registry = { getServer: vi.fn(() => server) };
    const { OpenCodeClientProvider } = await import("../../src/server/client-provider.js");
    const provider = new OpenCodeClientProvider({ registry: registry as never });
    vi.stubEnv("OPENCODE_STAGING_PASSWORD", "secret");

    // When: the provider resolves the server client
    provider.getClient("staging");

    // Then: it uses the legacy default username
    expect(mocked.makeOpenCodeClient).toHaveBeenCalledWith("https://staging.example.com", {
      Authorization: `Basic ${Buffer.from("opencode:secret").toString("base64")}`,
    });
  });

  it("omits authorization when no password is configured", async () => {
    // Given: a server without a password environment variable
    const server: ServerConfig = {
      id: "staging",
      name: "Staging",
      enabled: true,
      api: { url: "https://staging.example.com" },
      management: { mode: "external" },
    };
    const registry = { getServer: vi.fn(() => server) };
    const { OpenCodeClientProvider } = await import("../../src/server/client-provider.js");
    const provider = new OpenCodeClientProvider({ registry: registry as never });

    // When: the provider resolves the server client
    provider.getClient("staging");

    // Then: it passes no authorization context to the factory
    expect(mocked.makeOpenCodeClient).toHaveBeenCalledWith("https://staging.example.com", undefined);
  });
});
