import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { subagentsCommand, handleSubagentCallback } from "../../../src/bot/commands/subagents.js";
import { interactionManager } from "../../../src/interaction/manager.js";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  sessionListMock: vi.fn(),
  sessionGetMock: vi.fn(),
  sessionActiveMock: vi.fn(),
  messageListMock: vi.fn(),
  registerTopicSessionBindingMock: vi.fn(),
  setCurrentSessionMock: vi.fn(),
  setCurrentProjectMock: vi.fn(),
  getCurrentProjectMock: vi.fn(),
  getProjectTagMock: vi.fn(),
  setSummarySessionMock: vi.fn(),
  clearInteractionMock: vi.fn(),
  getTopicBindingByScopeKeyMock: vi.fn(),
  getTopicBindingBySessionIdMock: vi.fn(),
  getCurrentSessionMock: vi.fn(),
  safeBackgroundTaskMock: vi.fn(),
}));

vi.mock("../../../src/server/client-scope.js", () => {
  const scopedClient = {
    session: {
      list: mocked.sessionListMock,
      get: mocked.sessionGetMock,
      active: mocked.sessionActiveMock,
    },
    message: {
      list: mocked.messageListMock,
    },
  };
  return {
    getClientForScope: vi.fn(async () => ({ serverId: "staging", client: scopedClient })),
  };
});

vi.mock("../../../src/topic/manager.js", () => ({
  getTopicBindingByScopeKey: mocked.getTopicBindingByScopeKeyMock,
  getTopicBindingBySessionId: mocked.getTopicBindingBySessionIdMock,
  registerTopicSessionBinding: mocked.registerTopicSessionBindingMock,
}));

vi.mock("../../../src/session/manager.js", () => ({
  getCurrentSession: mocked.getCurrentSessionMock,
  setCurrentSession: mocked.setCurrentSessionMock,
}));

vi.mock("../../../src/summary/aggregator.js", () => ({
  summaryAggregator: {
    clear: vi.fn(),
    setSession: mocked.setSummarySessionMock,
  },
}));

vi.mock("../../../src/interaction/cleanup.js", () => ({
  clearAllInteractionState: mocked.clearInteractionMock,
}));

vi.mock("../../../src/settings/manager.js", () => ({
  getCurrentProject: mocked.getCurrentProjectMock,
  setCurrentProject: mocked.setCurrentProjectMock,
  getProjectTag: mocked.getProjectTagMock,
  setCurrentAgent: vi.fn(),
  setCurrentModel: vi.fn(),
  TOPIC_SESSION_STATUS: { ACTIVE: "active" },
}));

vi.mock("../../../src/utils/safe-background-task.js", () => ({
  safeBackgroundTask: mocked.safeBackgroundTaskMock,
}));

function createTopicContext(threadId = 777): Context {
  return {
    chat: { id: 111, type: "supergroup", is_forum: true },
    message: { message_thread_id: threadId },
    reply: vi.fn().mockResolvedValue({ message_id: 123 }),
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    api: {
      createForumTopic: vi.fn().mockResolvedValue({ message_thread_id: 888 }),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 999 }),
      deleteMessage: vi.fn().mockResolvedValue(true),
    },
  } as unknown as Context;
}

function createCallbackContext(data: string, threadId = 777): Context {
  return {
    chat: { id: 111, type: "supergroup", is_forum: true },
    callbackQuery: {
      data,
      message: { message_id: 456, message_thread_id: threadId },
    } as Context["callbackQuery"],
    reply: vi.fn().mockResolvedValue({ message_id: 123 }),
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    api: {
      createForumTopic: vi.fn().mockResolvedValue({ message_thread_id: 888 }),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 999 }),
      deleteMessage: vi.fn().mockResolvedValue(true),
    },
  } as unknown as Context;
}

