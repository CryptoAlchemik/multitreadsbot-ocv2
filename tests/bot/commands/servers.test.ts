import type { Context } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { __resetSettingsForTests } from "../../../src/settings/manager.js";

const mocked = vi.hoisted(() => ({
  getEnabledServers: vi.fn(),
  getDefaultServer: vi.fn(),
  getServer: vi.fn(),
}));

vi.mock("../../../src/server/registry.js", () => ({
  loadServerRegistry: vi.fn(async () => ({
    getEnabledServers: mocked.getEnabledServers,
    getDefaultServer: mocked.getDefaultServer,
    getServer: mocked.getServer,
  })),
}));

const localServer = {
  id: "default",
  name: "Local",
  enabled: true,
  api: { url: "http://127.0.0.1:4096" },
  management: { mode: "stack", stackScript: "/opt/stack.sh" },
};

const stagingServer = {
  id: "staging",
  name: "Staging",
  stage: "staging",
  enabled: true,
  api: { url: "https://staging.example.com" },
  management: { mode: "stack", sshAlias: "staging-box", stackScript: "/opt/stack.sh" },
};

describe("bot/commands/servers", () => {
  beforeEach(() => {
    __resetSettingsForTests();
    mocked.getEnabledServers.mockReset();
    mocked.getDefaultServer.mockReset();
    mocked.getServer.mockReset();
    mocked.getEnabledServers.mockReturnValue([localServer, stagingServer]);
    mocked.getDefaultServer.mockReturnValue(localServer);
    mocked.getServer.mockImplementation((id: string) => {
      if (id === "default") {
        return localServer;
      }
      if (id === "staging") {
        return stagingServer;
      }
      throw new Error("not found");
    });
  });

  it("lists enabled servers with the current selection", async () => {
    const reply = vi.fn();
    const { serversCommand } = await import("../../../src/bot/commands/servers.js");

    await serversCommand({ reply, chat: { id: -100 } } as unknown as Context);

    expect(reply).toHaveBeenCalledWith(
      expect.stringContaining("Current server: Local"),
      expect.objectContaining({ reply_markup: expect.any(Object) }),
    );
    expect(JSON.stringify(reply.mock.calls[0]?.[1]?.reply_markup)).toContain("server:select:staging");
  });

  it("selects a server from callback data", async () => {
    const answerCallbackQuery = vi.fn();
    const editMessageText = vi.fn();
    const { handleServersCallback } = await import("../../../src/bot/commands/servers.js");
    const { getCurrentServerId } = await import("../../../src/server/scope.js");

    const handled = await handleServersCallback({
      callbackQuery: { data: "server:select:staging" },
      chat: { id: -100, type: "supergroup" },
      answerCallbackQuery,
      editMessageText,
    } as unknown as Context);

    expect(handled).toBe(true);
    expect(getCurrentServerId("chat:-100")).toBe("staging");
    expect(answerCallbackQuery).toHaveBeenCalledWith({ text: "Server selected: Staging" });
    expect(editMessageText).toHaveBeenCalledWith(expect.stringContaining("Current server: Staging"), expect.any(Object));
  });
});
