import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { statusCommand } from "../../../src/bot/commands/status.js";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  healthMock: vi.fn(),
  projectListMock: vi.fn(),
  sessionListMock: vi.fn(),
  getCurrentSessionMock: vi.fn(),
  getCurrentProjectMock: vi.fn(),
  isTtsEnabledMock: vi.fn(),
  getServerAvailabilityMock: vi.fn(),
  setServerUnavailableMock: vi.fn(),
  clearServerUnavailableMock: vi.fn(),
  fetchCurrentAgentMock: vi.fn(),
  fetchCurrentModelMock: vi.fn(),
  isRunningMock: vi.fn(),
  getUptimeMock: vi.fn(),
  getPidMock: vi.fn(),
  keyboardInitializeMock: vi.fn(),
  keyboardGetContextInfoMock: vi.fn(),
  keyboardUpdateContextMock: vi.fn(),
  keyboardGetKeyboardMock: vi.fn(),
  pinnedIsInitializedMock: vi.fn(),
  pinnedInitializeMock: vi.fn(),
  pinnedGetContextLimitMock: vi.fn(),
  pinnedRefreshContextLimitMock: vi.fn(),
  pinnedGetContextInfoMock: vi.fn(),
  checkStackServicesMock: vi.fn(),
  getCurrentServerIdMock: vi.fn(),
  resolveCurrentServerIdMock: vi.fn(),
  loadServerRegistryMock: vi.fn(),
  getClientMock: vi.fn(),
  scopedHealthMock: vi.fn(),
  scopedProjectListMock: vi.fn(),
  scopedSessionListMock: vi.fn(),
  managementRunMock: vi.fn(),
  getBotVersionMock: vi.fn(),
}));

vi.mock("../../../src/opencode/client.js", () => ({
  opencodeClient: {
    server: {
      info: mocked.healthMock,
    },
    project: {
      list: mocked.projectListMock,
    },
    session: {
      list: mocked.sessionListMock,
    },
  },
}));

vi.mock("../../../src/session/manager.js", () => ({
  getCurrentSession: mocked.getCurrentSessionMock,
}));

vi.mock("../../../src/settings/manager.js", () => ({
  getCurrentProject: mocked.getCurrentProjectMock,
  isTtsEnabled: mocked.isTtsEnabledMock,
  getServerAvailability: mocked.getServerAvailabilityMock,
  setServerUnavailable: mocked.setServerUnavailableMock,
  clearServerUnavailable: mocked.clearServerUnavailableMock,
}));

vi.mock("../../../src/agent/manager.js", () => ({
  fetchCurrentAgent: mocked.fetchCurrentAgentMock,
}));

vi.mock("../../../src/model/manager.js", () => ({
  fetchCurrentModel: mocked.fetchCurrentModelMock,
}));

vi.mock("../../../src/process/manager.js", () => ({
  processManager: {
    isRunning: mocked.isRunningMock,
    getUptime: mocked.getUptimeMock,
    getPID: mocked.getPidMock,
  },
}));

vi.mock("../../../src/keyboard/manager.js", () => ({
  keyboardManager: {
    initialize: mocked.keyboardInitializeMock,
    getContextInfo: mocked.keyboardGetContextInfoMock,
    updateContext: mocked.keyboardUpdateContextMock,
    getKeyboard: mocked.keyboardGetKeyboardMock,
  },
}));

vi.mock("../../../src/pinned/manager.js", () => ({
  pinnedMessageManager: {
    isInitialized: mocked.pinnedIsInitializedMock,
    initialize: mocked.pinnedInitializeMock,
    getContextLimit: mocked.pinnedGetContextLimitMock,
    refreshContextLimit: mocked.pinnedRefreshContextLimitMock,
    getContextInfo: mocked.pinnedGetContextInfoMock,
  },
}));

vi.mock("../../../src/service/stack-status.js", () => ({
  checkStackServices: mocked.checkStackServicesMock,
}));

vi.mock("../../../src/server/scope.js", () => ({
  getCurrentServerId: mocked.getCurrentServerIdMock,
  resolveCurrentServerId: mocked.resolveCurrentServerIdMock,
}));

