import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  createBotMock: vi.fn(),
  botStartMock: vi.fn(),
  botStopMock: vi.fn(),
  createScheduledTaskRuntimeMock: vi.fn(),
  scheduledStartMock: vi.fn(),
  scheduledStopMock: vi.fn(),
  createServerMonitorRuntimeMock: vi.fn(),
  monitorStartMock: vi.fn(),
  monitorStopMock: vi.fn(),
  loadSettingsMock: vi.fn(),
  processManagerInitMock: vi.fn(),
  reconcileModelMock: vi.fn(),
  warmupCacheMock: vi.fn(),
  cleanupBotRuntimeMock: vi.fn(),
  startDevopsRuntimeMock: vi.fn(),
  startOrchestratorRuntimeMock: vi.fn(),
}));

vi.mock("../../src/bot/handlers/offline-queue.js", () => ({
  initOfflinePromptQueue: vi.fn(async () => undefined),
  stopOfflinePromptQueue: vi.fn(),
}));

vi.mock("../../src/bot/index.js", () => ({
  createBot: mocked.createBotMock,
  createPromptDeps: vi.fn(() => ({})),
  cleanupBotRuntime: mocked.cleanupBotRuntimeMock,
  startDevopsRuntime: mocked.startDevopsRuntimeMock,
  startOrchestratorRuntime: mocked.startOrchestratorRuntimeMock,
}));

vi.mock("../../src/scheduled-task/runtime.js", () => ({
  createScheduledTaskRuntime: mocked.createScheduledTaskRuntimeMock,
}));

vi.mock("../../src/server-monitor/index.js", () => ({
  createAppServerMonitorRuntime: mocked.createServerMonitorRuntimeMock,
}));

vi.mock("../../src/settings/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/manager.js")>();
  return {
    ...actual,
    loadSettings: mocked.loadSettingsMock,
  };
});

vi.mock("../../src/process/manager.js", () => ({
  processManager: { initialize: mocked.processManagerInitMock },
}));

vi.mock("../../src/model/manager.js", () => ({
  reconcileStoredModelSelection: mocked.reconcileModelMock,
}));

vi.mock("../../src/session/cache-manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/session/cache-manager.js")>();
  return {
    ...actual,
    warmupSessionDirectoryCache: mocked.warmupCacheMock,
  };
});

describe("app/start-bot-app server-monitor wiring", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocked.createBotMock.mockReturnValue({
      api: { getWebhookInfo: vi.fn().mockResolvedValue({ url: "" }) },
      start: mocked.botStartMock.mockResolvedValue(undefined),
      stop: mocked.botStopMock,
    });

    mocked.createScheduledTaskRuntimeMock.mockReturnValue({
      start: mocked.scheduledStartMock,
      stop: mocked.scheduledStopMock,
      runDueTasks: vi.fn(),
    });

    mocked.createServerMonitorRuntimeMock.mockReturnValue({
      start: mocked.monitorStartMock,
      stop: mocked.monitorStopMock,
      runCheck: vi.fn(),
    });

    mocked.loadSettingsMock.mockResolvedValue(undefined);
    mocked.processManagerInitMock.mockResolvedValue(undefined);
    mocked.reconcileModelMock.mockResolvedValue(undefined);
    mocked.warmupCacheMock.mockResolvedValue(undefined);
  });

  it("starts and stops server monitor when enabled", async () => {
    const { config } = await import("../../src/config.js");
    config.serverMonitor.enabled = true;

    const { startBotApp } = await import("../../src/app/start-bot-app.js");
    await startBotApp();

    expect(mocked.createServerMonitorRuntimeMock).toHaveBeenCalledOnce();
    expect(mocked.monitorStartMock).toHaveBeenCalledOnce();
    expect(mocked.monitorStopMock).toHaveBeenCalledOnce();
    expect(mocked.startDevopsRuntimeMock).toHaveBeenCalledOnce();
    expect(mocked.startOrchestratorRuntimeMock).toHaveBeenCalledOnce();
  });

  it("skips server monitor when disabled", async () => {
    const { config } = await import("../../src/config.js");
    config.serverMonitor.enabled = false;

    const { startBotApp } = await import("../../src/app/start-bot-app.js");
    await startBotApp();

    expect(mocked.createServerMonitorRuntimeMock).not.toHaveBeenCalled();
    expect(mocked.monitorStartMock).not.toHaveBeenCalled();
  });
});
