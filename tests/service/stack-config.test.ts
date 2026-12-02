import { promises as fs } from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("service/stack-config", () => {
  let tempDir = "";

  afterEach(async () => {
    delete process.env.OPENCODE_STACK_SERVICES_CONFIG;
    vi.resetModules();
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
      tempDir = "";
    }
  });

  it("loads enabled stack services from the shell services config", async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "stack-config-"));
    const filePath = path.join(tempDir, "opencode-stack.services.conf");
    await fs.writeFile(
      filePath,
      [
        'OPENCODE_ENABLED="1"',
        'OPENCODE_VERSION_CMD="opencode --version"',
        'OPENCHAMBER_ENABLED="0"',
        'AGENTMEMORY_ENABLED="1"',
        'AGENTMEMORY_SYSTEMD_SERVICE="agentmemory.service"',
        'REWIND_ENABLED="1"',
        'REWIND_MARKER="opencode-stack.opencode-rewind"',
        'REWIND_VERSION_CMD="node rewind-version.js"',
        'TELEGRAM_BOT_ENABLED="0"',
        'CLI_PROXY_ENABLED="0"',
        'CLI_TG_ENABLED="0"',
      ].join("\n"),
    );

    const { loadStackServicesConfig } = await import("../../src/service/stack-config.js");
    const config = await loadStackServicesConfig({ filePath });

    expect(config.services.map((service) => service.id)).toEqual([
      "opencode-server",
      "agentmemory",
      "opencode-rewind",
    ]);
    expect(config.services).toContainEqual(
      expect.objectContaining({
        id: "agentmemory",
        type: "systemd",
        systemdService: "agentmemory.service",
      }),
    );
    expect(config.services).toContainEqual(
      expect.objectContaining({
        id: "opencode-rewind",
        marker: "opencode-stack.opencode-rewind",
        versionCommand: "node rewind-version.js",
      }),
    );
  });

  it("uses the environment override or colocated services config path", async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "stack-config-"));
    const filePath = path.join(tempDir, "custom.services.conf");
    await fs.writeFile(
      filePath,
      [
        'OPENCODE_ENABLED="0"',
        'OPENCHAMBER_ENABLED="0"',
        'TELEGRAM_BOT_ENABLED="0"',
        'CLI_PROXY_ENABLED="0"',
        'CLI_TG_ENABLED="0"',
        'REWIND_ENABLED="1"',
      ].join("\n"),
    );
    process.env.OPENCODE_STACK_SERVICES_CONFIG = filePath;
    vi.resetModules();

    const { loadStackServicesConfig } = await import("../../src/service/stack-config.js");
    const config = await loadStackServicesConfig();

    expect(config.services.map((service) => service.id)).toEqual(["opencode-rewind"]);
  });

  it("reads the default inventory from the services config environment override", async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "stack-config-"));
    const filePath = path.join(tempDir, "opencode-stack.services.repo.conf");
    await fs.writeFile(filePath, [
      'OPENCODE_ENABLED="0"',
      'OPENCHAMBER_ENABLED="0"',
      'TELEGRAM_BOT_ENABLED="0"',
      'CLI_PROXY_ENABLED="0"',
      'CLI_TG_ENABLED="0"',
      'AGENTMEMORY_ENABLED="1"',
      'AGENTMEMORY_SYSTEMD_SERVICE="agentmemory.service"',
    ].join("\n"));
    process.env.OPENCODE_STACK_SERVICES_CONFIG = filePath;
    delete process.env.OPENCODE_STACK_SCRIPT;
    vi.resetModules();

    const { loadStackServicesConfig } = await import("../../src/service/stack-config.js");
    const config = await loadStackServicesConfig();

    expect(config.services.map((service) => service.id)).toEqual(["agentmemory"]);
  });

  it("defaults to the external stack services inventory", async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "stack-inventory-"));
    const inventoryPath = path.join(tempDir, "opencode-stack.services.conf");
    await fs.writeFile(inventoryPath, 'AGENTMEMORY_ENABLED="1"\n');
    vi.stubEnv("OPENCODE_STACK_SERVICES_CONFIG", "");
    vi.stubEnv("OPENCODE_STACK_SCRIPT", path.join(tempDir, "opencode-stack.sh"));
    vi.resetModules();

    const { loadStackServicesConfig } = await import("../../src/service/stack-config.js");
    const config = await loadStackServicesConfig();

    expect(config.services.map((service) => service.id)).toContain("agentmemory");
  });

  it("loads generic process and systemd services without duplicating built-ins", async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "stack-config-"));
    const filePath = path.join(tempDir, "services.conf");
    await fs.writeFile(filePath, [
      'OPENCODE_ENABLED="0"',
      'OPENCHAMBER_ENABLED="0"',
      'CLI_PROXY_ENABLED="0"',
      'TELEGRAM_BOT_ENABLED="0"',
      'STACK_PROCESS_SERVICES="ocv2-bot hermes-agent"',
      'OCV2_BOT_ENABLED="1"',
      'OCV2_BOT_NAME="multitreadsbot-ocv2"',
      'OCV2_BOT_MARKER="ocv2-bot"',
      'HERMES_AGENT_ENABLED="1"',
      'STACK_SYSTEMD_SERVICES="opencode-v2"',
      'OPENCODE_V2_UNIT="opencode-v2.service"',
    ].join("\n"));

    const { loadStackServicesConfig } = await import("../../src/service/stack-config.js");
    const config = await loadStackServicesConfig({ filePath });

    expect(config.services.map((service) => service.id)).toEqual([
      "ocv2-bot",
      "hermes-agent",
      "opencode-v2",
    ]);
    expect(config.services[0]).toMatchObject({ name: "multitreadsbot-ocv2", marker: "ocv2-bot" });
    expect(config.services[2]).toMatchObject({ type: "systemd", systemdService: "opencode-v2.service" });
  });
});