describe("bot/commands/subagents", () => {
  beforeEach(() => {
    interactionManager.clear("test_setup");
    mocked.sessionListMock.mockReset();
    mocked.sessionGetMock.mockReset();
    mocked.sessionActiveMock.mockReset();
    mocked.messageListMock.mockReset();
    mocked.registerTopicSessionBindingMock.mockReset();
    mocked.setCurrentSessionMock.mockReset();
    mocked.setCurrentProjectMock.mockReset();
    mocked.getCurrentProjectMock.mockReset();
    mocked.getProjectTagMock.mockReset();
    mocked.setSummarySessionMock.mockReset();
    mocked.clearInteractionMock.mockReset();
    mocked.getTopicBindingByScopeKeyMock.mockReset();
    mocked.getTopicBindingBySessionIdMock.mockReset();
    mocked.getCurrentSessionMock.mockReset();
    mocked.safeBackgroundTaskMock.mockReset();

    mocked.getCurrentProjectMock.mockReturnValue({ id: "p-1", worktree: "/repo" });
    mocked.getProjectTagMock.mockReturnValue("subagent");

    mocked.getTopicBindingByScopeKeyMock.mockReturnValue({
      sessionId: "parent-session-1",
      chatId: 111,
      threadId: 777,
      scopeKey: "111:777",
    });
  });

  it("rejects /subagents outside of a topic scope", async () => {
    const generalCtx = {
      chat: { id: 111, type: "supergroup", is_forum: true },
      message: { message_thread_id: undefined },
      reply: vi.fn().mockResolvedValue(undefined),
    } as unknown as Context;

    await subagentsCommand(generalCtx as never);

    expect(generalCtx.reply).toHaveBeenCalledWith(
      t("subagents.topic_only"),
      expect.anything(),
    );
  });

  it("lists all child sessions with task and model", async () => {
    mocked.sessionListMock.mockResolvedValueOnce({
      data: [
        {
          id: "child-1",
          parentID: "parent-session-1",
          title: "Refactor database models",
          agent: "build",
          model: { id: "claude-sonnet-4", providerID: "anthropic" },
          location: { directory: "/repo" },
          time: { created: 1000, updated: 2000 },
        },
        {
          id: "child-2",
          parentID: "parent-session-1",
          title: "Explore documentation",
          agent: "explore",
          model: { id: "gpt-5", providerID: "openai" },
          location: { directory: "/repo" },
          time: { created: 500, updated: 1500 },
        },
      ],
    });

    mocked.sessionActiveMock.mockResolvedValueOnce({
      "child-1": { type: "running" },
    });

    const ctx = createTopicContext(777);
    await subagentsCommand(ctx as never);

    expect(mocked.sessionListMock).toHaveBeenCalledWith({
      parentID: "parent-session-1",
      limit: 100,
    });

    const replyCalls = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls;
    expect(replyCalls.length).toBe(1);
    const text = replyCalls[0]?.[0] as string;
    expect(text).toContain("Refactor database models");
    expect(text).toContain("Explore documentation");

    const replyOptions = replyCalls[0]?.[1] as {
      reply_markup: { inline_keyboard: Array<Array<{ text: string; callback_data?: string }>> };
    };
    const keyboard = replyOptions.reply_markup.inline_keyboard;
    expect(keyboard[0]?.[0]?.callback_data).toBe("subagent:view:child-1");
    expect(keyboard[1]?.[0]?.callback_data).toBe("subagent:view:child-2");
  });

  it("active child opens a new live topic view and routes subsequent updates there", async () => {
    mocked.getCurrentProjectMock.mockReturnValue({ id: "p-parent", worktree: "/repo/parent" });
    mocked.sessionGetMock.mockResolvedValueOnce({
      id: "child-1",
      parentID: "parent-session-1",
      title: "Active Worker",
      location: { directory: "/repo/child-dir" },
      time: { created: 1000, updated: 2000 },
    });
    mocked.sessionActiveMock.mockResolvedValueOnce({
      "child-1": { type: "running" },
    });
    mocked.getTopicBindingBySessionIdMock.mockReturnValue(null);

    interactionManager.start(
      { kind: "inline", expectedInput: "callback", metadata: { menuKind: "subagents", messageId: 456 } },
      "111:777",
    );

    const ctx = createCallbackContext("subagent:view:child-1", 777);
    const handled = await handleSubagentCallback(ctx);

    expect(handled).toBe(true);
    // Creates forum topic
    expect(ctx.api.createForumTopic).toHaveBeenCalledWith(
      111,
      expect.stringContaining("Active Worker"),
      expect.anything(),
    );
    // Derives project info from child.location.directory
    expect(mocked.setCurrentProjectMock).toHaveBeenCalledWith(
      expect.objectContaining({ worktree: "/repo/child-dir", serverId: "staging" }),
      expect.any(String),
    );
    expect(mocked.setCurrentSessionMock).toHaveBeenCalledWith(
      expect.objectContaining({ id: "child-1", directory: "/repo/child-dir" }),
      expect.any(String),
    );
    // Registers topic binding for child session
    expect(mocked.registerTopicSessionBindingMock).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: "child-1",
        threadId: 888,
        projectWorktree: "/repo/child-dir",
      }),
    );
    // Sets session in summaryAggregator for subsequent live output routing
    expect(mocked.setSummarySessionMock).toHaveBeenCalledWith({
      serverId: "staging",
      sessionId: "child-1",
    });
  });

  it("active child reuses existing topic view if topic is already bound", async () => {
    mocked.sessionGetMock.mockResolvedValueOnce({
      id: "child-1",
      parentID: "parent-session-1",
      title: "Active Worker",
      location: { directory: "/repo/child-dir" },
      time: { created: 1000, updated: 2000 },
    });
    mocked.sessionActiveMock.mockResolvedValueOnce({
      "child-1": { type: "running" },
    });
    mocked.getTopicBindingBySessionIdMock.mockReturnValue({
      chatId: 111,
      threadId: 666,
      scopeKey: "111:666",
      topicName: "Worker Topic",
    });

    interactionManager.start(
      { kind: "inline", expectedInput: "callback", metadata: { menuKind: "subagents", messageId: 456 } },
      "111:777",
    );

    const ctx = createCallbackContext("subagent:view:child-1", 777);
    const handled = await handleSubagentCallback(ctx);

    expect(handled).toBe(true);
    // Does NOT create a new topic
    expect(ctx.api.createForumTopic).not.toHaveBeenCalled();
    // Refreshes current session and project on existing binding
    expect(mocked.setCurrentSessionMock).toHaveBeenCalledWith(
      expect.objectContaining({ id: "child-1", directory: "/repo/child-dir" }),
      "111:666",
    );
    expect(mocked.setCurrentProjectMock).toHaveBeenCalledWith(
      expect.objectContaining({ worktree: "/repo/child-dir" }),
      "111:666",
    );
    // Reuses and sets summaryAggregator for subsequent updates
    expect(mocked.setSummarySessionMock).toHaveBeenCalledWith({
      serverId: "staging",
      sessionId: "child-1",
    });
  });

  it("active child handles topic create failure with user-facing error message", async () => {
    mocked.sessionGetMock.mockResolvedValueOnce({
      id: "child-1",
      parentID: "parent-session-1",
      title: "Active Worker",
      location: { directory: "/repo" },
      time: { created: 1000, updated: 2000 },
    });
    mocked.sessionActiveMock.mockResolvedValueOnce({
      "child-1": { type: "running" },
    });
    mocked.getTopicBindingBySessionIdMock.mockReturnValue(null);

    interactionManager.start(
      { kind: "inline", expectedInput: "callback", metadata: { menuKind: "subagents", messageId: 456 } },
      "111:777",
    );

    const ctx = createCallbackContext("subagent:view:child-1", 777);
    (ctx.api.createForumTopic as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error("Telegram: Not enough rights to create forum topic"),
    );

    const handled = await handleSubagentCallback(ctx);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(
      t("subagents.topic_create_error"),
      expect.anything(),
    );
    expect(mocked.registerTopicSessionBindingMock).not.toHaveBeenCalled();
  });

  it("completed child displays history in current topic thread with HTML formatting", async () => {
    mocked.sessionGetMock.mockResolvedValueOnce({
      id: "child-completed",
      parentID: "parent-session-1",
      title: "Completed Task",
      model: { id: "gpt-5", providerID: "openai" },
      location: { directory: "/repo" },
      time: { created: 1000, updated: 2000 },
    });
    // Not running in active sessions
    mocked.sessionActiveMock.mockResolvedValueOnce({});
    mocked.messageListMock.mockResolvedValueOnce({
      data: [
        {
          type: "assistant",
          content: [{ type: "text", text: "Finished the task successfully!" }],
          time: { created: 2000 },
        },
        {
          type: "user",
          text: "Do the task please",
          time: { created: 1000 },
        },
      ],
    });

    interactionManager.start(
      { kind: "inline", expectedInput: "callback", metadata: { menuKind: "subagents", messageId: 456 } },
      "111:777",
    );

    const ctx = createCallbackContext("subagent:view:child-completed", 777);
    const handled = await handleSubagentCallback(ctx);

    expect(handled).toBe(true);
    // Did NOT create a forum topic
    expect(ctx.api.createForumTopic).not.toHaveBeenCalled();
    // Replies with history using parse_mode: HTML
    const replyCalls = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls;
    expect(replyCalls.length).toBe(1);
    const historyText = replyCalls[0]?.[0] as string;
    const replyOptions = replyCalls[0]?.[1] as { parse_mode?: string };
    expect(replyOptions.parse_mode).toBe("HTML");
    expect(historyText).toContain("Completed Task");
    expect(historyText).toContain("Finished the task successfully!");
  });

  it("bounds long completed child history to Telegram message limit", async () => {
    mocked.sessionGetMock.mockResolvedValueOnce({
      id: "child-long",
      parentID: "parent-session-1",
      title: "Task with massive output",
      model: { id: "gpt-5", providerID: "openai" },
      location: { directory: "/repo" },
      time: { created: 1000, updated: 2000 },
    });
    mocked.sessionActiveMock.mockResolvedValueOnce({});
    mocked.messageListMock.mockResolvedValueOnce({
      data: [
        {
          type: "assistant",
          content: [{ type: "text", text: "A".repeat(5000) }],
          time: { created: 2000 },
        },
        {
          type: "user",
          text: "B".repeat(5000),
          time: { created: 1000 },
        },
      ],
    });

    interactionManager.start(
      { kind: "inline", expectedInput: "callback", metadata: { menuKind: "subagents", messageId: 456 } },
      "111:777",
    );

    const ctx = createCallbackContext("subagent:view:child-long", 777);
    const handled = await handleSubagentCallback(ctx);

    expect(handled).toBe(true);
    const replyCalls = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls;
    expect(replyCalls.length).toBe(1);
    const historyText = replyCalls[0]?.[0] as string;
    expect(historyText.length).toBeLessThanOrEqual(4096);
  });

  it("caps child list when more than 20 exist and shows capped notice", async () => {
    const manyChildren = Array.from({ length: 25 }, (_, i) => ({
      id: `child-${i + 1}`,
      parentID: "parent-session-1",
      title: `Subagent Task ${i + 1}`,
      agent: "build",
      location: { directory: "/repo" },
      time: { created: 1000 + i, updated: 2000 + i },
    }));

    mocked.sessionListMock.mockResolvedValueOnce({ data: manyChildren });
    mocked.sessionActiveMock.mockResolvedValueOnce({});

    const ctx = createTopicContext(777);
    await subagentsCommand(ctx as never);

    const replyCalls = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls;
    expect(replyCalls.length).toBe(1);
    const text = replyCalls[0]?.[0] as string;
    expect(text).toContain(t("subagents.capped", { count: 20, total: 25 }));

    const replyOptions = replyCalls[0]?.[1] as {
      reply_markup: { inline_keyboard: Array<Array<{ text: string; callback_data?: string }>> };
    };
    const keyboard = replyOptions.reply_markup.inline_keyboard;
    // 20 child buttons + 1 cancel button row = 21 rows
    const childButtons = keyboard.flat().filter((btn) => btn.callback_data?.startsWith("subagent:view:"));
    expect(childButtons).toHaveLength(20);
    const cancelButtons = keyboard.flat().filter((btn) => btn.callback_data === "inline:cancel:subagents");
    expect(cancelButtons).toHaveLength(1);
  });
});
