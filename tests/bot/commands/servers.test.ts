import type { Context } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetSettingsForTests,
  getCurrentProject,
  setCurrentProject,
} from "../../../src/settings/manager.js";
import {
  clearSession,
  getCurrentSession,
  setCurrentSession,
} from "../../../src/session/manager.js";

const mocked = vi.hoisted(() => ({
  getEnabledServers: vi.fn(),
  getDefaultServer: vi.fn(),
  hasServer: vi.fn(),
  getServer: vi.fn(),
}));

vi.mock("../../../src/server/registry.js", () => ({
  loadServerRegistry: vi.fn(async () => ({
    getEnabledServers: mocked.getEnabledServers,
    getDefaultServer: mocked.getDefaultServer,
    hasServer: mocked.hasServer,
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
    clearSession("chat:-100");
    __resetSettingsForTests();
    mocked.getEnabledServers.mockReset();
    mocked.getDefaultServer.mockReset();
    mocked.hasServer.mockReset();
    mocked.getServer.mockReset();
    mocked.getEnabledServers.mockReturnValue([localServer, stagingServer]);
    mocked.getDefaultServer.mockReturnValue(localServer);
    mocked.hasServer.mockImplementation((id: string) => id === "default" || id === "staging");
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

    await serversCommand({ reply, chat: { id: -100, type: "supergroup" } } as unknown as Context);

    expect(reply).toHaveBeenCalledWith(
      expect.stringContaining("Current server: Local"),
      expect.objectContaining({ reply_markup: expect.any(Object) }),
    );
    expect(JSON.stringify(reply.mock.calls[0]?.[1]?.reply_markup)).toContain("server:select:staging");
  });

  it("falls back to the default server when the saved selection no longer exists", async () => {
    const reply = vi.fn();
    const { serversCommand } = await import("../../../src/bot/commands/servers.js");
    const { getCurrentServerId, setCurrentServerId } = await import("../../../src/server/scope.js");

    setCurrentServerId("prod", "chat:-100");

    await serversCommand({ reply, chat: { id: -100, type: "supergroup" } } as unknown as Context);

    expect(reply).toHaveBeenCalledWith(
      expect.stringContaining("Current server: Local"),
      expect.objectContaining({ reply_markup: expect.any(Object) }),
    );
    expect(getCurrentServerId("chat:-100")).toBe("default");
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

  it("clears the General project and control session when selecting another server", async () => {
    const answerCallbackQuery = vi.fn();
    const editMessageText = vi.fn();
    const scopeKey = "chat:-100";
    const { handleServersCallback } = await import("../../../src/bot/commands/servers.js");

    setCurrentProject({ id: "project-default", worktree: "/repo", serverId: "default" }, scopeKey);
    setCurrentSession(
      { id: "session-default", title: "Default session", directory: "/repo", serverId: "default" },
      scopeKey,
    );

    await handleServersCallback({
      callbackQuery: { data: "server:select:staging" },
      chat: { id: -100, type: "supergroup" },
      answerCallbackQuery,
      editMessageText,
    } as unknown as Context);

    expect(getCurrentProject(scopeKey)).toBeUndefined();
    expect(getCurrentSession(scopeKey)).toBeNull();
  });
});
