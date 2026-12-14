import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { endCommand } from "../../../src/bot/commands/end.js";

type TopicBindingStub = {
  readonly scopeKey: string;
  readonly chatId: number;
  readonly threadId: number;
  readonly sessionId: string;
  readonly projectId: string;
  readonly projectWorktree: string;
  readonly topicName: string;
  readonly status: string;
  readonly createdAt: number;
  readonly updatedAt: number;
};

const mocked = vi.hoisted(() => ({
  scope: {
    key: "-100123:777",
    chatId: -100123,
    threadId: 777,
    context: "group-topic",
  } as { key: string; chatId: number; threadId: number | null; context: string } | null,
  currentSession: {
    id: "ses_123",
    title: "Finish feature",
    directory: "/repo",
  } as { id: string; title: string; directory: string } | null,
  topicBinding: {
    scopeKey: "-100123:777",
    chatId: -100123,
    threadId: 777,
    sessionId: "ses_123",
    projectId: "project-1",
    projectWorktree: "/repo",
    topicName: "Finish feature",
    status: "active",
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  } as TopicBindingStub | null,
  sessionUpdateMock: vi.fn(),
  sessionDeleteMock: vi.fn(),
  clearSessionMock: vi.fn(),
  clearProjectMock: vi.fn(),
  clearCurrentAgentMock: vi.fn(),
  clearCurrentModelMock: vi.fn(),
  clearAllInteractionStateMock: vi.fn(),
  clearSummarySessionMock: vi.fn(),
  pinnedClearMock: vi.fn(),
  keyboardClearMock: vi.fn(),
  removeTopicBindingMock: vi.fn(),
  tMock: vi.fn((key: string, params?: Record<string, string>) => {
    if (!params) {
      return key;
    }

    return `${key}:${Object.values(params).join(":")}`;
  }),
  getThreadSendOptionsMock: vi.fn((threadId: number | null) =>
    threadId === null ? {} : { message_thread_id: threadId },
  ),
  loggerWarnMock: vi.fn(),
}));

vi.mock("../../../src/opencode/client.js", () => ({
  opencodeClient: {},
  makeOpenCodeClient: vi.fn(),
}));

vi.mock("../../../src/server/client-scope.js", () => ({
  getClientForServer: vi.fn(async (serverId: string) => ({
    serverId,
    server: { id: serverId, name: serverId },
    client: {
      session: {
        update: mocked.sessionUpdateMock,
        delete: mocked.sessionDeleteMock,
      },
    },
  })),
}));

vi.mock("../../../src/session/manager.js", () => ({
  getCurrentSession: vi.fn(() => mocked.currentSession),
  clearSession: mocked.clearSessionMock,
}));

vi.mock("../../../src/settings/manager.js", () => ({
  clearProject: mocked.clearProjectMock,
  clearCurrentAgent: mocked.clearCurrentAgentMock,
  clearCurrentModel: mocked.clearCurrentModelMock,
}));

vi.mock("../../../src/topic/manager.js", () => ({
  getTopicBindingByScopeKey: vi.fn(() => mocked.topicBinding),
  removeTopicBinding: mocked.removeTopicBindingMock,
}));

vi.mock("../../../src/interaction/cleanup.js", () => ({
  clearAllInteractionState: mocked.clearAllInteractionStateMock,
}));

vi.mock("../../../src/summary/aggregator.js", () => ({
  summaryAggregator: {
    clear: vi.fn(),
    clearSession: mocked.clearSummarySessionMock,
  },
}));

vi.mock("../../../src/pinned/manager.js", () => ({
  pinnedMessageManager: {
    clear: mocked.pinnedClearMock,
  },
}));

vi.mock("../../../src/keyboard/manager.js", () => ({
  keyboardManager: {
    clear: mocked.keyboardClearMock,
  },
}));

vi.mock("../../../src/i18n/index.js", () => ({
  t: mocked.tMock,
  normalizeLocale: (value: unknown, fallback: string) => (typeof value === "string" && value ? value : fallback),
}));

