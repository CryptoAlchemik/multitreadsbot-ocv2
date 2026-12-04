import type { Context, NextFunction } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  getTopicSessionBindings: vi.fn(),
  getGroupAllowedUserIds: vi.fn(),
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
  getGroupAllowedUserIds: mocked.getGroupAllowedUserIds,
}));

function createContext(userId: number, threadId: number, text: string): Context {
  return {
    from: { id: userId, is_bot: false, first_name: "Remote user" },
    chat: { id: -100123, type: "supergroup" },
    message: { text, message_thread_id: threadId, is_topic_message: true },
    api: { setMyCommands: vi.fn().mockResolvedValue(true) },
    reply: vi.fn().mockResolvedValue(true),
  } as unknown as Context;
}

describe("authMiddleware remote sessions", () => {
  beforeEach(() => {
    mocked.getTopicSessionBindings.mockReset();
    mocked.getGroupAllowedUserIds.mockReset();
    mocked.getGroupAllowedUserIds.mockReturnValue([]);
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

  it("allows a remote user in other topics of the same group", async () => {
    const ctx = createContext(12345, 3, "hello agent");
    const next: NextFunction = vi.fn().mockResolvedValue(undefined);
    const { authMiddleware } = await import("../../../src/bot/middleware/auth.js");

    await authMiddleware(ctx, next);

    expect(next).toHaveBeenCalledTimes(1);
  });

  it("keeps group access after the remote topic binding is gone", async () => {
    mocked.getTopicSessionBindings.mockReturnValue({});
    mocked.getGroupAllowedUserIds.mockImplementation((chatId: number) =>
      chatId === -100123 ? [362899297] : [],
    );
    const ctx = createContext(362899297, 29, "continue");
    const next: NextFunction = vi.fn().mockResolvedValue(undefined);
    const { authMiddleware } = await import("../../../src/bot/middleware/auth.js");

    await authMiddleware(ctx, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(mocked.getGroupAllowedUserIds).toHaveBeenCalledWith(-100123);
  });

  describe("remote command restrictions", () => {
    function bindingWith(allowedCommands?: string[]) {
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
          allowedCommands,
        },
      });
    }

    async function run(userId: number, text: string) {
      const { authMiddleware } = await import("../../../src/bot/middleware/auth.js");
      const ctx = createContext(userId, 2, text);
      const next: NextFunction = vi.fn().mockResolvedValue(undefined);
      await authMiddleware(ctx, next);
      return { next, ctx };
    }

    it("passes commands listed in the binding", async () => {
      bindingWith(["goal", "status"]);

      const { next, ctx } = await run(12345, "/goal fix tests");

      expect(next).toHaveBeenCalledTimes(1);
      expect(ctx.reply).not.toHaveBeenCalled();
    });

    it("blocks commands missing from the binding with a short notice", async () => {
      bindingWith(["status"]);

      const { next, ctx } = await run(12345, "/goal fix tests");

      expect(next).not.toHaveBeenCalled();
      expect(ctx.reply).toHaveBeenCalledTimes(1);
    });

    it("always allows /start so remote users can open the topic", async () => {
      bindingWith([]);

      const { next } = await run(12345, "/start");

      expect(next).toHaveBeenCalledTimes(1);
    });

    it("never restricts admins", async () => {
      bindingWith(["status"]);

      const { next } = await run(7413135543, "/goal fix tests");

      expect(next).toHaveBeenCalledTimes(1);
    });

    it("admin passes through a remote topic for a command missing from allowedCommands", async () => {
      bindingWith(["status"]);

      const { next, ctx } = await run(7413135543, "/service restart");

      expect(next).toHaveBeenCalledTimes(1);
      expect(ctx.reply).not.toHaveBeenCalled();
    });

    it("member remote restriction is unchanged for a command missing from allowedCommands", async () => {
      bindingWith(["status"]);

      const { next, ctx } = await run(12345, "/service restart");

      expect(next).not.toHaveBeenCalled();
      expect(ctx.reply).toHaveBeenCalledWith(
        expect.stringContaining("service"),
        expect.anything(),
      );
    });

    it("treats a binding without allowedCommands as all commands allowed", async () => {
      bindingWith(undefined);

      const { next } = await run(12345, "/goal fix tests");

      expect(next).toHaveBeenCalledTimes(1);
    });

    it("does not restrict plain prompts in the remote topic", async () => {
      bindingWith([]);

      const { next } = await run(12345, "hello agent");

      expect(next).toHaveBeenCalledTimes(1);
    });
  });

  it("only lets group users run /new and /status in General", async () => {
    mocked.getGroupAllowedUserIds.mockReturnValue([12345]);
    const { authMiddleware } = await import("../../../src/bot/middleware/auth.js");
    const general = (text: string): Context =>
      ({
        ...createContext(12345, 1, text),
        message: { text },
      }) as unknown as Context;

    const chatNext: NextFunction = vi.fn().mockResolvedValue(undefined);
    await authMiddleware(general("hello"), chatNext);
    const newNext: NextFunction = vi.fn().mockResolvedValue(undefined);
    await authMiddleware(general("/new"), newNext);

    expect(chatNext).not.toHaveBeenCalled();
    expect(newNext).toHaveBeenCalledTimes(1);
  });

  it("ignores a group user in another group", async () => {
    mocked.getGroupAllowedUserIds.mockReturnValue([]);
    const ctx = {
      ...createContext(12345, 3, "hello agent"),
      chat: { id: -100999, type: "supergroup" },
    } as unknown as Context;
    const next: NextFunction = vi.fn().mockResolvedValue(undefined);
    const { authMiddleware } = await import("../../../src/bot/middleware/auth.js");

    await authMiddleware(ctx, next);

    expect(next).not.toHaveBeenCalled();
  });
});

