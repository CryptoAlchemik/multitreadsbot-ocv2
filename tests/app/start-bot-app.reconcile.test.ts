import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  reconcileMock: vi.fn(),
  loadSettingsMock: vi.fn(),
  createBotMock: vi.fn(),
  botStartMock: vi.fn(),
  flushLedgerMock: vi.fn(),
  order: [] as string[],
}));

vi.mock("../../src/bot/handlers/offline-queue.js", () => ({
  initOfflinePromptQueue: vi.fn(async () => undefined),
  stopOfflinePromptQueue: vi.fn(),
}));

vi.mock("../../src/bot/index.js", () => ({
  createBot: mocked.createBotMock,
  createPromptDeps: vi.fn(() => ({})),
  cleanupBotRuntime: vi.fn(),
  startDevopsRuntime: vi.fn(),
  startOrchestratorRuntime: vi.fn(),
}));

vi.mock("../../src/scheduled-task/runtime.js", () => ({
  createScheduledTaskRuntime: vi.fn(() => ({ start: vi.fn(), stop: vi.fn(), runDueTasks: vi.fn() })),
}));

vi.mock("../../src/server-monitor/index.js", () => ({
  createAppServerMonitorRuntime: vi.fn(),
}));

vi.mock("../../src/settings/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/manager.js")>();
  return {
    ...actual,
    loadSettings: mocked.loadSettingsMock,
  };
});

vi.mock("../../src/topic/reconcile-startup.js", () => ({
  reconcileTopicBindingsOnStartup: mocked.reconcileMock,
}));

vi.mock("../../src/settings/topic-ledger.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/topic-ledger.js")>();
  return { ...actual, flushTopicLedgerWrites: mocked.flushLedgerMock };
});

vi.mock("../../src/process/manager.js", () => ({
  processManager: { initialize: vi.fn().mockResolvedValue(undefined) },
}));

vi.mock("../../src/model/manager.js", () => ({
  reconcileStoredModelSelection: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../src/session/cache-manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/session/cache-manager.js")>();
  return { ...actual, warmupSessionDirectoryCache: vi.fn().mockResolvedValue(undefined) };
});

describe("startBotApp topic ledger reconcile", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocked.order.length = 0;
    mocked.loadSettingsMock.mockImplementation(async () => {
      mocked.order.push("loadSettings");
    });
    mocked.reconcileMock.mockImplementation(async () => {
      mocked.order.push("reconcile");
      return { restored: [], lost: [], unknown: [] };
    });
    mocked.createBotMock.mockImplementation(() => {
      mocked.order.push("createBot");
      return {
        api: { getWebhookInfo: vi.fn().mockResolvedValue({ url: "" }), deleteWebhook: vi.fn() },
        start: mocked.botStartMock.mockImplementation(async () => {
          mocked.order.push("botStart");
        }),
        stop: vi.fn(),
      };
    });
  });

  it("runs reconcile after settings load and before the bot starts receiving messages", async () => {
    const { startBotApp } = await import("../../src/app/start-bot-app.js");

    await startBotApp();

    expect(mocked.reconcileMock).toHaveBeenCalledOnce();
    const order = mocked.order;
    expect(order.indexOf("loadSettings")).toBeLessThan(order.indexOf("reconcile"));
    expect(order.indexOf("reconcile")).toBeLessThan(order.indexOf("botStart"));
  });

  it("does not stop startup when reconcile throws, and logs a WARN", async () => {
    mocked.reconcileMock.mockRejectedValueOnce(new Error("ledger unreadable"));
    const { logger } = await import("../../src/utils/logger.js");
    const warn = vi.spyOn(logger, "warn");
    const { startBotApp } = await import("../../src/app/start-bot-app.js");

    await expect(startBotApp()).resolves.toBeUndefined();

    expect(mocked.botStartMock).toHaveBeenCalledOnce();
    expect(warn.mock.calls.some((call) => String(call[0]).includes("reconcile"))).toBe(true);
  });

  it("N-05: flushes pending ledger writes after the bot stops", async () => {
    mocked.botStartMock.mockImplementationOnce(async () => {
      mocked.order.push("botStart");
    });
    const { startBotApp } = await import("../../src/app/start-bot-app.js");

    await startBotApp();

    expect(mocked.flushLedgerMock).toHaveBeenCalledOnce();
  });
});