vi.mock("../../../src/bot/scope.js", () => ({
  GENERAL_TOPIC_THREAD_ID: 1,
  SCOPE_CONTEXT: {
    GROUP_GENERAL: "group-general",
    GROUP_TOPIC: "group-topic",
  },
  getScopeFromContext: vi.fn(() => mocked.scope),
  getThreadSendOptions: mocked.getThreadSendOptionsMock,
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: {
    info: vi.fn(),
    warn: mocked.loggerWarnMock,
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

function createContext(): Context {
  return {
    chat: {
      id: -100123,
      type: "supergroup",
      is_forum: true,
    },
    message: {
      text: "/end",
      message_thread_id: 777,
      is_topic_message: true,
    },
    reply: vi.fn().mockResolvedValue({ message_id: 101 }),
    api: {
      sendMessage: vi.fn().mockResolvedValue({ message_id: 202 }),
      deleteForumTopic: vi.fn().mockResolvedValue(true),
    },
  } as unknown as Context;
}

describe("bot/commands/end", () => {
  beforeEach(() => {
    mocked.scope = {
      key: "-100123:777",
      chatId: -100123,
      threadId: 777,
      context: "group-topic",
    };
    mocked.currentSession = {
      id: "ses_123",
      title: "Finish feature",
      directory: "/repo",
    };
    mocked.topicBinding = {
      scopeKey: "-100123:777",
      chatId: -100123,
      threadId: 777,
      sessionId: "ses_123",
      projectId: "project-1",
      projectWorktree: "/repo",
      topicName: "Finish feature",
      status: "active",
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
    };

    mocked.sessionUpdateMock.mockReset();
    mocked.sessionUpdateMock.mockResolvedValue(undefined);
    mocked.sessionDeleteMock.mockReset();
    mocked.clearSessionMock.mockReset();
    mocked.clearProjectMock.mockReset();
    mocked.clearCurrentAgentMock.mockReset();
    mocked.clearCurrentModelMock.mockReset();
    mocked.clearAllInteractionStateMock.mockReset();
    mocked.clearSummarySessionMock.mockReset();
    mocked.pinnedClearMock.mockReset();
    mocked.pinnedClearMock.mockResolvedValue(undefined);
    mocked.keyboardClearMock.mockReset();
    mocked.removeTopicBindingMock.mockReset();
    mocked.getThreadSendOptionsMock.mockClear();
    mocked.loggerWarnMock.mockReset();
  });

  it("archives the session, reports to General, deletes the topic, and clears local state", async () => {
    const ctx = createContext();

    await endCommand(ctx as never);

    expect(mocked.sessionUpdateMock).toHaveBeenCalledWith({
      sessionID: "ses_123",
      metadata: { archived: expect.any(Number) as number, archivedBy: "telegram-end" },
    });
    expect(mocked.sessionDeleteMock).not.toHaveBeenCalled();
    expect(ctx.api.sendMessage).toHaveBeenCalledWith(
      -100123,
      expect.stringContaining("end.general_report"),
      { message_thread_id: 1 },
    );
    expect(ctx.api.deleteForumTopic).toHaveBeenCalledWith(-100123, 777);
    expect(mocked.clearAllInteractionStateMock).toHaveBeenCalledWith(
      "end_command_completed",
      "-100123:777",
    );
    expect(mocked.clearSummarySessionMock).toHaveBeenCalledWith({
      serverId: "default",
      sessionId: "ses_123",
    });
    expect(mocked.pinnedClearMock).toHaveBeenCalledWith("-100123:777");
    expect(mocked.keyboardClearMock).toHaveBeenCalledWith("-100123:777");
    expect(mocked.clearSessionMock).toHaveBeenCalledWith("-100123:777");
    expect(mocked.clearProjectMock).toHaveBeenCalledWith("-100123:777");
    expect(mocked.clearCurrentAgentMock).toHaveBeenCalledWith("-100123:777");
    expect(mocked.clearCurrentModelMock).toHaveBeenCalledWith("-100123:777");
    expect(mocked.removeTopicBindingMock).toHaveBeenCalledWith(-100123, 777);
  });

  it("rejects /end outside a session topic", async () => {
    mocked.scope = {
      key: "chat:-100123",
      chatId: -100123,
      threadId: null,
      context: "group-general",
    };
    const ctx = createContext();

    await endCommand(ctx as never);

    expect(ctx.reply).toHaveBeenCalledWith("end.topic_only", {});
    expect(mocked.sessionUpdateMock).not.toHaveBeenCalled();
    expect(ctx.api.deleteForumTopic).not.toHaveBeenCalled();
  });

  it("replies that there is no active session and keeps a book topic that has none", async () => {
    mocked.currentSession = null;
    mocked.topicBinding = null;
    const ctx = createContext();

    await endCommand(ctx as never);

    expect(ctx.reply).toHaveBeenCalledWith("end.no_active_session", { message_thread_id: 777 });
    expect(mocked.sessionUpdateMock).not.toHaveBeenCalled();
    expect(ctx.api.deleteForumTopic).not.toHaveBeenCalled();
    expect(mocked.removeTopicBindingMock).not.toHaveBeenCalled();
  });

  it("keeps the topic when OpenCode archive fails", async () => {
    mocked.sessionUpdateMock.mockRejectedValueOnce(new Error("server down"));
    const ctx = createContext();

    await endCommand(ctx as never);

    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("end.archive_error"), {
      message_thread_id: 777,
    });
    expect(ctx.api.sendMessage).not.toHaveBeenCalled();
    expect(ctx.api.deleteForumTopic).not.toHaveBeenCalled();
    expect(mocked.removeTopicBindingMock).not.toHaveBeenCalled();
  });

  it("reports deletion-rights errors to General and clears archived session state", async () => {
    const ctx = createContext();
    ctx.api.deleteForumTopic = vi
      .fn()
      .mockRejectedValue(new Error("not enough rights to delete forum topic"));

    await endCommand(ctx as never);

    expect(ctx.api.sendMessage).toHaveBeenCalledWith(
      -100123,
      expect.stringContaining("end.topic_delete_no_rights"),
      { message_thread_id: 1 },
    );
    expect(mocked.clearSessionMock).toHaveBeenCalledWith("-100123:777");
    expect(mocked.removeTopicBindingMock).toHaveBeenCalledWith(-100123, 777);
  });

  it("times out a hanging topic deletion and clears archived session state", async () => {
    vi.useFakeTimers();
    const ctx = createContext();
    ctx.api.deleteForumTopic = vi.fn().mockReturnValue(new Promise(() => {}));

    const commandPromise = endCommand(ctx as never);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(10_000);
    await commandPromise;

    expect(ctx.api.sendMessage).toHaveBeenCalledWith(
      -100123,
      expect.stringContaining("end.topic_delete_error"),
      { message_thread_id: 1 },
    );
    expect(mocked.clearAllInteractionStateMock).toHaveBeenCalledWith(
      "end_command_completed",
      "-100123:777",
    );
    expect(mocked.clearSummarySessionMock).toHaveBeenCalledWith({
      serverId: "default",
      sessionId: "ses_123",
    });
    expect(mocked.pinnedClearMock).toHaveBeenCalledWith("-100123:777");
    expect(mocked.keyboardClearMock).toHaveBeenCalledWith("-100123:777");
    expect(mocked.clearSessionMock).toHaveBeenCalledWith("-100123:777");
    expect(mocked.clearProjectMock).toHaveBeenCalledWith("-100123:777");
    expect(mocked.clearCurrentAgentMock).toHaveBeenCalledWith("-100123:777");
    expect(mocked.clearCurrentModelMock).toHaveBeenCalledWith("-100123:777");
    expect(mocked.removeTopicBindingMock).toHaveBeenCalledWith(-100123, 777);

    vi.useRealTimers();
  });
});
