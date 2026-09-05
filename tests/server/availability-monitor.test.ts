import { describe, expect, it, vi } from "vitest";
import { RemoteServerAvailabilityMonitor } from "../../src/server/availability-monitor.js";

const remoteServer = {
  id: "remote",
  name: "Remote",
  enabled: true,
  api: { url: "https://remote.example.com" },
  management: { mode: "stack" as const, sshAlias: "remote", stackScript: "/opt/stack.sh" },
};

describe("RemoteServerAvailabilityMonitor", () => {
  it("probes only enabled unavailable SSH-managed stack servers", async () => {
    // Given: enabled remote, disabled remote, and local unavailable servers.
    const probe = vi.fn().mockResolvedValue(true);
    const record = {
      serverId: "remote",
      unavailableSince: "2026-09-03T12:00:00.000Z",
      lastError: "Connection timed out",
      notificationTargets: [],
    };
    const monitor = new RemoteServerAvailabilityMonitor({
      loadRegistry: async () => ({
        getServers: () => [
          remoteServer,
          { ...remoteServer, id: "disabled", enabled: false },
          { ...remoteServer, id: "local", management: { mode: "stack" as const, stackScript: "/opt/stack.sh" } },
        ],
      }),
      getUnavailableServerIds: () => ["remote", "disabled", "local"],
      getAvailability: (serverId) => (serverId === "remote" ? record : undefined),
      probe,
      sendRecovery: vi.fn(),
      setInterval: vi.fn(),
      clearInterval: vi.fn(),
    });

    // When: monitoring runs once.
    await monitor.runOnce();

    // Then: only the enabled remote server is probed.
    expect(probe).toHaveBeenCalledTimes(1);
    expect(probe).toHaveBeenCalledWith(remoteServer);
  });

  it("starts one four-hour interval and clears it on stop", () => {
    // Given: fake scheduler functions.
    const setInterval = vi.fn().mockReturnValue(42);
    const clearInterval = vi.fn();
    const monitor = new RemoteServerAvailabilityMonitor({
      loadRegistry: vi.fn(),
      getUnavailableServerIds: vi.fn(),
      getAvailability: vi.fn(),
      probe: vi.fn(),
      sendRecovery: vi.fn(),
      setInterval,
      clearInterval,
    });

    // When: start is called twice, then stop.
    monitor.start();
    monitor.start();
    monitor.stop();

    // Then: a single four-hour interval is cleared.
    expect(setInterval).toHaveBeenCalledTimes(1);
    expect(setInterval).toHaveBeenCalledWith(expect.any(Function), 14_400_000);
    expect(clearInterval).toHaveBeenCalledWith(42);
  });

  it("sends recovery to saved notification targets", async () => {
    // Given: a probe that restores a server with an outage target.
    const record = {
      serverId: "remote",
      unavailableSince: "2026-09-03T12:00:00.000Z",
      lastError: "Connection timed out",
      notificationTargets: [{ chatId: -100, threadId: null }],
    };
    const sendRecovery = vi.fn().mockResolvedValue(undefined);
    const monitor = new RemoteServerAvailabilityMonitor({
      loadRegistry: async () => ({ getServers: () => [remoteServer] }),
      getUnavailableServerIds: () => ["remote"],
      getAvailability: () => record,
      probe: vi.fn().mockResolvedValue(true),
      sendRecovery,
      setInterval: vi.fn(),
      clearInterval: vi.fn(),
    });

    // When: the monitor finds the successful probe.
    await monitor.runOnce();

    // Then: the saved target receives the recovery notification request.
    expect(sendRecovery).toHaveBeenCalledWith(remoteServer, record);
  });
});