describe("authMiddleware per-topic remote access", () => {
  const remoteBinding = (threadId: number, allowedUserIds: number[]) => ({
    serverId: "staging",
    scopeKey: `-100123:${threadId}`,
    chatId: -100123,
    threadId,
    sessionId: `s${threadId}`,
    projectId: "p1",
    status: "active",
    createdAt: 1,
    updatedAt: 1,
    isRemote: true,
    allowedUserIds,
    approvalMode: "admin",
  });

  function createCallbackContext(userId: number, threadId: number): Context {
    return {
      from: { id: userId, is_bot: false, first_name: "User" },
      chat: { id: -100123, type: "supergroup" },
      callbackQuery: {
        id: "cb1",
        data: "orchestrator:mode",
        message: { message_thread_id: threadId, is_topic_message: true },
      },
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
    } as unknown as Context;
  }

  async function runMessage(userId: number, threadId: number) {
    const { authMiddleware } = await import("../../../src/bot/middleware/auth.js");
    const ctx = createContext(userId, threadId, "hello agent");
    const next: NextFunction = vi.fn().mockResolvedValue(undefined);
    await authMiddleware(ctx, next);
    return { next, ctx };
  }

  async function runCallback(userId: number, threadId: number) {
    const { authMiddleware } = await import("../../../src/bot/middleware/auth.js");
    const ctx = createCallbackContext(userId, threadId);
    const next: NextFunction = vi.fn().mockResolvedValue(undefined);
    await authMiddleware(ctx, next);
    return { next, ctx };
  }

  beforeEach(() => {
    mocked.getTopicSessionBindings.mockReset();
    mocked.getGroupAllowedUserIds.mockReset();
    mocked.getGroupAllowedUserIds.mockReturnValue([362899297, 6194574712]);
    mocked.getTopicSessionBindings.mockReturnValue({
      "-100123:2": remoteBinding(2, [12345]),
      "-100123:5": remoteBinding(5, [777]),
    });
  });

  it("allows a bound user's message in that topic", async () => {
    const { next } = await runMessage(12345, 2);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("blocks a group user missing from the topic binding for messages", async () => {
    const { next, ctx } = await runMessage(6194574712, 2);
    expect(next).not.toHaveBeenCalled();
    expect(ctx.reply).not.toHaveBeenCalled();
  });

  it("blocks a group user missing from the topic binding for callback queries", async () => {
    const { next, ctx } = await runCallback(6194574712, 2);
    expect(next).not.toHaveBeenCalled();
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: "You are not allowed to use this session.",
    });
  });

  it("blocks a user approved in another remote topic of the same group", async () => {
    const { next } = await runCallback(777, 2);
    expect(next).not.toHaveBeenCalled();
  });

  it("allows the bound user's callback in that topic and resolves the callback thread", async () => {
    const { next, ctx } = await runCallback(12345, 2);
    expect(next).toHaveBeenCalledTimes(1);
    expect(ctx.answerCallbackQuery).not.toHaveBeenCalled();
  });

  it("allows the admin in any remote topic for callbacks and messages", async () => {
    const callback = await runCallback(7413135543, 2);
    const message = await runMessage(7413135543, 5);
    expect(callback.next).toHaveBeenCalledTimes(1);
    expect(message.next).toHaveBeenCalledTimes(1);
  });

  it("keeps non-remote topics on the group-level access rules", async () => {
    const { next } = await runCallback(6194574712, 9);
    expect(next).toHaveBeenCalledTimes(1);
  });
});

