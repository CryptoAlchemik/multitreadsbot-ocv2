import { beforeEach, describe, expect, it, vi } from "vitest";

const loggerMocks = vi.hoisted(() => ({
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock("../../src/utils/logger.js", () => ({ logger: loggerMocks }));

import { safeBackgroundTask } from "../../src/utils/safe-background-task.js";

describe("safeBackgroundTask", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not log the original task error when onError throws and logError is false", async () => {
    const taskError = new Error("request failed", { cause: new Error("SECRET_HOOK") });
    safeBackgroundTask({
      taskName: "assistant.delivery.reconcile",
      logError: false,
      task: async () => {
        throw taskError;
      },
      onError: (error) => {
        expect(error).toBe(taskError);
        throw new Error("hook callback failed", { cause: error });
      },
    });

    await vi.waitFor(() => {
      const logged = Object.values(loggerMocks).flatMap((logger) => logger.mock.calls);
      const serialized = JSON.stringify(logged, (_key, value: unknown) =>
        value instanceof Error
          ? { name: value.name, message: value.message, stack: value.stack, cause: value.cause }
          : value,
      );
      expect(loggerMocks.error).toHaveBeenCalled();
      expect(serialized).not.toContain("SECRET_HOOK");
    });
  });

  it("does not log the original task error when onError rejects and logError is false", async () => {
    const taskError = new Error("request failed", { cause: new Error("SECRET_HOOK") });
    safeBackgroundTask({
      taskName: "assistant.delivery.reconcile",
      logError: false,
      task: async () => {
        throw taskError;
      },
      onError: async (error) => {
        expect(error).toBe(taskError);
        await Promise.reject(new Error("hook callback failed", { cause: error }));
      },
    });

    await vi.waitFor(() => {
      const logged = Object.values(loggerMocks).flatMap((logger) => logger.mock.calls);
      const serialized = JSON.stringify(logged, (_key, value: unknown) =>
        value instanceof Error
          ? { name: value.name, message: value.message, stack: value.stack, cause: value.cause }
          : value,
      );
      expect(loggerMocks.error).toHaveBeenCalled();
      expect(serialized).not.toContain("SECRET_HOOK");
    });
  });
});
