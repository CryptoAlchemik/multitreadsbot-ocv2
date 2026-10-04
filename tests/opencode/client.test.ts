import { describe, expect, it } from "vitest";
import { makeOpenCodeClient } from "../../src/opencode/client.js";

describe("makeOpenCodeClient", () => {
  it("returns the same instance for the same URL", () => {
    // Given: a server URL
    const baseUrl = "http://localhost:4096";

    // When: a client is requested twice
    const firstClient = makeOpenCodeClient(baseUrl);
    const secondClient = makeOpenCodeClient(baseUrl);

    // Then: the cached client is reused
    expect(firstClient).toBe(secondClient);
  });

  it("returns different instances for different URLs", () => {
    // Given: distinct server URLs
    const firstBaseUrl = "http://localhost:4097";
    const secondBaseUrl = "http://localhost:4098";

    // When: clients are requested for each URL
    const firstClient = makeOpenCodeClient(firstBaseUrl);
    const secondClient = makeOpenCodeClient(secondBaseUrl);

    // Then: each server receives its own client
    expect(firstClient).not.toBe(secondClient);
  });
});
