import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { DevopsScheduler } from "../../src/devops/scheduler.js";
import { resetRuntimeLocale, setRuntimeLocale, t } from "../../src/i18n/index.js";

describe("DevopsScheduler", () => {
  let mockClient: any;
  let mockTopicManager: any;
  let scheduler: DevopsScheduler;

  beforeEach(() => {
    setRuntimeLocale("en");
    vi.useFakeTimers();
    mockClient = {
      watchdogCheck: vi.fn().mockResolvedValue({ healthy: true, events: [] }),
      status: vi.fn().mockResolvedValue({ projects: 9, watchdogConfigPresent: true }),
    };
    mockTopicManager = {
      updatePinnedDashboard: vi.fn().mockResolvedValue(true),
      sendAlert: vi.fn().mockResolvedValue(true),
    };
    scheduler = new DevopsScheduler(mockClient, mockTopicManager, { checkIntervalMinutes: 10 });
  });

  afterEach(() => {
    scheduler.stop();
    vi.useRealTimers();
    resetRuntimeLocale();
  });

  it("runs check immediately on manual trigger", async () => {
    await scheduler.triggerCheckNow();
    expect(mockClient.watchdogCheck).toHaveBeenCalled();
    expect(mockTopicManager.updatePinnedDashboard).toHaveBeenCalled();
  });

  it("triggers alert when watchdog reports hung processes", async () => {
    mockClient.watchdogCheck.mockResolvedValueOnce({
      healthy: false,
      events: [{ action: "degraded", kind: "codegraph", pid: 123, reasons: ["cpu"] }],
    });

    await scheduler.triggerCheckNow();
    expect(mockTopicManager.sendAlert).toHaveBeenCalled();
  });

  it("explains live watchdog action semantics in English and Russian", () => {
    expect(t("devops.check.findings_details", { count: 1, findings: "finding" }, "en")).toContain(
      "3+ checks, auto-restart disabled",
    );
    expect(t("devops.check.findings_details", { count: 1, findings: "finding" }, "ru")).toContain(
      "3+ проверок, автоперезапуск выключен",
    );
  });

  it("triggers recovery alert when condition clears", async () => {
    mockClient.watchdogCheck.mockResolvedValueOnce({
      healthy: false,
      events: [{ action: "degraded", kind: "codegraph", pid: 123, reasons: ["cpu"] }],
    });
    await scheduler.triggerCheckNow();
    expect(mockTopicManager.sendAlert).toHaveBeenCalledTimes(1);

    mockClient.watchdogCheck.mockResolvedValueOnce({
      healthy: true,
      events: [],
    });
    await scheduler.triggerCheckNow();
    expect(mockTopicManager.sendAlert).toHaveBeenCalledTimes(2);
    expect(mockTopicManager.sendAlert).toHaveBeenLastCalledWith(
      expect.stringContaining("recovered"),
    );
  });

  it("does not repeat alerts while findings stay the same", async () => {
    const finding = {
      healthy: false,
      events: [{ action: "log", kind: "opencode-serve", pid: 1, reasons: ["age"] }],
    };
    mockClient.watchdogCheck.mockResolvedValueOnce(finding).mockResolvedValueOnce(finding);

    await scheduler.triggerCheckNow();
    await scheduler.triggerCheckNow();

    expect(mockTopicManager.sendAlert).toHaveBeenCalledTimes(1);
    expect(mockTopicManager.sendAlert).toHaveBeenCalledWith(
      expect.stringContaining("<code>opencode-serve</code>"),
    );
  });

  it("alerts on action changes but ignores consecutive-count growth", async () => {
    const event = { action: "degraded", kind: "engine", pid: 1, reasons: ["age"], consecutive: 2 };
    mockClient.watchdogCheck
      .mockResolvedValueOnce({ healthy: false, events: [event] })
      .mockResolvedValueOnce({ healthy: false, events: [{ ...event, consecutive: 3 }] })
      .mockResolvedValueOnce({
        healthy: false,
        events: [{ ...event, action: "restart_blocked", consecutive: 4 }],
      });

    await scheduler.triggerCheckNow();
    await scheduler.triggerCheckNow();
    expect(mockTopicManager.sendAlert).toHaveBeenCalledTimes(1);
    await scheduler.triggerCheckNow();
    expect(mockTopicManager.sendAlert).toHaveBeenCalledTimes(2);
  });

  it("runs periodically when started", async () => {
    scheduler.start();
    expect(mockClient.watchdogCheck).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(mockClient.watchdogCheck).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(mockClient.watchdogCheck).toHaveBeenCalledTimes(2);
  });

  it("does not run concurrent checks", async () => {
    let resolveFirstCheck: (val: any) => void;
    mockClient.watchdogCheck.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirstCheck = resolve;
        }),
    );

    const firstPromise = scheduler.triggerCheckNow();
    const secondPromise = scheduler.triggerCheckNow();

    resolveFirstCheck!({ healthy: true, events: [] });
    await firstPromise;
    await secondPromise;

    expect(mockClient.watchdogCheck).toHaveBeenCalledTimes(1);
  });
});
