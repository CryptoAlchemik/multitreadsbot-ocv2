import type { Context, NextFunction } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  getTopicSessionBindings: vi.fn(),
}));

vi.mock("../../../src/config.js", () => ({
  config: {
    telegram: { allowedUserId: 7413135543, allowedUserIds: [7413135543, 222333444] },
    opencode: { apiUrl: "http://127.0.0.1:4096", username: "opencode", password: "" },
    server: { logLevel: "error" },
  },
}));

vi.mock("../../../src/settings/manager.js", () => ({
  getTopicSessionBindings: mocked.getTopicSessionBindings,
}));

function createContext(userId: number, threadId: number, text: string): Context {
  return {
    from: { id: userId, is_bot: false, first_name: "Remote user" },
    chat: { id: -100123, type: "supergroup" },
    message: { text, message_thread_id: threadId, is_topic_message: true },
    api: { setMyCommands: vi.fn().mockResolvedValue(true) },
  } as unknown as Context;
}

describe("authMiddleware remote sessions", () => {
  beforeEach(() => {
    mocked.getTopicSessionBindings.mockReset();
    mocked.getTopicSessionBindings.mockReturnValue({
      "-100123:2": {
        serverId: "staging",
        scopeKey: "-100123:2",
        chatId: -100123,
        threadId: 2,
        sessionId: "s1",
        projectId: "p1",
        status: "active",
        createdAt: 1,
        updatedAt: 1,
        isRemote: true,
        allowedUserIds: [12345],
        approvalMode: "admin",
      },
    });
  });

  it("allows an approved remote user in the bound topic", async () => {
    const ctx = createContext(12345, 2, "hello agent");
    const next: NextFunction = vi.fn().mockResolvedValue(undefined);
    const { authMiddleware } = await import("../../../src/bot/middleware/auth.js");

    await authMiddleware(ctx, next);

    expect(next).toHaveBeenCalledTimes(1);
  });

  it("allows an additional globally approved user", async () => {
    const ctx = createContext(222333444, 3, "hello agent");
    const next: NextFunction = vi.fn().mockResolvedValue(undefined);
    const { authMiddleware } = await import("../../../src/bot/middleware/auth.js");

    await authMiddleware(ctx, next);

    expect(next).toHaveBeenCalledTimes(1);
  });

  it("ignores the same remote user in an unbound topic", async () => {
    const ctx = createContext(12345, 3, "hello agent");
    const next: NextFunction = vi.fn().mockResolvedValue(undefined);
    const { authMiddleware } = await import("../../../src/bot/middleware/auth.js");

    await authMiddleware(ctx, next);

    expect(next).not.toHaveBeenCalled();
  });
});
