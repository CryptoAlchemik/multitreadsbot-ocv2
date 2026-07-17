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

  it("reports disabled services from stack config", async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "stack-status-"));
    const configFilePath = path.join(tempDir, "stack-services.json");
    await fs.writeFile(
      configFilePath,
      JSON.stringify({
        appName: "opencode-stack",
        stateDir: tempDir,
        services: [
          {
            id: "telegram-bot",
            name: "Telegram Bot",
            enabled: false,
            type: "shell",
            marker: "opencode-stack.telegram-bot",
            disabledReason: "central bot owns Telegram polling",
          },
        ],
      }),
    );

    const { checkStackServices } = await import("../../src/service/stack-status.js");
    const services = await checkStackServices({ configFilePath });

    expect(services).toEqual([
      {
        id: "telegram-bot",
        name: "Telegram Bot",
        enabled: false,
        running: false,
        healthy: null,
        disabledReason: "central bot owns Telegram polling",
      },
    ]);
  });
});
