import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  startPermissionRecovery: vi.fn(),
  stopPermissionRecovery: vi.fn(),
  startQuestionRecovery: vi.fn(),
  stopQuestionRecovery: vi.fn(),
}));

vi.mock("../../src/bot/permission-recovery.js", () => ({
  notePermissionDirectory: vi.fn(),
  recoverPendingPermissions: vi.fn(),
  startPermissionRecovery: mocked.startPermissionRecovery,
  stopPermissionRecovery: mocked.stopPermissionRecovery,
}));

vi.mock("../../src/bot/question-recovery.js", () => ({
  recoverPendingQuestions: vi.fn(),
  startQuestionRecovery: mocked.startQuestionRecovery,
  stopQuestionRecovery: mocked.stopQuestionRecovery,
}));

describe("bot permission recovery wiring", () => {
  beforeEach(() => {
    mocked.startPermissionRecovery.mockReset();
    mocked.stopPermissionRecovery.mockReset();
    mocked.startQuestionRecovery.mockReset();
    mocked.stopQuestionRecovery.mockReset();
  });

  it("starts periodic recovery in createBot and stops it on runtime cleanup", async () => {
    const { createBot, cleanupBotRuntime } = await import("../../src/bot/index.js");

    createBot();
    expect(mocked.startPermissionRecovery).toHaveBeenCalledTimes(1);
    expect(mocked.startPermissionRecovery).toHaveBeenCalledWith(expect.any(Function));

    expect(mocked.startQuestionRecovery).toHaveBeenCalledTimes(1);
    expect(mocked.startQuestionRecovery).toHaveBeenCalledWith(expect.any(Function), expect.any(Function));

    cleanupBotRuntime("test");
    expect(mocked.stopPermissionRecovery).toHaveBeenCalledTimes(1);
    expect(mocked.stopQuestionRecovery).toHaveBeenCalledTimes(1);
  }, 15_000);
});
