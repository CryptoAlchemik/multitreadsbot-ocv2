import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerConfig } from "../../src/server/types.js";

describe("server/client-provider", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("creates and caches clients by server id", async () => {
    const createClient = vi.fn((options: unknown) => ({ options }));
    const server: ServerConfig = {
      id: "staging",
      name: "Staging",
      enabled: true,
      api: { url: "https://staging.example.com" },
      management: { mode: "external" },
    };
    const registry = { getServer: vi.fn(() => server) };
    const { OpenCodeClientProvider } = await import("../../src/server/client-provider.js");
    const provider = new OpenCodeClientProvider({ registry: registry as never, createClient });

    expect(provider.getClient("staging")).toBe(provider.getClient("staging"));
    expect(createClient).toHaveBeenCalledTimes(1);
  });

  it("adds Basic auth from password env", async () => {
    vi.stubEnv("OPENCODE_STAGING_PASSWORD", "secret");
    const createClient = vi.fn((options: unknown) => ({ options }));
    const server: ServerConfig = {
      id: "staging",
      name: "Staging",
      enabled: true,
      api: {
        url: "https://staging.example.com",
        username: "opencode",
        passwordEnv: "OPENCODE_STAGING_PASSWORD",
      },
      management: { mode: "external" },
    };
    const registry = { getServer: vi.fn(() => server) };
    const { OpenCodeClientProvider } = await import("../../src/server/client-provider.js");
    const provider = new OpenCodeClientProvider({ registry: registry as never, createClient });

    provider.getClient("staging");

    expect(createClient).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: "https://staging.example.com",
        headers: { Authorization: `Basic ${Buffer.from("opencode:secret").toString("base64")}` },
      }),
    );
  });
});
