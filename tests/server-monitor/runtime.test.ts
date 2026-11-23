import { beforeEach, describe, expect, it, vi } from "vitest";
import { createServerMonitorRuntime } from "../../src/server-monitor/runtime.js";
import type { ServerConfig } from "../../src/server/types.js";

const remoteServer: ServerConfig = {
  id: "server-her",
  name: "OpenCode her",
  enabled: true,
  api: { url: "https://89.167.23.99" },
  management: {
    mode: "stack",
    sshAlias: "her",
    stackScript: "/opt/opencode-stack.sh",
  },
};

const localServer: ServerConfig = {
  id: "default",
  name: "Local OpenCode",
  enabled: true,
  api: { url: "http://127.0.0.1:4416" },
  management: {
    mode: "stack",
    stackScript: "/opt/opencode-stack.sh",
  },
};

describe("server-monitor/runtime", () => {
  const checkHealth = vi.fn();
  const runFailoverCheck = vi.fn();
  const notify = vi.fn();

  beforeEach(() => {
    checkHealth.mockReset();
    runFailoverCheck.mockReset();
    notify.mockReset();
  });

  it("records a healthy first probe without notifying", async () => {
    checkHealth.mockResolvedValue(true);
    const runtime = createServerMonitorRuntime({
      listServers: async () => [localServer, remoteServer],
      checkHealth,
      runFailoverCheck,
      notify,
      biohackingServerId: "server-her",
      intervalMs: 3_600_000,
    });

    await runtime.runCheck();

    expect(checkHealth).toHaveBeenCalledTimes(1);
    expect(checkHealth).toHaveBeenCalledWith(remoteServer);
    expect(runFailoverCheck).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("reports a down transition with the biohacking failover result", async () => {
    checkHealth.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    runFailoverCheck.mockResolvedValue({
      success: true,
      output: "Current State: failover_active\nPrimary Health: DOWN\nBackup Health: OK",
    });
    const runtime = createServerMonitorRuntime({
      listServers: async () => [remoteServer],
      checkHealth,
      runFailoverCheck,
      notify,
      biohackingServerId: "server-her",
      intervalMs: 3_600_000,
    });

    await runtime.runCheck();
    await runtime.runCheck();

    expect(runFailoverCheck).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith({
      kind: "down",
      server: remoteServer,
      failover: {
        success: true,
        output: "Current State: failover_active\nPrimary Health: DOWN\nBackup Health: OK",
      },
    });
  });

  it("reports recovery and does not repeat unchanged states", async () => {
    checkHealth
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true);
    runFailoverCheck
      .mockResolvedValueOnce({ success: true, output: "Current State: failover_active" })
      .mockResolvedValueOnce({ success: true, output: "Current State: primary" });
    const runtime = createServerMonitorRuntime({
      listServers: async () => [remoteServer],
      checkHealth,
      runFailoverCheck,
      notify,
      biohackingServerId: "server-her",
      intervalMs: 3_600_000,
    });

    await runtime.runCheck();
    await runtime.runCheck();
    await runtime.runCheck();
    await runtime.runCheck();
    await runtime.runCheck();

    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenLastCalledWith({
      kind: "up",
      server: remoteServer,
      failover: { success: true, output: "Current State: primary" },
    });
  });

  it("does not overlap checks", async () => {
    let releaseHealthCheck: ((value: boolean) => void) | undefined;
    checkHealth.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          releaseHealthCheck = resolve;
        }),
    );
    const runtime = createServerMonitorRuntime({
      listServers: async () => [remoteServer],
      checkHealth,
      runFailoverCheck,
      notify,
      biohackingServerId: "server-her",
      intervalMs: 3_600_000,
    });

    const firstCheck = runtime.runCheck();
    const secondCheck = runtime.runCheck();
    await secondCheck;
    releaseHealthCheck?.(true);
    await firstCheck;

    expect(checkHealth).toHaveBeenCalledOnce();
  });

  it("notifies immediately when the first startup probe is unhealthy", async () => {
    checkHealth.mockResolvedValueOnce(false);
    const runtime = createServerMonitorRuntime({
      listServers: async () => [remoteServer],
      checkHealth,
      notify,
    });

    await runtime.runCheck();

    expect(notify).toHaveBeenCalledWith({ kind: "down", server: remoteServer });
  });

  it("repeats a down alert when the persisted deadline is due and doubles its interval", async () => {
    let availability = {
      serverId: remoteServer.id,
      unavailableSince: "2026-09-03T12:00:00.000Z",
      lastError: "Health check failed",
      notificationTargets: [],
      nextNotificationAt: "2026-09-03T12:01:00.000Z",
      notificationIntervalMs: 60_000,
      notificationsMuted: false,
    };
    const setAvailability = vi.fn((record) => {
      availability = record;
    });
    checkHealth.mockResolvedValue(false);
    const runtime = createServerMonitorRuntime({
      listServers: async () => [remoteServer],
      checkHealth,
      notify,
      now: () => Date.parse("2026-09-03T12:01:00.000Z"),
      getAvailability: () => availability,
      setAvailability,
    });

    await runtime.runCheck();

    expect(notify).toHaveBeenCalledWith({ kind: "down", server: remoteServer, reminder: true });
    expect(setAvailability).toHaveBeenCalledWith(
      expect.objectContaining({
        notificationIntervalMs: 120_000,
        nextNotificationAt: "2026-09-03T12:03:00.000Z",
      }),
    );
  });

  it("does not repeat a muted outage and still notifies recovery", async () => {
    const availability = {
      serverId: remoteServer.id,
      unavailableSince: "2026-09-03T12:00:00.000Z",
      lastError: "Health check failed",
      notificationTargets: [],
      nextNotificationAt: "2026-09-03T12:01:00.000Z",
      notificationIntervalMs: 60_000,
      notificationsMuted: true,
    };
    const clearAvailability = vi.fn();
    checkHealth.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const runtime = createServerMonitorRuntime({
      listServers: async () => [remoteServer],
      checkHealth,
      notify,
      now: () => Date.parse("2026-09-03T12:10:00.000Z"),
      getAvailability: () => availability,
      clearAvailability,
    });

    await runtime.runCheck();
    await runtime.runCheck();

    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith({ kind: "up", server: remoteServer });
    expect(clearAvailability).toHaveBeenCalledWith(remoteServer.id);
  });
});
