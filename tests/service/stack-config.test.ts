import { promises as fs } from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";

describe("service/stack-config", () => {
  let tempDir = "";

  afterEach(async () => {
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
      tempDir = "";
    }
  });

  it("loads stack services from a config file", async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "stack-config-"));
    const filePath = path.join(tempDir, "stack-services.json");
    await fs.writeFile(
      filePath,
      JSON.stringify({
        appName: "opencode-stack",
        stateDir: "/run/opencode-stack",
        services: [
          {
            id: "opencode-server",
            name: "OpenCode Server",
            enabled: true,
            type: "shell",
            marker: "opencode-stack.opencode-server",
            health: { type: "http", url: "http://127.0.0.1:4416/healthz" },
          },
        ],
      }),
    );

    const { loadStackServicesConfig } = await import("../../src/service/stack-config.js");
    const config = await loadStackServicesConfig({ filePath });

    expect(config.services).toHaveLength(1);
    expect(config.services[0]).toMatchObject({ id: "opencode-server", enabled: true });
  });

  it("returns default services when the config file is absent", async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "stack-config-"));
    const { loadStackServicesConfig } = await import("../../src/service/stack-config.js");
    const config = await loadStackServicesConfig({ filePath: path.join(tempDir, "missing.json") });

    expect(config.services.map((service) => service.id)).toContain("opencode-server");
    expect(config.services.map((service) => service.id)).toContain("telegram-bot");
    expect(config.services.map((service) => service.id)).toContain("cli-proxy-api");
    expect(config.services).toContainEqual(
      expect.objectContaining({
        id: "cli-tg-bot",
        enabled: false,
        disabledReason: "external supervisor owns it",
      }),
    );
  });
});
