import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context, InlineKeyboard } from "grammy";
import type { PermissionRequest } from "../../../src/permission/types.js";
import { permissionManager } from "../../../src/permission/manager.js";
import { interactionManager } from "../../../src/interaction/manager.js";
import {
  dismissPermissionRequest,
  showPermissionRequest,
  handlePermissionCallback,
} from "../../../src/bot/handlers/permission.js";
import { t } from "../../../src/i18n/index.js";
import type { SessionRoute } from "../../../src/session/route.js";

const mocked = vi.hoisted(() => ({
  permissionReplyMock: vi.fn(),
  currentProject: {
    id: "project-1",
    worktree: "D:/repo",
  } as { id: string; worktree: string } | undefined,
  currentSession: null as { id: string; title: string; directory: string } | null,
  getClientForServerMock: vi.fn(),
  topicBinding: undefined as
    | {
        isRemote: true;
        approvalMode: "admin";
        originChatId: number;
        originThreadId: number | null;
      }
    | undefined,
}));

const ORIGINATING_ROUTE: SessionRoute = {
  serverId: "server-origin",
  sessionId: "session-origin",
};

vi.mock("../../../src/opencode/client.js", () => ({
  opencodeClient: {
    permission: {
      reply: mocked.permissionReplyMock,
    },
  },
}));

vi.mock("../../../src/server/client-scope.js", () => ({
  getClientForServer: mocked.getClientForServerMock,
}));

vi.mock("../../../src/settings/manager.js", () => ({
  getCurrentProject: vi.fn(() => mocked.currentProject),
  getTopicSessionBinding: vi.fn(() => mocked.topicBinding),
}));

vi.mock("../../../src/session/manager.js", () => ({
  getCurrentSession: vi.fn(() => mocked.currentSession),
  getSessionById: vi.fn(() => null),
}));

vi.mock("../../../src/utils/safe-background-task.js", () => ({
  safeBackgroundTask: ({
    task,
    onSuccess,
    onError,
  }: {
    task: () => Promise<unknown>;
    onSuccess?: (value: unknown) => void | Promise<void>;
    onError?: (error: unknown) => void | Promise<void>;
  }) => {
    void task()
      .then((result) => {
        if (onSuccess) {
          void onSuccess(result);
        }
      })
      .catch((error) => {
        if (onError) {
          void onError(error);
        }
      });
  },
}));

function createPermissionRequest(
  id: string,
  overrides: Partial<PermissionRequest> = {},
): PermissionRequest {
  return {
    id,
    sessionID: "session-1",
    permission: "bash",
    patterns: ["npm test"],
    metadata: {},
    always: [],
    ...overrides,
  };
}

function createBotApi(messageId: number = 500): Context["api"] {
  return {
    sendMessage: vi.fn().mockResolvedValue({ message_id: messageId }),
    deleteMessage: vi.fn().mockResolvedValue(true),
  } as unknown as Context["api"];
}

function createPermissionCallbackContext(data: string, messageId: number): Context {
  return {
    chat: { id: 777 },
    callbackQuery: {
      data,
      message: {
        message_id: messageId,
      },
    } as Context["callbackQuery"],
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue(undefined),
    api: {
      sendMessage: vi.fn().mockResolvedValue(undefined),
    },
  } as unknown as Context;
}

function createPermissionCallbackWithoutMessage(data: string): Context {
  return {
    chat: { id: 777 },
    callbackQuery: {
      data,
    } as Context["callbackQuery"],
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue(undefined),
    api: {
      sendMessage: vi.fn().mockResolvedValue(undefined),
    },
  } as unknown as Context;
}

