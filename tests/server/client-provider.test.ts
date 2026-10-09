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

  it("warns once and omits authorization when the password env var is empty", async () => {
    // Given: a server whose password env var is set but empty
    const server: ServerConfig = {
      id: "empty-pass",
      name: "Empty",
      enabled: true,
      api: { url: "https://empty.example.com", passwordEnv: "OPENCODE_EMPTY_PASSWORD" },
      management: { mode: "external" },
    };
    const registry = { getServer: vi.fn(() => server) };
    const { logger } = await import("../../src/utils/logger.js");
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const { OpenCodeClientProvider } = await import("../../src/server/client-provider.js");
    const provider = new OpenCodeClientProvider({ registry: registry as never });
    vi.stubEnv("OPENCODE_EMPTY_PASSWORD", "");

    // When: the provider resolves the server client twice
    provider.getClient("empty-pass");
    provider.getClient("empty-pass");

    // Then: no authorization is sent and the warning is logged only once without the secret
    expect(mocked.makeOpenCodeClient).toHaveBeenNthCalledWith(
      1,
      "https://empty.example.com",
      undefined,
    );
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0]).toContainEqual({
      serverId: "empty-pass",
      passwordEnv: "OPENCODE_EMPTY_PASSWORD",
    });
    warnSpy.mockRestore();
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

  it("passes a fallback fetch when a fallback URL is configured", async () => {
    // Given: a tunnel-first server with an HTTPS fallback URL
    vi.stubEnv("OPENCODE_HER_PASSWORD", "secret");
    const server: ServerConfig = {
      id: "her",
      name: "Her",
      enabled: true,
      api: {
        url: "http://127.0.0.1:14417",
        fallbackUrl: "https://89.167.23.99:4443",
        username: "opencode",
        passwordEnv: "OPENCODE_HER_PASSWORD",
      },
      management: { mode: "external" },
    };
    const registry = { getServer: vi.fn(() => server) };
    const { OpenCodeClientProvider } = await import("../../src/server/client-provider.js");
    const provider = new OpenCodeClientProvider({ registry: registry as never });

    // When: the provider resolves the server client
    provider.getClient("her");

    // Then: it passes a custom fetch keyed by the fallback URL
    expect(mocked.makeOpenCodeClient).toHaveBeenCalledWith(
      "http://127.0.0.1:14417",
      { Authorization: `Basic ${Buffer.from("opencode:secret").toString("base64")}` },
      { fetch: expect.any(Function), fetchKey: "fallback:https://89.167.23.99:4443" },
    );
  });

  it("retries on the fallback origin when the primary request fails", async () => {
    // Given: a fallback fetch whose primary request fails with a network error
    const server: ServerConfig = {
      id: "her",
      name: "Her",
      enabled: true,
      api: { url: "http://127.0.0.1:14417", fallbackUrl: "https://fallback.example.com:4443" },
      management: { mode: "external" },
    };
    const registry = { getServer: vi.fn(() => server) };
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }))
      .mockResolvedValueOnce(new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    const { OpenCodeClientProvider } = await import("../../src/server/client-provider.js");
    new OpenCodeClientProvider({ registry: registry as never }).getClient("her");
    const options = mocked.makeOpenCodeClient.mock.calls[0]?.[2] as { fetch: typeof fetch };

    // When: a request goes through the fallback fetch
    const response = await options.fetch("http://127.0.0.1:14417/api/session?limit=1");

    // Then: it retries the same path on the fallback origin
    expect(await response.text()).toBe("ok");
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe("https://fallback.example.com:4443/api/session?limit=1");
    vi.unstubAllGlobals();
  });

  it("rethrows non-connect transport errors without replaying the request on fallback", async () => {
    // Given: a primary request that failed after it may have reached the server
    const server: ServerConfig = {
      id: "her",
      name: "Her",
      enabled: true,
      api: { url: "http://127.0.0.1:14417", fallbackUrl: "https://fallback.example.com:4443" },
      management: { mode: "external" },
    };
    const registry = { getServer: vi.fn(() => server) };
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }));
    vi.stubGlobal("fetch", fetchMock);
    const { OpenCodeClientProvider } = await import("../../src/server/client-provider.js");
    new OpenCodeClientProvider({ registry: registry as never }).getClient("her");
    const options = mocked.makeOpenCodeClient.mock.calls[0]?.[2] as { fetch: typeof fetch };

    // When / Then: the error propagates and no fallback request is sent
    await expect(
      options.fetch("http://127.0.0.1:14417/api/session/prompt", { method: "POST", body: "{}" }),
    ).rejects.toThrow("fetch failed");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("http://127.0.0.1:14417/api/session/prompt");
    vi.unstubAllGlobals();
  });

  it("uses the fallback origin for connect errors reported directly on the error code", async () => {
    // Given: a primary connect failure exposing the code on the error itself
    const server: ServerConfig = {
      id: "her",
      name: "Her",
      enabled: true,
      api: { url: "http://127.0.0.1:14417", fallbackUrl: "https://fallback.example.com:4443" },
      management: { mode: "external" },
    };
    const registry = { getServer: vi.fn(() => server) };
    const connectError = Object.assign(new Error("connect failed"), { code: "ETIMEDOUT" });
    const fetchMock = vi.fn().mockRejectedValueOnce(connectError).mockResolvedValueOnce(new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    const { OpenCodeClientProvider } = await import("../../src/server/client-provider.js");
    new OpenCodeClientProvider({ registry: registry as never }).getClient("her");
    const options = mocked.makeOpenCodeClient.mock.calls[0]?.[2] as { fetch: typeof fetch };

    // When: the request goes through the fallback fetch
    const response = await options.fetch("http://127.0.0.1:14417/api/session");

    // Then: the request is replayed on the fallback origin
    expect(await response.text()).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });
});
