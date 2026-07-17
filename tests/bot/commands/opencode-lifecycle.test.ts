import type { Context } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { __resetSettingsForTests } from "../../../src/settings/manager.js";
import { setCurrentServerId } from "../../../src/server/scope.js";

const mocked = vi.hoisted(() => ({
  getServer: vi.fn(),
  run: vi.fn(),
}));

vi.mock("../../../src/server/registry.js", () => ({
  loadServerRegistry: vi.fn(async () => ({ getServer: mocked.getServer })),
}));

vi.mock("../../../src/server/management.js", () => ({
  serverManagementManager: { run: mocked.run },
}));

const stagingServer = {
  id: "staging",
  name: "Staging",
  enabled: true,
  api: { url: "https://staging.example.com" },
  management: { mode: "stack", sshAlias: "staging-box", stackScript: "/opt/stack.sh" },
};

function createContext(): Context {
  return {
    chat: { id: -100, type: "supergroup" },
    reply: vi.fn(async () => ({ message_id: 123 })),
    api: { editMessageText: vi.fn() },
  } as unknown as Context;
}

describe("opencode lifecycle commands", () => {
  beforeEach(() => {
    __resetSettingsForTests();
    mocked.getServer.mockReset();
    mocked.run.mockReset();
    mocked.getServer.mockReturnValue(stagingServer);
    mocked.run.mockResolvedValue({ success: true, stdout: "ok", stderr: "" });
    setCurrentServerId("staging", "chat:-100");
  });

  it("starts the selected server through stack management", async () => {
    const ctx = createContext();
    const { opencodeStartCommand } = await import("../../../src/bot/commands/opencode-start.js");

    await opencodeStartCommand(ctx);

    expect(mocked.getServer).toHaveBeenCalledWith("staging");
    expect(mocked.run).toHaveBeenCalledWith(stagingServer, "start");
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("Starting OpenCode Server"));
  });

  it("stops the selected server through stack management", async () => {
    const ctx = createContext();
    const { opencodeStopCommand } = await import("../../../src/bot/commands/opencode-stop.js");

    await opencodeStopCommand(ctx);

    expect(mocked.getServer).toHaveBeenCalledWith("staging");
    expect(mocked.run).toHaveBeenCalledWith(stagingServer, "stop");
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("Stopping OpenCode Server"));
  });
});