vi.mock("../../../src/server/registry.js", () => ({
  loadServerRegistry: mocked.loadServerRegistryMock,
}));

vi.mock("../../../src/server/client-provider.js", () => ({
  OpenCodeClientProvider: vi.fn(() => ({
    getClient: mocked.getClientMock,
    getClientForServer: (server: { id: string }) => mocked.getClientMock(server.id),
  })),
}));

vi.mock("../../../src/server/management.js", () => ({
  serverManagementManager: { run: mocked.managementRunMock },
}));

vi.mock("../../../src/utils/bot-version.js", () => ({
  getBotVersion: mocked.getBotVersionMock,
}));

describe("bot/commands/status", () => {
  beforeEach(() => {
    mocked.healthMock.mockReset();
    mocked.projectListMock.mockReset();
    mocked.sessionListMock.mockReset();
    mocked.getCurrentSessionMock.mockReset();
    mocked.getCurrentProjectMock.mockReset();
    mocked.isTtsEnabledMock.mockReset();
    mocked.getServerAvailabilityMock.mockReset();
    mocked.setServerUnavailableMock.mockReset();
    mocked.clearServerUnavailableMock.mockReset();
    mocked.fetchCurrentAgentMock.mockReset();
    mocked.fetchCurrentModelMock.mockReset();
    mocked.isRunningMock.mockReset();
    mocked.getUptimeMock.mockReset();
    mocked.getPidMock.mockReset();
    mocked.keyboardInitializeMock.mockReset();
    mocked.keyboardGetContextInfoMock.mockReset();
    mocked.keyboardUpdateContextMock.mockReset();
    mocked.keyboardGetKeyboardMock.mockReset();
    mocked.pinnedIsInitializedMock.mockReset();
    mocked.pinnedInitializeMock.mockReset();
    mocked.pinnedGetContextLimitMock.mockReset();
    mocked.pinnedRefreshContextLimitMock.mockReset();
    mocked.pinnedGetContextInfoMock.mockReset();
    mocked.checkStackServicesMock.mockReset();
    mocked.getCurrentServerIdMock.mockReset();
    mocked.resolveCurrentServerIdMock.mockReset();
    mocked.loadServerRegistryMock.mockReset();
    mocked.getClientMock.mockReset();
    mocked.scopedHealthMock.mockReset();
    mocked.scopedProjectListMock.mockReset();
    mocked.scopedSessionListMock.mockReset();
    mocked.managementRunMock.mockReset();
    mocked.getBotVersionMock.mockReset();

    mocked.healthMock.mockResolvedValue({ version: "1.0.0" });
    mocked.projectListMock.mockResolvedValue([{ id: "p1" }]);
    mocked.sessionListMock.mockResolvedValue({ data: [{ id: "s1" }], cursor: { next: null } });
    mocked.getCurrentSessionMock.mockReturnValue({ id: "s1", title: "S", directory: "/repo" });
    mocked.getCurrentProjectMock.mockReturnValue({ id: "p1", worktree: "/repo", name: "Repo" });
    mocked.isTtsEnabledMock.mockReturnValue(true);
    mocked.getServerAvailabilityMock.mockReturnValue(undefined);
    mocked.fetchCurrentAgentMock.mockResolvedValue("build");
    mocked.fetchCurrentModelMock.mockReturnValue({ providerID: "openai", modelID: "gpt-5" });
    mocked.isRunningMock.mockReturnValue(false);
    mocked.getUptimeMock.mockReturnValue(null);
    mocked.getPidMock.mockReturnValue(null);
    mocked.keyboardGetContextInfoMock.mockReturnValue(null);
    mocked.keyboardGetKeyboardMock.mockReturnValue({ inline_keyboard: [] });
    mocked.pinnedIsInitializedMock.mockReturnValue(false);
    mocked.pinnedGetContextLimitMock.mockReturnValue(200000);
    mocked.pinnedRefreshContextLimitMock.mockResolvedValue(undefined);
    mocked.pinnedGetContextInfoMock.mockReturnValue(null);
    mocked.checkStackServicesMock.mockResolvedValue([
      { name: "opencode-server", running: true, healthy: true },
      { name: "telegram-bot", running: true, healthy: null },
      { name: "telegram-bot-ocsingle", running: false, healthy: null },
      { name: "cli-proxy-api", running: true, healthy: true },
      { name: "cli-tg-bot", running: false, healthy: null },
    ]);
    mocked.getCurrentServerIdMock.mockReturnValue("default");
    mocked.resolveCurrentServerIdMock.mockResolvedValue("default");
    mocked.loadServerRegistryMock.mockResolvedValue({
      getServer: vi.fn(() => ({
        id: "default",
        name: "Local",
        enabled: true,
        api: { url: "http://127.0.0.1:4096" },
        management: { mode: "stack", stackScript: "/opt/stack.sh" },
      })),
    });
    mocked.getClientMock.mockReturnValue({
      server: { info: mocked.scopedHealthMock },
      project: { list: mocked.scopedProjectListMock },
      session: { list: mocked.scopedSessionListMock },
    });
    mocked.scopedHealthMock.mockResolvedValue({ version: "2.0.0" });
    mocked.scopedProjectListMock.mockResolvedValue([{ id: "p1" }]);
    mocked.scopedSessionListMock.mockResolvedValue({ data: [{ id: "s1" }], cursor: { next: null } });
    mocked.managementRunMock.mockResolvedValue({
      success: true,
      stdout: JSON.stringify({
        services: [
          { id: "opencode-server", name: "opencode-server", enabled: true, running: true, healthy: true },
        ],
      }),
      stderr: "",
    });
    mocked.getBotVersionMock.mockResolvedValue("0.19.1-test-branch");
  });

  it("routes group-thread status response to message thread", async () => {
    const replyMock = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      chat: { id: -100, type: "supergroup" },
      message: { text: "/status", message_thread_id: 55 },
      api: {},
      reply: replyMock,
    } as unknown as Context;

    await statusCommand(ctx as never);

    expect(replyMock).toHaveBeenCalledTimes(1);
    expect(replyMock.mock.calls[0]?.[1]).toMatchObject({ message_thread_id: 55 });
  });

  it("reports no selected session in a topic without one", async () => {
    mocked.getCurrentSessionMock.mockReturnValue(null);
    const replyMock = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      chat: { id: -100, type: "supergroup" },
      message: { text: "/status", message_thread_id: 55 },
      api: {},
      reply: replyMock,
    } as unknown as Context;

    await statusCommand(ctx as never);

    expect(replyMock).toHaveBeenCalledTimes(1);
    expect(replyMock.mock.calls[0]?.[0]).toContain(t("status.session_not_selected"));
  });

  it("shows DM global overview via direct reply", async () => {
    const replyMock = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      chat: { id: 42, type: "private" },
      message: { text: "/status" },
      reply: replyMock,
      api: {},
    } as unknown as Context;

    await statusCommand(ctx as never);

    expect(replyMock).toHaveBeenCalledTimes(1);
    const message = replyMock.mock.calls[0]?.[0] as string;
    expect(message).toContain("DM");
    expect(message).toContain("Projects");
    expect(message).toContain("Sessions");
    expect(message).toContain("TTS");
    expect(message).toContain("0.19.1-test-branch");
  });

  it("includes stack services section in group status", async () => {
    const replyMock = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      chat: { id: -100, type: "supergroup" },
      message: { text: "/status", message_thread_id: 10 },
      api: {},
      reply: replyMock,
    } as unknown as Context;

    await statusCommand(ctx as never);

    const message = replyMock.mock.calls[0]?.[0] as string;
    expect(message).toContain("opencode-server");
    expect(message).toContain("telegram-bot");
    expect(message).toContain("cli-proxy-api");
    expect(message).toContain("0.19.1-test-branch");
  });

  it("includes stack services section in DM status", async () => {
    const replyMock = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      chat: { id: 42, type: "private" },
      message: { text: "/status" },
      reply: replyMock,
      api: {},
    } as unknown as Context;

    await statusCommand(ctx as never);

    const message = replyMock.mock.calls[0]?.[0] as string;
    expect(message).toContain("opencode-server");
    expect(message).toContain("telegram-bot");
  });

  it("uses selected non-default server for health and stack status", async () => {
    const stagingServer = {
      id: "staging",
      name: "Staging",
      enabled: true,
      api: { url: "https://staging.example.com" },
      management: { mode: "stack", sshAlias: "staging-box", stackScript: "/opt/stack.sh" },
    };
    mocked.getCurrentServerIdMock.mockReturnValue("staging");
    mocked.resolveCurrentServerIdMock.mockResolvedValue("staging");
    mocked.loadServerRegistryMock.mockResolvedValue({ getServer: vi.fn(() => stagingServer) });
    const replyMock = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      chat: { id: -100, type: "supergroup" },
      message: { text: "/status" },
      api: {},
      reply: replyMock,
    } as unknown as Context;

    await statusCommand(ctx as never);

    expect(mocked.getClientMock).toHaveBeenCalledWith("staging");
    expect(mocked.scopedHealthMock).toHaveBeenCalled();
    expect(mocked.managementRunMock).toHaveBeenCalledWith(stagingServer, "status");
    const message = replyMock.mock.calls[0]?.[0] as string;
    expect(message).toContain("Staging");
    expect(message).toContain("2.0.0");
  });

  it("uses local services config for a non-default local stack server", async () => {
    const localServer = {
      id: "local-dev",
      name: "Local Dev",
      enabled: true,
      api: { url: "http://127.0.0.1:4416" },
      management: { mode: "stack", stackScript: "/opt/stack.sh" },
    };
    mocked.getCurrentServerIdMock.mockReturnValue("local-dev");
    mocked.resolveCurrentServerIdMock.mockResolvedValue("local-dev");
    mocked.loadServerRegistryMock.mockResolvedValue({ getServer: vi.fn(() => localServer) });
    const replyMock = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      chat: { id: -100, type: "supergroup" },
      message: { text: "/status" },
      api: {},
      reply: replyMock,
    } as unknown as Context;

    await statusCommand(ctx as never);

    expect(mocked.checkStackServicesMock).toHaveBeenCalledTimes(1);
    expect(mocked.managementRunMock).not.toHaveBeenCalled();
  });

  it("uses stack script JSON status for a local stack server with statusFormat json", async () => {
    const jsonServer = {
      id: "local-v2",
      name: "Local OpenCode V2",
      enabled: true,
      api: { url: "http://localhost:4097" },
      management: { mode: "stack", stackScript: "/opt/stack.sh", statusFormat: "json" },
    };
    mocked.getCurrentServerIdMock.mockReturnValue("local-v2");
    mocked.resolveCurrentServerIdMock.mockResolvedValue("local-v2");
    mocked.loadServerRegistryMock.mockResolvedValue({ getServer: vi.fn(() => jsonServer) });
    mocked.managementRunMock.mockResolvedValue({
      success: true,
      stdout: JSON.stringify({
        services: [
          { id: "opencode-v2", name: "OpenCode V2 (secondary)", enabled: true, running: true, healthy: true, version: "2.0.22" },
          { id: "agentmemory", name: "AgentMemory", enabled: true, running: false, healthy: null, version: null },
        ],
      }),
      stderr: "",
    });
    const replyMock = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      chat: { id: -100, type: "supergroup" },
      message: { text: "/status" },
      api: {},
      reply: replyMock,
    } as unknown as Context;

    await statusCommand(ctx as never);

    expect(mocked.managementRunMock).toHaveBeenCalledWith(jsonServer, "status");
    expect(mocked.checkStackServicesMock).not.toHaveBeenCalled();
    const message = replyMock.mock.calls[0]?.[0] as string;
    expect(message).toContain("OpenCode V2 (secondary)");
    expect(message).toContain("v2.0.22");
    expect(message).toContain("AgentMemory");
  });

});
