import { promises as fs } from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";

describe("service/stack-status", () => {
  let tempDir = "";

  afterEach(async () => {
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
      tempDir = "";
    }
  });

  it("reports only services enabled by opencode-stack.services.conf", async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "stack-status-"));
    const configFilePath = path.join(tempDir, "opencode-stack.services.conf");
    await fs.writeFile(
      configFilePath,
      [
        'OPENCODE_ENABLED="0"',
        'OPENCHAMBER_ENABLED="0"',
        'AGENTMEMORY_ENABLED="1"',
        'AGENTMEMORY_SYSTEMD_SERVICE="agentmemory.service"',
        'REWIND_ENABLED="1"',
        'REWIND_MARKER="opencode-stack.opencode-rewind"',
        'TELEGRAM_BOT_ENABLED="0"',
        'CLI_PROXY_ENABLED="0"',
        'CLI_TG_ENABLED="0"',
      ].join("\n"),
    );

    const { checkStackServices } = await import("../../src/service/stack-status.js");
    const services = await checkStackServices({ configFilePath });

    expect(services.map((service) => service.id)).toEqual(["agentmemory", "opencode-rewind"]);
    expect(services).not.toContainEqual(expect.objectContaining({ id: "opencode-server" }));
    expect(services).not.toContainEqual(expect.objectContaining({ id: "telegram-bot" }));
  });
});