describe("authMiddleware allowed user list", () => {
  beforeEach(() => {
    mocked.getTopicSessionBindings.mockReset();
    mocked.getTopicSessionBindings.mockReturnValue({});
    mocked.getGroupAllowedUserIds.mockReset();
    mocked.getGroupAllowedUserIds.mockReturnValue([]);
  });

  function createPrivateContext(userId: number, chatId: number): Context {
    return {
      from: { id: userId, is_bot: false, first_name: "User" },
      chat: { id: chatId, type: "private" },
      message: { text: "hello" },
      api: { setMyCommands: vi.fn().mockResolvedValue(true) },
    } as unknown as Context;
  }

  it("allows the primary user", async () => {
    const ctx = createPrivateContext(7413135543, 7413135543);
    const next: NextFunction = vi.fn().mockResolvedValue(undefined);
    const { authMiddleware } = await import("../../../src/bot/middleware/auth.js");

    await authMiddleware(ctx, next);

    expect(next).toHaveBeenCalledTimes(1);
  });

  it("allows an additional globally approved user in a private chat", async () => {
    const ctx = createPrivateContext(222333444, 222333444);
    const next: NextFunction = vi.fn().mockResolvedValue(undefined);
    const { authMiddleware } = await import("../../../src/bot/middleware/auth.js");

    await authMiddleware(ctx, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(ctx.api.setMyCommands).not.toHaveBeenCalled();
  });

  it("does not clear commands in the private chat of an allowed user", async () => {
    const ctx = createPrivateContext(999999999, 222333444);
    const next: NextFunction = vi.fn().mockResolvedValue(undefined);
    const { authMiddleware } = await import("../../../src/bot/middleware/auth.js");

    await authMiddleware(ctx, next);

    expect(next).not.toHaveBeenCalled();
    expect(ctx.api.setMyCommands).not.toHaveBeenCalled();
  });

  it("clears commands for an unauthorized user in their own chat", async () => {
    const ctx = createPrivateContext(999999999, 999999999);
    const next: NextFunction = vi.fn().mockResolvedValue(undefined);
    const { authMiddleware } = await import("../../../src/bot/middleware/auth.js");

    await authMiddleware(ctx, next);

    expect(next).not.toHaveBeenCalled();
    expect(ctx.api.setMyCommands).toHaveBeenCalledWith([], {
      scope: { type: "chat", chat_id: 999999999 },
    });
  });

  it("does not clear the group command menu when an unauthorized member writes", async () => {
    const ctx = {
      ...createPrivateContext(999999999, -100777),
      chat: { id: -100777, type: "supergroup" },
    } as unknown as Context;
    const next: NextFunction = vi.fn().mockResolvedValue(undefined);
    const { authMiddleware } = await import("../../../src/bot/middleware/auth.js");

    await authMiddleware(ctx, next);

    expect(next).not.toHaveBeenCalled();
    expect(ctx.api.setMyCommands).not.toHaveBeenCalled();
  });
});
