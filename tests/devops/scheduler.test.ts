import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { DevopsScheduler } from "../../src/devops/scheduler.js";
import { resetRuntimeLocale, setRuntimeLocale, t } from "../../src/i18n/index.js";
import { renderWatchdogFinding } from "../../src/devops/formatter.js";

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
    scheduler = new DevopsScheduler(mockClient, mockTopicManager, { checkIntervalMinutes: 10 }, {
      tick: async () => {},
    });
  });

  afterEach(() => {
    scheduler.stop();
    vi.useRealTimers();
    resetRuntimeLocale();
  });

  it("still runs alert outbox delivery when the watchdog check throws", async () => {
    const tick = vi.fn(async () => {});
    scheduler.stop();
    scheduler = new DevopsScheduler(mockClient, mockTopicManager, { checkIntervalMinutes: 10 }, { tick });
    mockClient.watchdogCheck.mockRejectedValueOnce(new Error("watchdog down"));

    await expect(scheduler.triggerCheckNow()).rejects.toThrow("watchdog down");
    expect(tick).toHaveBeenCalledTimes(1);
  });

  it("still runs the watchdog check when alert outbox delivery throws", async () => {
    const tick = vi.fn(async () => {
      throw new Error("outbox down");
    });
    scheduler.stop();
    scheduler = new DevopsScheduler(mockClient, mockTopicManager, { checkIntervalMinutes: 10 }, { tick });

    await scheduler.triggerCheckNow();
    expect(mockClient.watchdogCheck).toHaveBeenCalledTimes(1);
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

  it("alerts when the pid changes for an otherwise identical finding", async () => {
    const event = { action: "restart", kind: "engine", reasons: ["rss"] };
    mockClient.watchdogCheck
      .mockResolvedValueOnce({ healthy: false, events: [{ ...event, pid: 1, consecutive: 3 }] })
      .mockResolvedValueOnce({ healthy: false, events: [{ ...event, pid: 2, consecutive: 4 }] });

    await scheduler.triggerCheckNow();
    await scheduler.triggerCheckNow();

    expect(mockTopicManager.sendAlert).toHaveBeenCalledTimes(2);
  });

  it("localizes finding counts and action markers for English and Russian", () => {
    const event = { action: "restart", kind: "engine", pid: 1, reasons: ["rss"], consecutive: 7 };

    expect(renderWatchdogFinding(event)).toContain("🔄");
    expect(renderWatchdogFinding(event)).toContain("7 consecutive checks (14 min)");
    setRuntimeLocale("ru");
    expect(renderWatchdogFinding(event)).toContain("7 проверок подряд (14 мин)");
    expect(renderWatchdogFinding({ ...event, consecutive: undefined })).not.toContain("14");
  });

  it("marks restart outcomes and leaves unknown actions unmarked", () => {
    const event = { kind: "engine", pid: 1, reasons: [] };
    expect(renderWatchdogFinding({ ...event, action: "restart_failed" })).toContain("❌");
    expect(renderWatchdogFinding({ ...event, action: "restart_skipped" })).toContain("⏭");
    expect(renderWatchdogFinding({ ...event, action: "restart_blocked" })).toContain("⛔");
    expect(renderWatchdogFinding({ ...event, action: "new_action" })).not.toContain("🔄");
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

    await vi.waitFor(() => expect(mockClient.watchdogCheck).toHaveBeenCalledTimes(1));
    resolveFirstCheck!({ healthy: true, events: [] });
    await firstPromise;
    await secondPromise;

    expect(mockClient.watchdogCheck).toHaveBeenCalledTimes(1);
  });

  it("alerts when dynamic-model reports errors and recovers when healthy", async () => {
    mockClient.dynamicModelCheck = vi.fn().mockResolvedValueOnce({
      healthy: false,
      status: "failed",
      errors: [{ source: "plugin", level: "error", message: "Boom error" }],
      newModels: [],
      totalModels: 10,
    }).mockResolvedValueOnce({
      healthy: true,
      status: "active",
      errors: [],
      newModels: [],
      totalModels: 10,
    });

    await scheduler.triggerCheckNow();
    expect(mockTopicManager.sendAlert).toHaveBeenCalledWith(
      expect.stringContaining("Проблема в работе плагина dynamic-model"),
    );

    await scheduler.triggerCheckNow();
    expect(mockTopicManager.sendAlert).toHaveBeenCalledWith(
      expect.stringContaining("восстановлен"),
    );
  });

  it("alerts with inline research keyboard when new models are detected", async () => {
    mockClient.dynamicModelCheck = vi.fn().mockResolvedValueOnce({
      healthy: true,
      status: "active",
      errors: [],
      newModels: ["gemini-4-carbon-high"],
      totalModels: 11,
    });

    // Mock getDevopsSettings to return active topic
    const settingsMod = await import("../../src/settings/manager.js");
    vi.spyOn(settingsMod, "getDevopsSettings").mockReturnValue({
      enabled: true,
      checkIntervalMinutes: 10,
      chatId: -1001,
      threadId: 1720,
    });

    await scheduler.triggerCheckNow();

    expect(mockTopicManager.sendAlert).toHaveBeenCalledWith(
      expect.stringContaining("Обнаружены новые модели CliProxy:"),
      expect.objectContaining({
        inline_keyboard: expect.arrayContaining([
          expect.arrayContaining([
            expect.objectContaining({ text: expect.stringContaining("Исследовать лимиты моделей") }),
          ]),
        ]),
      }),
      expect.any(Function),
    );
  });
});
