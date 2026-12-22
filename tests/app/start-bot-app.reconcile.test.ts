import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  reconcileMock: vi.fn(),
  loadSettingsMock: vi.fn(),
  createBotMock: vi.fn(),
  botStartMock: vi.fn(),
  flushLedgerMock: vi.fn(),
  order: [] as string[],
}));

vi.mock("../../src/bot/index.js", () => ({
  createBot: mocked.createBotMock,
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

// The General quota runtime is out of scope for topic-ledger shutdown; stub it so its
// startup notice path does not hold startBotApp under fake timers.
vi.mock("../../src/quotas/protection-runtime.js", () => ({
  setGeneralQuotaSender: () => undefined,
  armClaudeQuotaRecoveryTimer: () => undefined,
  flushGeneralQuotaNotice: async () => undefined,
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
    // A flush left hanging by a previous test must not leak into the next one.
    mocked.flushLedgerMock.mockReset();
    mocked.flushLedgerMock.mockResolvedValue(undefined);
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

  it("N-09: a hanging ledger flush does not block shutdown past the shared deadline", async () => {
    vi.useFakeTimers();
    try {
      mocked.flushLedgerMock.mockReturnValueOnce(new Promise<void>(() => {}));
      const { logger } = await import("../../src/utils/logger.js");
      const warn = vi.spyOn(logger, "warn");
      const { startBotApp } = await import("../../src/app/start-bot-app.js");
      let settled = false;
      const done = startBotApp().then(() => {
        settled = true;
      });

      await vi.advanceTimersByTimeAsync(4999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(2);
      await done;

      expect(settled).toBe(true);
      expect(warn.mock.calls.some((call) => String(call[0]).includes("ledger flush"))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("N-09: after SIGTERM the flush shares the shutdown deadline and the safety exit stays armed", async () => {
    vi.useFakeTimers();
    const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    try {
      let releaseBot: () => void = () => {};
      mocked.botStartMock.mockImplementationOnce(
        () => new Promise<void>((resolve) => {
          releaseBot = resolve;
        }),
      );
      mocked.flushLedgerMock.mockReturnValueOnce(new Promise<void>(() => {}));
      const { startBotApp } = await import("../../src/app/start-bot-app.js");
      const done = startBotApp();
      await vi.advanceTimersByTimeAsync(0);

      process.emit("SIGTERM");
      await vi.advanceTimersByTimeAsync(3000);
      releaseBot();
      await vi.advanceTimersByTimeAsync(0);
      // 3000 ms are already spent: the flush gets only the rest of the deadline, not a fresh 5000.
      await vi.advanceTimersByTimeAsync(2001);
      await done;

      expect(exitSpy).toHaveBeenCalledWith(0);
    } finally {
      exitSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});
