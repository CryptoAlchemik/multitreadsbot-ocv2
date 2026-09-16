import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { DevopsScheduler } from "../../src/devops/scheduler.js";

describe("DevopsScheduler", () => {
  let mockClient: any;
  let mockTopicManager: any;
  let scheduler: DevopsScheduler;

  beforeEach(() => {
    vi.useFakeTimers();
    mockClient = {
      watchdogCheck: vi.fn().mockResolvedValue({ healthy: true, hungProcesses: [] }),
      runWatchdogCheck: vi.fn().mockResolvedValue({ healthy: true, hungProcesses: [] }),
      status: vi.fn().mockResolvedValue({ trackedRepositoriesCount: 9, watchdogActive: true }),
      getStatus: vi.fn().mockResolvedValue({ trackedRepositoriesCount: 9, watchdogActive: true }),
    };
    mockTopicManager = {
      updatePinnedDashboard: vi.fn().mockResolvedValue(true),
      sendAlert: vi.fn().mockResolvedValue(true),
    };
    scheduler = new DevopsScheduler(mockClient, mockTopicManager, { intervalMinutes: 10 });
  });

  afterEach(() => {
    scheduler.stop();
    vi.useRealTimers();
  });

  it("runs check immediately on manual trigger", async () => {
    await scheduler.triggerCheckNow();
    expect(mockClient.watchdogCheck).toHaveBeenCalled();
    expect(mockTopicManager.updatePinnedDashboard).toHaveBeenCalled();
  });

  it("triggers alert when watchdog reports hung processes", async () => {
    mockClient.watchdogCheck.mockResolvedValueOnce({
      healthy: false,
      hungProcesses: [{ pid: 123, comm: "codegraph" }],
    });

    await scheduler.triggerCheckNow();
    expect(mockTopicManager.sendAlert).toHaveBeenCalled();
  });

  it("triggers recovery alert when condition clears", async () => {
    mockClient.watchdogCheck.mockResolvedValueOnce({
      healthy: false,
      hungProcesses: [{ pid: 123, comm: "codegraph" }],
    });
    await scheduler.triggerCheckNow();
    expect(mockTopicManager.sendAlert).toHaveBeenCalledTimes(1);

    mockClient.watchdogCheck.mockResolvedValueOnce({
      healthy: true,
      hungProcesses: [],
    });
    await scheduler.triggerCheckNow();
    expect(mockTopicManager.sendAlert).toHaveBeenCalledTimes(2);
    expect(mockTopicManager.sendAlert).toHaveBeenLastCalledWith(
      expect.stringContaining("Recovered"),
    );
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

    resolveFirstCheck!({ healthy: true, hungProcesses: [] });
    await firstPromise;
    await secondPromise;

    expect(mockClient.watchdogCheck).toHaveBeenCalledTimes(1);
  });
});
