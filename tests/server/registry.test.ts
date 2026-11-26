import { promises as fs } from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("server/registry", () => {
  let tempDir = "";

  afterEach(async () => {
    vi.unstubAllEnvs();
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
      tempDir = "";
    }
  });

  async function createTempConfig(content: unknown): Promise<string> {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "server-registry-"));
    const filePath = path.join(tempDir, "servers.json");
    await fs.writeFile(filePath, JSON.stringify(content, null, 2));
    return filePath;
  }

  it("loads enabled servers and resolves the configured default", async () => {
    const filePath = await createTempConfig({
      defaultServerId: "staging",
      servers: [
        {
          id: "dev",
          name: "Development",
          enabled: false,
          api: { url: "https://dev.example.com" },
          management: { mode: "external" },
        },
        {
          id: "staging",
          name: "Staging",
          stage: "staging",
          enabled: true,
          api: { url: "https://staging.example.com", username: "opencode" },
          management: { mode: "stack", sshAlias: "staging-box", stackScript: "/opt/stack.sh" },
        },
      ],
    });

    const { loadServerRegistry } = await import("../../src/server/registry.js");
    const registry = await loadServerRegistry({ filePath });

    expect(registry.getDefaultServer().id).toBe("staging");
    expect(registry.getEnabledServers().map((server) => server.id)).toEqual(["staging"]);
    expect(registry.getServer("staging").management.mode).toBe("stack");
  });

  it("creates a default server from legacy OPENCODE env when servers.json is absent", async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "server-registry-"));
    vi.stubEnv("OPENCODE_API_URL", "https://legacy.example.com");
    vi.stubEnv("OPENCODE_SERVER_USERNAME", "legacy-user");
    vi.stubEnv("OPENCODE_SERVER_PASSWORD", "legacy-password");

    const { loadServerRegistry } = await import("../../src/server/registry.js");
    const registry = await loadServerRegistry({ filePath: path.join(tempDir, "missing.json") });

    expect(registry.getDefaultServer()).toMatchObject({
      id: "default",
      name: "Default OpenCode",
      enabled: true,
      api: { url: "https://legacy.example.com", username: "legacy-user" },
      management: {
        mode: "stack",
        stackScript: "/var/opt/opencode-stack-scripts/opencode-stack.sh",
      },
    });
    expect(registry.getDefaultServer().management).toMatchObject({
      stackScript: "/var/opt/opencode-stack-scripts/opencode-stack.sh",
    });
  });

  it("rejects duplicate server ids", async () => {
    const filePath = await createTempConfig({
      servers: [
        {
          id: "same",
          name: "A",
          enabled: true,
          api: { url: "https://a.example.com" },
          management: { mode: "external" },
        },
        {
          id: "same",
          name: "B",
          enabled: true,
          api: { url: "https://b.example.com" },
          management: { mode: "external" },
        },
      ],
    });

    const { loadServerRegistry } = await import("../../src/server/registry.js");

    await expect(loadServerRegistry({ filePath })).rejects.toThrow("Duplicate server id: same");
  });

  it("defaults goal provider to off when goal is absent and accepts openchamber config", async () => {
    const filePath = await createTempConfig({
      servers: [
        {
          id: "plain",
          name: "Plain",
          enabled: true,
          api: { url: "https://plain.example.com" },
          management: { mode: "external" },
        },
        {
          id: "chamber",
          name: "Chamber",
          enabled: true,
          api: { url: "https://chamber.example.com" },
          management: { mode: "external" },
          goal: {
            provider: "openchamber",
            openchamber: { url: "http://127.0.0.1:3011", passwordEnv: "OC_PASSWORD" },
          },
        },
      ],
    });

    const { loadServerRegistry } = await import("../../src/server/registry.js");
    const registry = await loadServerRegistry({ filePath });

    expect(registry.getServer("plain").goal).toBeUndefined();
    expect(registry.getServer("chamber").goal).toEqual({
      provider: "openchamber",
      openchamber: { url: "http://127.0.0.1:3011", passwordEnv: "OC_PASSWORD" },
    });
  });

  it("accepts the omo goal provider without extra settings", async () => {
    const filePath = await createTempConfig({
      servers: [
        {
          id: "omo",
          name: "Omo",
          enabled: true,
          api: { url: "https://omo.example.com" },
          management: { mode: "external" },
          goal: { provider: "omo" },
        },
      ],
    });

    const { loadServerRegistry } = await import("../../src/server/registry.js");

    await expect(loadServerRegistry({ filePath })).resolves.toBeDefined();
  });

  it("rejects an unknown goal provider", async () => {
    const filePath = await createTempConfig({
      servers: [
        {
          id: "bad",
          name: "Bad",
          enabled: true,
          api: { url: "https://bad.example.com" },
          management: { mode: "external" },
          goal: { provider: "magic" },
        },
      ],
    });

    const { loadServerRegistry } = await import("../../src/server/registry.js");

    await expect(loadServerRegistry({ filePath })).rejects.toThrow(
      "Server bad goal.provider must be one of: off, openchamber, omo",
    );
  });

  it("requires openchamber.url when the openchamber goal provider is used", async () => {
    const filePath = await createTempConfig({
      servers: [
        {
          id: "chamber",
          name: "Chamber",
          enabled: true,
          api: { url: "https://chamber.example.com" },
          management: { mode: "external" },
          goal: { provider: "openchamber" },
        },
      ],
    });

    const { loadServerRegistry } = await import("../../src/server/registry.js");

    await expect(loadServerRegistry({ filePath })).rejects.toThrow(
      "Server chamber goal.openchamber.url must be a non-empty string",
    );
  });
});
