import { describe, expect, it, vi } from "vitest";
import type { ServerConfig } from "../../src/server/types.js";
import { RemoteServerAvailabilityManager } from "../../src/server/availability.js";

const remoteServer: ServerConfig = {
  id: "staging",
  name: "Staging",
  enabled: true,
  api: { url: "https://staging.example.com" },
  management: { mode: "stack", sshAlias: "staging-box", stackScript: "/opt/stack.sh" },
};

const unavailableRecord = {
  serverId: "staging",
  unavailableSince: "2026-09-03T12:00:00.000Z",
  lastError: "Connection timed out",
  notificationTargets: [{ chatId: -100, threadId: null }],
};

describe("RemoteServerAvailabilityManager", () => {
  it("marks a remote server unavailable after exactly five failed attempts", async () => {
    // Given: failed SSH operations and virtual delay.
    const run = vi.fn().mockResolvedValue({ success: false, error: "Connection timed out" });
    const sleep = vi.fn().mockResolvedValue(undefined);
    const setUnavailable = vi.fn();
    const manager = new RemoteServerAvailabilityManager({
      run,
      runService: vi.fn(),
      sleep,
      now: () => new Date("2026-09-03T12:00:00.000Z"),
      getAvailability: () => undefined,
      setUnavailable,
      clearUnavailable: vi.fn(),
      notifyUnavailable: vi.fn(),
    });

    // When: a restart runs.
    const result = await manager.run(remoteServer, "restart", { chatId: -100, threadId: null });

    // Then: it performs five attempts with exponential waits.
    expect(result.kind).toBe("unavailable");
    expect(run).toHaveBeenCalledTimes(5);
    expect(sleep).toHaveBeenNthCalledWith(1, 60_000);
    expect(sleep).toHaveBeenNthCalledWith(2, 120_000);
    expect(sleep).toHaveBeenNthCalledWith(3, 240_000);
    expect(sleep).toHaveBeenNthCalledWith(4, 480_000);
    expect(setUnavailable).toHaveBeenCalledTimes(1);
  });

  it("does not invoke SSH for an already unavailable server", async () => {
    // Given: persisted unavailability.
    const runService = vi.fn();
    const manager = new RemoteServerAvailabilityManager({
      run: vi.fn(),
      runService,
      sleep: vi.fn(),
      now: () => new Date(),
      getAvailability: () => unavailableRecord,
      setUnavailable: vi.fn(),
      clearUnavailable: vi.fn(),
      notifyUnavailable: vi.fn(),
    });

    // When: a service restart is requested.
    const result = await manager.runService(remoteServer, "restart", "agentmemory", { chatId: -100, threadId: null });

    // Then: no SSH operation runs.
    expect(result).toEqual({ kind: "unavailable", record: unavailableRecord });
    expect(runService).not.toHaveBeenCalled();
  });

  it("adds a new notification target without starting SSH for an unavailable server", async () => {
    // Given: an unavailable server first used from another group.
    const setUnavailable = vi.fn();
    const notifyUnavailable = vi.fn().mockResolvedValue(undefined);
    const run = vi.fn();
    const manager = new RemoteServerAvailabilityManager({
      run,
      runService: vi.fn(),
      sleep: vi.fn(),
      now: () => new Date(),
      getAvailability: () => unavailableRecord,
      setUnavailable,
      clearUnavailable: vi.fn(),
      notifyUnavailable,
    });

    // When: a command originates from a second group.
    const result = await manager.run(remoteServer, "status", { chatId: -200, threadId: 42 });

    // Then: recovery remembers the second General topic without SSH work.
    expect(result.kind).toBe("unavailable");
    expect(run).not.toHaveBeenCalled();
    expect(setUnavailable).toHaveBeenCalledWith(
      expect.objectContaining({
        notificationTargets: [
          { chatId: -100, threadId: null },
          { chatId: -200, threadId: null },
        ],
      }),
    );
    expect(notifyUnavailable).toHaveBeenCalledWith(remoteServer, { chatId: -200, threadId: 42 });
  });

  it("clears unavailable state after a successful single recovery probe", async () => {
    // Given: an unavailable remote server and a successful status operation.
    const clearUnavailable = vi.fn();
    const run = vi.fn().mockResolvedValue({ success: true, stdout: "{}", stderr: "" });
    const manager = new RemoteServerAvailabilityManager({
      run,
      runService: vi.fn(),
      sleep: vi.fn(),
      now: () => new Date(),
      getAvailability: () => unavailableRecord,
      setUnavailable: vi.fn(),
      clearUnavailable,
      notifyUnavailable: vi.fn(),
    });

    // When: the monitor performs its one-attempt probe.
    const recovered = await manager.probe(remoteServer);

    // Then: it clears persisted unavailability without retrying.
    expect(recovered).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(remoteServer, "status");
    expect(clearUnavailable).toHaveBeenCalledWith("staging");
  });
});