function getCallbackData(button: unknown): string | undefined {
  if (!button || typeof button !== "object") {
    return undefined;
  }

  const maybeButton = button as { callback_data?: string };
  return maybeButton.callback_data;
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("bot/handlers/permission", () => {
  beforeEach(() => {
    vi.useRealTimers();
    permissionManager.clear();
    interactionManager.clear("test_setup");

    mocked.permissionReplyMock.mockReset();
    mocked.permissionReplyMock.mockResolvedValue(undefined);
    mocked.getClientForServerMock.mockReset();
    mocked.getClientForServerMock.mockResolvedValue({
      serverId: "server-alt",
      client: { permission: { reply: mocked.permissionReplyMock } },
    });

    mocked.currentProject = {
      id: "project-1",
      worktree: "D:/repo",
    };
    mocked.currentSession = null;
    mocked.topicBinding = undefined;
  });

  it("starts permission interaction and stores message id", async () => {
    const botApi = createBotApi(500);
    const request = createPermissionRequest("perm-1");

    await showPermissionRequest(botApi, 777, request, "global", null);

    const sendMessageMock = botApi.sendMessage as unknown as ReturnType<typeof vi.fn>;
    const [, , options] = sendMessageMock.mock.calls[0];
    const replyMarkup = (options as { reply_markup: InlineKeyboard }).reply_markup;

    expect(replyMarkup.inline_keyboard).toHaveLength(3);
    expect(replyMarkup.inline_keyboard[0]?.[0]?.text).toBe(t("permission.button.allow"));
    expect(getCallbackData(replyMarkup.inline_keyboard[0]?.[0])).toBe("permission:once:perm-1");
    expect(replyMarkup.inline_keyboard[1]?.[0]?.text).toBe(t("permission.button.always"));
    expect(getCallbackData(replyMarkup.inline_keyboard[1]?.[0])).toBe("permission:always:perm-1");
    expect(replyMarkup.inline_keyboard[2]?.[0]?.text).toBe(t("permission.button.reject"));
    expect(getCallbackData(replyMarkup.inline_keyboard[2]?.[0])).toBe("permission:reject:perm-1");

    expect(permissionManager.isActive()).toBe(true);
    expect(permissionManager.getRequestID(500)).toBe("perm-1");
    expect(permissionManager.getMessageId()).toBe(500);
    expect(permissionManager.getPendingCount()).toBe(1);

    const state = interactionManager.getSnapshot();
    expect(state?.kind).toBe("permission");
    expect(state?.expectedInput).toBe("callback");
    expect(state?.metadata.requestID).toBe("perm-1");
    expect(state?.metadata.messageId).toBe(500);
  });

  it("keeps multiple active permission requests without deleting previous messages", async () => {
    const botApi = createBotApi(500);

    await showPermissionRequest(botApi, 777, createPermissionRequest("perm-1"), "global", null);

    const sendMessageMock = botApi.sendMessage as unknown as ReturnType<typeof vi.fn>;
    sendMessageMock.mockResolvedValueOnce({ message_id: 501 });

    await showPermissionRequest(botApi, 777, createPermissionRequest("perm-2"), "global", null);

    const deleteMessageMock = botApi.deleteMessage as unknown as ReturnType<typeof vi.fn>;
    expect(deleteMessageMock).not.toHaveBeenCalled();

    expect(permissionManager.getRequestID(500)).toBe("perm-1");
    expect(permissionManager.getRequestID(501)).toBe("perm-2");
    expect(permissionManager.getMessageId()).toBe(501);
    expect(permissionManager.getMessageIds()).toEqual([500, 501]);
    expect(permissionManager.getPendingCount()).toBe(2);

    const state = interactionManager.getSnapshot();
    expect(state?.kind).toBe("permission");
    expect(state?.metadata.requestID).toBe("perm-2");
    expect(state?.metadata.messageId).toBe(501);
    expect(state?.metadata.pendingCount).toBe(2);
  });

  it("ignores duplicate permission events with the same request id", async () => {
    const botApi = createBotApi(500);

    await showPermissionRequest(botApi, 777, createPermissionRequest("perm-dup"), "global", null);
    await showPermissionRequest(botApi, 777, createPermissionRequest("perm-dup"), "global", null);

    const sendMessageMock = botApi.sendMessage as unknown as ReturnType<typeof vi.fn>;

    expect(sendMessageMock).toHaveBeenCalledTimes(1);
    expect(permissionManager.getPendingCount()).toBe(1);
    expect(permissionManager.getRequestID(500)).toBe("perm-dup");

    const state = interactionManager.getSnapshot();
    expect(state?.kind).toBe("permission");
    expect(state?.metadata.requestID).toBe("perm-dup");
  });

  it("ignores duplicate permission prompts for the same active tool call", async () => {
    const botApi = createBotApi(500);

    await showPermissionRequest(
      botApi,
      777,
      createPermissionRequest("perm-1", {
        tool: {
          callID: "call-1",
          messageID: "message-1",
        },
      }),
      "global",
      null,
    );

    await showPermissionRequest(
      botApi,
      777,
      createPermissionRequest("perm-2", {
        tool: {
          callID: "call-1",
          messageID: "message-1",
        },
      }),
      "global",
      null,
    );

    const sendMessageMock = botApi.sendMessage as unknown as ReturnType<typeof vi.fn>;

    expect(sendMessageMock).toHaveBeenCalledTimes(1);
    expect(permissionManager.getPendingCount()).toBe(1);
    expect(permissionManager.getRequestID(500)).toBe("perm-1");

    const state = interactionManager.getSnapshot();
    expect(state?.kind).toBe("permission");
    expect(state?.metadata.requestID).toBe("perm-1");
    expect(state?.metadata.messageId).toBe(500);
  });

  it("rejects callback from unknown permission message", async () => {
    const botApi = createBotApi(500);

    await showPermissionRequest(botApi, 777, createPermissionRequest("perm-1"), "global", null);

    const sendMessageMock = botApi.sendMessage as unknown as ReturnType<typeof vi.fn>;
    sendMessageMock.mockResolvedValueOnce({ message_id: 501 });
    await showPermissionRequest(botApi, 777, createPermissionRequest("perm-2"), "global", null);

    const staleCtx = createPermissionCallbackContext("permission:once", 499);
    const handled = await handlePermissionCallback(staleCtx);

    expect(handled).toBe(true);
    expect(staleCtx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("permission.inactive_callback"),
      show_alert: true,
    });
    expect(mocked.permissionReplyMock).not.toHaveBeenCalled();

    expect(permissionManager.isActive()).toBe(true);
    expect(permissionManager.getPendingCount()).toBe(2);
    expect(permissionManager.getRequestID(501)).toBe("perm-2");
  });

  it("handles valid permission reply and clears active states", async () => {
    const botApi = createBotApi(600);
    await showPermissionRequest(botApi, 777, createPermissionRequest("perm-valid"), "global", null);

    const ctx = createPermissionCallbackContext("permission:always", 600);
    const handled = await handlePermissionCallback(ctx);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("permission.reply.always") });
    expect(ctx.deleteMessage).toHaveBeenCalledTimes(1);

    await flushMicrotasks();

    expect(mocked.permissionReplyMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      requestID: "perm-valid",
      decision: "always",
    });
    expect(mocked.getClientForServerMock).toHaveBeenCalledWith("default");

    expect(permissionManager.isActive()).toBe(false);
    expect(interactionManager.getSnapshot()).toBeNull();
  });

  it("replies through the permission route server when current state points elsewhere", async () => {
    const botApi = createBotApi(605);
    await showPermissionRequest(
      botApi,
      777,
      createPermissionRequest("perm-origin", { sessionID: "session-origin" }),
      "global",
      null,
      ORIGINATING_ROUTE,
    );

    await handlePermissionCallback(createPermissionCallbackContext("permission:once", 605));
    await flushMicrotasks();

    expect(mocked.getClientForServerMock).toHaveBeenCalledWith("server-origin");
    expect(mocked.getClientForServerMock).not.toHaveBeenCalledWith("default");
    expect(mocked.permissionReplyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionID: "session-origin",
        requestID: "perm-origin",
        decision: "once",
      }),
    );
  });

  it("clears the stale permission request and notifies the user when the V2 reply throws", async () => {
    const botApi = createBotApi(610);
    await showPermissionRequest(
      botApi,
      777,
      createPermissionRequest("perm-failed-reply"),
      "global",
      null,
    );

    mocked.permissionReplyMock.mockRejectedValueOnce(new Error("reply failed"));

    const ctx = createPermissionCallbackContext("permission:always:perm-failed-reply", 610);
    const handled = await handlePermissionCallback(ctx);

    expect(handled).toBe(true);
    expect(mocked.permissionReplyMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      requestID: "perm-failed-reply",
      decision: "always",
    });

    expect(ctx.api.sendMessage).toHaveBeenCalledWith(
      expect.anything(),
      t("permission.send_reply_error"),
      expect.anything(),
    );
    expect(ctx.deleteMessage).toHaveBeenCalled();
    expect(permissionManager.getRequestID(610)).toBeNull();
    expect(permissionManager.isActive("global")).toBe(false);
    expect(interactionManager.getSnapshot("global")).toBeNull();
  });

  it("keeps permission interaction active until all requests are replied", async () => {
    const botApi = createBotApi(700);

    await showPermissionRequest(botApi, 777, createPermissionRequest("perm-1"), "global", null);

    const sendMessageMock = botApi.sendMessage as unknown as ReturnType<typeof vi.fn>;
    sendMessageMock.mockResolvedValueOnce({ message_id: 701 });
    await showPermissionRequest(botApi, 777, createPermissionRequest("perm-2"), "global", null);

    const firstCtx = createPermissionCallbackContext("permission:once", 700);
    const firstHandled = await handlePermissionCallback(firstCtx);

    expect(firstHandled).toBe(true);
    expect(firstCtx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("permission.reply.once") });

    await flushMicrotasks();

    expect(mocked.permissionReplyMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      requestID: "perm-1",
      decision: "once",
    });

    expect(permissionManager.isActive()).toBe(true);
    expect(permissionManager.getPendingCount()).toBe(1);
    expect(permissionManager.getRequestID(701)).toBe("perm-2");

    const stateAfterFirstReply = interactionManager.getSnapshot();
    expect(stateAfterFirstReply?.kind).toBe("permission");
    expect(stateAfterFirstReply?.expectedInput).toBe("callback");
    expect(stateAfterFirstReply?.metadata.pendingCount).toBe(1);

    const secondCtx = createPermissionCallbackContext("permission:reject", 701);
    const secondHandled = await handlePermissionCallback(secondCtx);

    expect(secondHandled).toBe(true);
    expect(secondCtx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("permission.reply.reject"),
    });

    await flushMicrotasks();

    expect(mocked.permissionReplyMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      requestID: "perm-2",
      decision: "reject",
    });

    expect(permissionManager.isActive()).toBe(false);
    expect(interactionManager.getSnapshot()).toBeNull();
  });

  it("handles callback using request id fallback when message id is unavailable", async () => {
    const botApi = createBotApi(710);
    await showPermissionRequest(
      botApi,
      777,
      createPermissionRequest("perm-fallback-id"),
      "global",
      null,
    );

    const ctx = createPermissionCallbackWithoutMessage("permission:once:perm-fallback-id");
    const handled = await handlePermissionCallback(ctx);

    expect(handled).toBe(true);
    await flushMicrotasks();

    expect(mocked.permissionReplyMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      requestID: "perm-fallback-id",
      decision: "once",
    });
    expect(permissionManager.isActive()).toBe(false);
  });

  it("routes callback by request id when current scope is not active", async () => {
    const botApi = createBotApi(720);
    await showPermissionRequest(
      botApi,
      777,
      createPermissionRequest("perm-cross-scope"),
      "stored-scope",
      null,
    );

    const ctx = createPermissionCallbackContext("permission:once:perm-cross-scope", 999);
    const handled = await handlePermissionCallback(ctx);

    expect(handled).toBe(true);
    await flushMicrotasks();

    expect(mocked.permissionReplyMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      requestID: "perm-cross-scope",
      decision: "once",
    });
    expect(permissionManager.isActive("stored-scope")).toBe(false);
    expect(ctx.deleteMessage).toHaveBeenCalledTimes(1);
  });

  it("clears states when permission message cannot be sent", async () => {
    const botApi = {
      sendMessage: vi.fn().mockRejectedValue(new Error("send failed")),
      deleteMessage: vi.fn().mockResolvedValue(true),
    } as unknown as Context["api"];

    await expect(
      showPermissionRequest(botApi, 777, createPermissionRequest("perm-fail"), "global", null),
    ).rejects.toThrow("send failed");

    expect(permissionManager.isActive()).toBe(false);
    expect(interactionManager.getSnapshot()).toBeNull();
  });

  it("retries permission message delivery after Telegram 429", async () => {
    vi.useFakeTimers();

    const rateLimitError = Object.assign(new Error("Too Many Requests"), {
      parameters: { retry_after: 1 },
    });
    const botApi = {
      sendMessage: vi
        .fn()
        .mockRejectedValueOnce(rateLimitError)
        .mockResolvedValueOnce({ message_id: 900 }),
      deleteMessage: vi.fn().mockResolvedValue(true),
    } as unknown as Context["api"];

    const promise = showPermissionRequest(
      botApi,
      777,
      createPermissionRequest("perm-retry"),
      "global",
      null,
    );

    await vi.advanceTimersByTimeAsync(1100);
    await promise;

    const sendMessageMock = botApi.sendMessage as unknown as ReturnType<typeof vi.fn>;
    expect(sendMessageMock).toHaveBeenCalledTimes(2);
    expect(permissionManager.getRequestID(900)).toBe("perm-retry");
    expect(interactionManager.getSnapshot()?.kind).toBe("permission");
  });

  it("sends permission text in raw mode for underscore-based permission names", async () => {
    const botApi = createBotApi(800);

    await showPermissionRequest(
      botApi,
      777,
      createPermissionRequest("perm-external", {
        permission: "external_directory",
        patterns: ["D:/data/my_project"],
      }),
      "global",
      null,
    );

    const sendMessageMock = botApi.sendMessage as unknown as ReturnType<typeof vi.fn>;
    const [, text, options] = sendMessageMock.mock.calls[0];

    expect(text).toContain(t("permission.name.external_directory"));
    expect(text).toContain("• D:/data/my_project");
    expect(options).not.toHaveProperty("parse_mode");
    expect(permissionManager.getRequestID(800)).toBe("perm-external");
  });

  it("routes remote admin approvals to the origin General scope", async () => {
    const botApi = createBotApi(910);
    mocked.topicBinding = {
      isRemote: true,
      approvalMode: "admin",
      originChatId: -100999,
      originThreadId: 1,
    };

    await showPermissionRequest(
      botApi,
      -100123,
      createPermissionRequest("perm-remote"),
      "-100123:2",
      2,
      ORIGINATING_ROUTE,
    );

    const sendMessageMock = botApi.sendMessage as unknown as ReturnType<typeof vi.fn>;
    expect(sendMessageMock).toHaveBeenNthCalledWith(
      1,
      -100999,
      expect.any(String),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
    expect(permissionManager.isActive("chat:-100999")).toBe(true);
    expect(permissionManager.isActive("-100123:2")).toBe(false);
  });

  describe("dismissPermissionRequest", () => {
    beforeEach(() => {
      permissionManager.clear("-100123:2");
      interactionManager.clear("test_setup", "-100123:2");
    });

    it("deletes the prompt, removes the request and unblocks the scope", async () => {
      const botApi = createBotApi(610);
      await showPermissionRequest(botApi, -100123, createPermissionRequest("perm-gone"), "-100123:2", 2);
      expect(interactionManager.getSnapshot("-100123:2")?.kind).toBe("permission");

      const dismissed = await dismissPermissionRequest(botApi, "perm-gone");

      expect(dismissed).toBe(true);
      expect(botApi.deleteMessage).toHaveBeenCalledWith(-100123, 610);
      expect(permissionManager.isActive("-100123:2")).toBe(false);
      expect(interactionManager.getSnapshot("-100123:2")).toBeNull();
    });

    it("is idempotent and keeps the scope blocked while other prompts are pending", async () => {
      const botApi = createBotApi(620);
      (botApi.sendMessage as unknown as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ message_id: 620 })
        .mockResolvedValueOnce({ message_id: 621 });
      await showPermissionRequest(botApi, -100123, createPermissionRequest("perm-a"), "-100123:2", 2);
      await showPermissionRequest(botApi, -100123, createPermissionRequest("perm-b"), "-100123:2", 2);

      expect(await dismissPermissionRequest(botApi, "perm-a")).toBe(true);
      expect(await dismissPermissionRequest(botApi, "perm-a")).toBe(false);

      expect(permissionManager.getMessageIds("-100123:2")).toEqual([621]);
      expect(interactionManager.getSnapshot("-100123:2")?.kind).toBe("permission");
    });

    it("keeps the prompt when the replied event comes from another server", async () => {
      const botApi = createBotApi(650);
      await showPermissionRequest(botApi, -100123, createPermissionRequest("perm-srv"), "-100123:2", 2, {
        serverId: "server-a",
        sessionId: "ses-1",
      });

      expect(await dismissPermissionRequest(botApi, "perm-srv", { serverId: "server-b" })).toBe(false);
      expect(permissionManager.isActive("-100123:2")).toBe(true);
      expect(await dismissPermissionRequest(botApi, "perm-srv", { serverId: "server-a" })).toBe(true);
      expect(permissionManager.isActive("-100123:2")).toBe(false);
    });

    it("ignores Telegram delete failures", async () => {
      const botApi = createBotApi(630);
      (botApi.deleteMessage as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error("message to delete not found"),
      );
      await showPermissionRequest(botApi, -100123, createPermissionRequest("perm-nf"), "-100123:2", 2);

      await expect(dismissPermissionRequest(botApi, "perm-nf")).resolves.toBe(true);
      expect(permissionManager.isActive("-100123:2")).toBe(false);
    });

    it("does not show a request that was already answered elsewhere", async () => {
      const botApi = createBotApi(640);
      await dismissPermissionRequest(botApi, "perm-late");

      await showPermissionRequest(botApi, -100123, createPermissionRequest("perm-late"), "-100123:2", 2);

      expect(botApi.sendMessage).not.toHaveBeenCalled();
      expect(permissionManager.isActive("-100123:2")).toBe(false);
    });
  });
});
