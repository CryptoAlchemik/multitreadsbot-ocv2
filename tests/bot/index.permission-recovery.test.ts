import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  startPermissionRecovery: vi.fn(),
  stopPermissionRecovery: vi.fn(),
}));

vi.mock("../../src/bot/permission-recovery.js", () => ({
  notePermissionDirectory: vi.fn(),
  recoverPendingPermissions: vi.fn(),
  startPermissionRecovery: mocked.startPermissionRecovery,
  stopPermissionRecovery: mocked.stopPermissionRecovery,
}));

describe("bot permission recovery wiring", () => {
  beforeEach(() => {
    mocked.startPermissionRecovery.mockReset();
    mocked.stopPermissionRecovery.mockReset();
  });

  it("starts periodic recovery in createBot and stops it on runtime cleanup", async () => {
    const { createBot, cleanupBotRuntime } = await import("../../src/bot/index.js");

    createBot();
    expect(mocked.startPermissionRecovery).toHaveBeenCalledTimes(1);
    expect(mocked.startPermissionRecovery).toHaveBeenCalledWith(expect.any(Function));

    cleanupBotRuntime("test");
    expect(mocked.stopPermissionRecovery).toHaveBeenCalledTimes(1);
  }, 15_000);
});
