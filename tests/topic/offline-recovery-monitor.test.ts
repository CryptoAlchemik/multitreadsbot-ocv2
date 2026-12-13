import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  RECOVERY_PROBE_INITIAL_INTERVAL_MS,
  RECOVERY_PROBE_MAX_INTERVAL_MS,
  RECOVERY_PROBE_TIMEOUT_MS,
  RECOVERY_SUCCESS_THRESHOLD,
  RECOVERY_IDLE_OUTAGE_TTL_MS,
  createRecoveryMonitor,
} from "../../src/topic/offline-recovery-monitor.js";

type Probe = (serverId: string) => Promise<boolean>;

function setup(probe: Probe, hasPending = () => true) {
  const onRecovered = vi.fn(async () => {});
  const monitor = createRecoveryMonitor({ probe, hasPending, onRecovered });
  return { monitor, onRecovered };
}

describe("offline recovery monitor", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses the registered limits L-28/L-29/L-30/L-27", () => {
    expect(RECOVERY_PROBE_INITIAL_INTERVAL_MS).toBe(10_000);
    expect(RECOVERY_PROBE_MAX_INTERVAL_MS).toBe(60_000);
    expect(RECOVERY_PROBE_TIMEOUT_MS).toBe(5_000);
    expect(RECOVERY_SUCCESS_THRESHOLD).toBe(2);
    expect(RECOVERY_IDLE_OUTAGE_TTL_MS).toBe(24 * 60 * 60 * 1000);
  });

  it("does not declare recovery after one success; declares it after L-30 consecutive successes", async () => {
    const probe = vi.fn(async () => true);
    const { monitor, onRecovered } = setup(probe);
    monitor.noteOutage("default");

    await vi.advanceTimersByTimeAsync(RECOVERY_PROBE_INITIAL_INTERVAL_MS);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(onRecovered).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(RECOVERY_PROBE_INITIAL_INTERVAL_MS);
    expect(probe).toHaveBeenCalledTimes(2);
    expect(onRecovered).toHaveBeenCalledTimes(1);
    expect(onRecovered).toHaveBeenCalledWith("default");
    expect(monitor.isOutageOpen("default")).toBe(false);
    monitor.stop();
  });

  it("resets the success counter on success-failure-success", async () => {
    const results = [true, false, true, true];
    const probe = vi.fn(async () => results.shift() ?? true);
    const { monitor, onRecovered } = setup(probe);
    monitor.noteOutage("default");

    await monitor.checkNow("default"); // success 1
    await monitor.checkNow("default"); // failure -> reset
    await monitor.checkNow("default"); // success 1
    expect(onRecovered).not.toHaveBeenCalled();
    await monitor.checkNow("default"); // success 2
    expect(onRecovered).toHaveBeenCalledTimes(1);
    monitor.stop();
  });

  it("runs one probe per server at a time (single-flight)", async () => {
    let release: (value: boolean) => void = () => {};
    const probe = vi.fn(() => new Promise<boolean>((resolve) => { release = resolve; }));
    const { monitor } = setup(probe);
    monitor.noteOutage("default");

    const first = monitor.checkNow("default");
    const second = monitor.checkNow("default");
    const third = monitor.checkNow("default");
    expect(probe).toHaveBeenCalledTimes(1);
    release(true);
    await Promise.all([first, second, third]);
    monitor.stop();
  });

  it("counts a probe that hangs longer than L-29 as a failure", async () => {
    const results: Array<"hang" | boolean> = [true, "hang", true];
    const probe = vi.fn(async () => {
      const next = results.shift() ?? true;
      if (next === "hang") {
        return await new Promise<boolean>(() => {});
      }
      return next;
    });
    const { monitor, onRecovered } = setup(probe);
    monitor.noteOutage("default");

    await monitor.checkNow("default");
    const hanging = monitor.checkNow("default");
    await vi.advanceTimersByTimeAsync(RECOVERY_PROBE_TIMEOUT_MS);
    await hanging;
    await monitor.checkNow("default");
    // success, timeout (reset), success: still only one success in a row.
    expect(onRecovered).not.toHaveBeenCalled();
    monitor.stop();
  });

  it("backs off exponentially on failures up to the upper bound", async () => {
    const probe = vi.fn(async () => false);
    const { monitor } = setup(probe);
    monitor.noteOutage("default");

    await vi.advanceTimersByTimeAsync(10_000);
    expect(probe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(probe).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(probe).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(probe).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(probe).toHaveBeenCalledTimes(5);
    monitor.stop();
  });

  it("closes the outage and stops probing when the queue is empty for longer than L-27", async () => {
    const probe = vi.fn(async () => false);
    const { monitor } = setup(probe, () => false);
    monitor.noteOutage("default");

    await vi.advanceTimersByTimeAsync(RECOVERY_IDLE_OUTAGE_TTL_MS + RECOVERY_PROBE_MAX_INTERVAL_MS * 2);
    expect(monitor.isOutageOpen("default")).toBe(false);
    const calls = probe.mock.calls.length;
    await vi.advanceTimersByTimeAsync(RECOVERY_PROBE_MAX_INTERVAL_MS * 5);
    expect(probe.mock.calls.length).toBe(calls);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("calls onIdleClosed once when the idle TTL closes an outage, and not on recovery", async () => {
    const idleClosed = vi.fn();
    const monitor = createRecoveryMonitor({
      probe: vi.fn(async () => false),
      hasPending: () => false,
      onRecovered: vi.fn(async () => {}),
      onIdleClosed: idleClosed,
    });
    monitor.noteOutage("default");
    await vi.advanceTimersByTimeAsync(RECOVERY_IDLE_OUTAGE_TTL_MS + RECOVERY_PROBE_MAX_INTERVAL_MS * 2);
    expect(idleClosed).toHaveBeenCalledTimes(1);
    expect(idleClosed).toHaveBeenCalledWith("default");

    const recoveredProbe = vi.fn(async () => true);
    const recoveredIdle = vi.fn();
    const recovering = createRecoveryMonitor({
      probe: recoveredProbe,
      hasPending: () => true,
      onRecovered: vi.fn(async () => {}),
      onIdleClosed: recoveredIdle,
    });
    recovering.noteOutage("other");
    await vi.advanceTimersByTimeAsync(RECOVERY_PROBE_INITIAL_INTERVAL_MS * 4);
    expect(recoveredIdle).not.toHaveBeenCalled();
    recovering.stop();
  });

  it("treats the SSE hint as 'check now', not as proof of recovery", async () => {
    const probe = vi.fn(async () => true);
    const { monitor, onRecovered } = setup(probe);
    monitor.noteOutage("default");
    await monitor.hint("default");
    expect(probe).toHaveBeenCalledTimes(1);
    expect(onRecovered).not.toHaveBeenCalled();
    monitor.stop();
  });

  it("stop() clears every timer", () => {
    const { monitor } = setup(vi.fn(async () => false));
    monitor.noteOutage("a");
    monitor.noteOutage("b");
    monitor.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});
