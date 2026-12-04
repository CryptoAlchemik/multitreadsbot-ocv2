import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import type { Api, Context } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRuntimeMode } from "../../../src/runtime/mode.js";
import {
  __resetSettingsForTests,
  getPendingRestartNotice,
  loadSettings,
  setPendingRestartNotice,
} from "../../../src/settings/manager.js";
import { setCurrentServerId } from "../../../src/server/scope.js";

const mocked = vi.hoisted(() => ({
  getDefaultServer: vi.fn(),
  hasServer: vi.fn(),
  getServer: vi.fn(),
  run: vi.fn(),
}));

vi.mock("../../../src/server/registry.js", () => ({
  loadServerRegistry: vi.fn(async () => ({
    getDefaultServer: mocked.getDefaultServer,
    hasServer: mocked.hasServer,
    getServer: mocked.getServer,
  })),
}));

vi.mock("../../../src/server/management.js", () => ({
  serverManagementManager: { run: mocked.run },
}));

vi.mock("../../../src/process/manager.js", () => ({
  processManager: { restart: vi.fn(), getPID: vi.fn() },
}));

const stagingServer = {
  id: "staging",
  name: "Staging",
  enabled: true,
  api: { url: "https://staging.example.com" },
  management: { mode: "stack", stackScript: "/opt/stack.sh" },
};

function createContext(): Context {
  return {
    chat: { id: -100, type: "supergroup" },
    from: { id: 42, is_bot: false, first_name: "Tester" },
    message: { text: "/restart_oc", message_thread_id: 77, is_topic_message: true },
    reply: vi.fn(async () => ({ message_id: 123 })),
    api: { editMessageText: vi.fn() },
  } as unknown as Context;
}

const pendingNotice = {
  chatId: -100,
  threadId: 77,
  serverName: "Staging",
  requestedAt: "2026-12-04T07:07:37.000Z",
};

describe("restart completion notice", () => {
  let tempHome: string;

  beforeEach(async () => {
    tempHome = await mkdtemp(path.join(os.tmpdir(), "opencode-telegram-restart-notice-"));
    process.env.OPENCODE_TELEGRAM_HOME = tempHome;
    setRuntimeMode("installed");
    __resetSettingsForTests();
    mocked.getDefaultServer.mockReset();
    mocked.hasServer.mockReset();
    mocked.getServer.mockReset();
    mocked.run.mockReset();
    mocked.getDefaultServer.mockReturnValue(stagingServer);
    mocked.hasServer.mockImplementation((id: string) => id === "staging");
    mocked.getServer.mockReturnValue(stagingServer);
    mocked.run.mockResolvedValue({ success: true, stdout: "ok", stderr: "" });
    setCurrentServerId("staging", "chat:-100");
  });

  afterEach(async () => {
    __resetSettingsForTests();
    delete process.env.OPENCODE_TELEGRAM_HOME;
    await rm(tempHome, { recursive: true, force: true });
  });

  it("persists the pending notice before the stack restart is issued", async () => {
    let noticeWhenRestarting: unknown = undefined;
    mocked.run.mockImplementation(async () => {
      noticeWhenRestarting = getPendingRestartNotice();
      return { success: true, stdout: "ok", stderr: "" };
    });
    const { opencodeRestartCommand } = await import(
      "../../../src/bot/commands/opencode-restart.js"
    );

    await opencodeRestartCommand(createContext());

    expect(mocked.run).toHaveBeenCalledWith(stagingServer, "restart");
    expect(noticeWhenRestarting).toEqual({ ...pendingNotice, requestedAt: expect.any(String) });
  });

  it("clears the pending notice once the stack restart returns, even on failure", async () => {
    mocked.run.mockResolvedValue({ success: false, error: "boom" });
    const { opencodeRestartCommand } = await import(
      "../../../src/bot/commands/opencode-restart.js"
    );

    await opencodeRestartCommand(createContext());

    expect(getPendingRestartNotice()).toBeUndefined();
  });

  it("leaves the pending notice in place after a successful restart so the new process delivers it", async () => {
    const { opencodeRestartCommand } = await import(
      "../../../src/bot/commands/opencode-restart.js"
    );

    await opencodeRestartCommand(createContext());

    expect(getPendingRestartNotice()).toEqual({ ...pendingNotice, requestedAt: expect.any(String) });
  });

  it("keeps the pending notice across a settings reload", async () => {
    await setPendingRestartNotice(pendingNotice);

    await loadSettings();

    expect(getPendingRestartNotice()).toEqual(pendingNotice);
  });

  it("delivers the completion message once on startup and clears the notice", async () => {
    await setPendingRestartNotice(pendingNotice);
    const api = { sendMessage: vi.fn(async () => ({ message_id: 1 })) } as unknown as Api;
    const { deliverPendingRestartNotice } = await import(
      "../../../src/bot/commands/opencode-restart.js"
    );

    await deliverPendingRestartNotice(api);
    await deliverPendingRestartNotice(api);

    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    expect(api.sendMessage).toHaveBeenCalledWith(-100, expect.stringContaining("Staging"), {
      message_thread_id: 77,
    });
    expect(getPendingRestartNotice()).toBeUndefined();
  });

  it("sends nothing on startup when no notice is pending", async () => {
    const api = { sendMessage: vi.fn() } as unknown as Api;
    const { deliverPendingRestartNotice } = await import(
      "../../../src/bot/commands/opencode-restart.js"
    );

    await deliverPendingRestartNotice(api);

    expect(api.sendMessage).not.toHaveBeenCalled();
  });
});
