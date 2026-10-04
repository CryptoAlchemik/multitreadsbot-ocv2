import { afterEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  make: vi.fn(),
}));

vi.mock("@opencode/client", () => ({
  OpenCode: { make: mocked.make },
}));

describe("makeOpenCodeClient", () => {
  afterEach(() => {
    mocked.make.mockReset();
    vi.resetModules();
  });

  it("passes Basic authorization to the V2 factory", async () => {
    // Given: a server URL
    const baseUrl = "http://localhost:4096";
    const authorization = `Basic ${Buffer.from("opencode:secret").toString("base64")}`;
    const { makeOpenCodeClient } = await import("../../src/opencode/client.js");

    // When: a client is requested with Basic authorization
    makeOpenCodeClient(baseUrl, { Authorization: authorization });

    // Then: the V2 static factory receives the authorization header
    expect(mocked.make).toHaveBeenCalledWith({
      baseUrl,
      headers: { Authorization: authorization },
    });
  });

  it("separates cached clients with distinct authorization contexts", async () => {
    // Given: one server URL and two credential contexts
    const baseUrl = "http://localhost:4097";
    const firstAuthorization = `Basic ${Buffer.from("first:secret").toString("base64")}`;
    const secondAuthorization = `Basic ${Buffer.from("second:secret").toString("base64")}`;
    const { makeOpenCodeClient } = await import("../../src/opencode/client.js");
    mocked.make.mockImplementation(() => ({}));

    // When: each context requests a client, including a repeated first request
    const firstClient = makeOpenCodeClient(baseUrl, { Authorization: firstAuthorization });
    const repeatedFirstClient = makeOpenCodeClient(baseUrl, { Authorization: firstAuthorization });
    const secondClient = makeOpenCodeClient(baseUrl, { Authorization: secondAuthorization });

    // Then: credentials select separate V2 clients while identical credentials reuse one
    expect(firstClient).toBe(repeatedFirstClient);
    expect(firstClient).not.toBe(secondClient);
    expect(mocked.make).toHaveBeenCalledTimes(2);
    expect(mocked.make).toHaveBeenNthCalledWith(1, {
      baseUrl,
      headers: { Authorization: firstAuthorization },
    });
    expect(mocked.make).toHaveBeenNthCalledWith(2, {
      baseUrl,
      headers: { Authorization: secondAuthorization },
    });
  });
});
