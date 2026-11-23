import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkServerHealth,
  createAppServerMonitorRuntime,
  resolvePrimaryNotificationChatId,
} from "../../src/server-monitor/index.js";
import { config } from "../../src/config.js";
import type { ServerConfig } from "../../src/server/types.js";

const mocked = vi.hoisted(() => ({
  getClientForServerMock: vi.fn(),
  getKnownGroupChatIdsMock: vi.fn(),
  getServerAvailabilityMock: vi.fn(),
  setServerUnavailableMock: vi.fn(),
  clearServerUnavailableMock: vi.fn(),
  loadServerRegistryMock: vi.fn(),
}));

vi.mock("../../src/server/client-scope.js", () => ({
  getClientForServer: mocked.getClientForServerMock,
}));

vi.mock("../../src/settings/manager.js", () => ({
  getKnownGroupChatIds: mocked.getKnownGroupChatIdsMock,
  getServerAvailability: mocked.getServerAvailabilityMock,
  setServerUnavailable: mocked.setServerUnavailableMock,
  clearServerUnavailable: mocked.clearServerUnavailableMock,
}));

vi.mock("../../src/server/registry.js", () => ({
  loadServerRegistry: mocked.loadServerRegistryMock,
}));

describe("server-monitor/index", () => {
  beforeEach(() => {
    mocked.getClientForServerMock.mockReset();
    mocked.getKnownGroupChatIdsMock.mockReset();
    mocked.loadServerRegistryMock.mockReset();
  });

  it("resolves primary chat ID from config when present", () => {
    config.telegram.primaryChatId = -100999888;
    mocked.getKnownGroupChatIdsMock.mockReturnValue([-100111222]);

    expect(resolvePrimaryNotificationChatId()).toBe(-100999888);
  });

  it("falls back to the first known group chat ID when config is unset", () => {
    config.telegram.primaryChatId = undefined;
    mocked.getKnownGroupChatIdsMock.mockReturnValue([-100111222, -100333444]);

    expect(resolvePrimaryNotificationChatId()).toBe(-100111222);
  });

  it("returns null when no primary or known group chats exist", () => {
    config.telegram.primaryChatId = undefined;
    mocked.getKnownGroupChatIdsMock.mockReturnValue([]);

    expect(resolvePrimaryNotificationChatId()).toBeNull();
  });

  it("checks server health via scoped OpenCode client", async () => {
    mocked.getClientForServerMock.mockResolvedValue({
      client: {
        server: {
          info: vi.fn().mockResolvedValue({ version: "2.0.22" }),
        },
      },
    });

    const isHealthy = await checkServerHealth({
      id: "server-her",
      name: "her",
      enabled: true,
      api: { url: "https://89.167.23.99" },
      management: { mode: "external" },
    } as ServerConfig);

    expect(isHealthy).toBe(true);
  });

  it("treats health check API errors as unhealthy", async () => {
    mocked.getClientForServerMock.mockResolvedValue({
      client: {
        server: {
          info: vi.fn().mockRejectedValue(new Error("connection timeout")),
        },
      },
    });

    const isHealthy = await checkServerHealth({
      id: "server-her",
      name: "her",
      enabled: true,
      api: { url: "https://89.167.23.99" },
      management: { mode: "external" },
    } as ServerConfig);

    expect(isHealthy).toBe(false);
  });

  it("creates app server monitor runtime wired to bot API", () => {
    const runtime = createAppServerMonitorRuntime({ api: {} } as never);
    expect(runtime).toBeDefined();
    expect(typeof runtime.start).toBe("function");
    expect(typeof runtime.stop).toBe("function");
    expect(typeof runtime.runCheck).toBe("function");
    expect(mocked.getServerAvailabilityMock).not.toHaveBeenCalled();
  });
});
