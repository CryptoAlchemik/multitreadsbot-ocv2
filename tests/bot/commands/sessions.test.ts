import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleSessionSelect } from "../../../src/bot/commands/sessions.js";
import { sessionsCommand } from "../../../src/bot/commands/sessions-list.js";
import { interactionManager } from "../../../src/interaction/manager.js";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  currentProject: {
    id: "project-1",
    worktree: "/repo",
  } as { id: string; worktree: string; name?: string } | null,
  projectTag: undefined as string | undefined,
  sessionListMock: vi.fn(),
  scopedSessionListMock: vi.fn(),
  sessionGetMock: vi.fn(),
  sessionActiveMock: vi.fn(),
  messageListMock: vi.fn(),
  scopedMessageListMock: vi.fn(),
  setCurrentProjectMock: vi.fn(),
  registerTopicSessionBindingMock: vi.fn(),
  setCurrentSessionMock: vi.fn(),
  setCurrentModelMock: vi.fn(),
  clearSummaryMock: vi.fn(),
  setSummarySessionMock: vi.fn(),
  clearInteractionMock: vi.fn(),
  keyboardInitializeMock: vi.fn(),
  keyboardGetKeyboardMock: vi.fn(() => ({ inline_keyboard: [] })),
  keyboardUpdateContextMock: vi.fn(),
  keyboardGetContextInfoMock: vi.fn(() => null),
  pinnedIsInitializedMock: vi.fn(() => false),
  pinnedInitializeMock: vi.fn(),
  pinnedOnSessionChangeMock: vi.fn(),
  pinnedLoadContextFromHistoryMock: vi.fn(),
  pinnedGetContextInfoMock: vi.fn(() => null),
  pinnedGetContextLimitMock: vi.fn(() => 0),
  pinnedRefreshContextLimitMock: vi.fn(),
  safeBackgroundTaskMock: vi.fn(),
  gitWorktreeContextMock: vi.fn(),
}));

vi.mock("../../../src/git/worktree.js", () => ({
  getGitWorktreeContext: mocked.gitWorktreeContextMock,
}));

vi.mock("../../../src/server/client-scope.js", () => {
  const scopedClient = {
    session: {
      list: mocked.scopedSessionListMock,
      get: mocked.sessionGetMock,
      active: mocked.sessionActiveMock,
    },
    message: {
      list: mocked.scopedMessageListMock,
    },
  };
  return {
    getClientForScope: vi.fn(async () => ({ serverId: "staging", client: scopedClient })),
    getClientForServer: vi.fn(async () => ({ serverId: "staging", client: scopedClient })),
  };
});

vi.mock("../../../src/opencode/client.js", () => ({
  opencodeClient: {
    session: {
      list: mocked.sessionListMock,
      get: mocked.sessionGetMock,
      active: mocked.sessionActiveMock,
    },
    message: {
      list: mocked.messageListMock,
    },
  },
}));

vi.mock("../../../src/settings/manager.js", () => ({
  getCurrentProject: vi.fn(() => mocked.currentProject),
  getProjectTag: vi.fn(() => mocked.projectTag),
  setCurrentProject: mocked.setCurrentProjectMock,
  setCurrentAgent: vi.fn(),
  setCurrentModel: mocked.setCurrentModelMock,
  getCurrentAgent: vi.fn(() => "build"),
  getCurrentModel: vi.fn(() => ({ providerID: "openai", modelID: "gpt-5" })),
  getOrchestrationSettings: vi.fn(() => undefined),
  setOrchestrationSettings: vi.fn(),
  TOPIC_SESSION_STATUS: { ACTIVE: "active" },
}));

vi.mock("../../../src/topic/manager.js", () => ({
  getTopicBindingBySessionId: vi.fn(),
  registerTopicSessionBinding: mocked.registerTopicSessionBindingMock,
}));

vi.mock("../../../src/session/manager.js", () => ({
  setCurrentSession: mocked.setCurrentSessionMock,
}));

vi.mock("../../../src/agent/manager.js", () => ({
  getStoredAgent: vi.fn(() => "build"),
  resolveProjectAgent: vi.fn(async (agent: string) => agent),
}));

vi.mock("../../../src/summary/aggregator.js", () => ({
  summaryAggregator: {
    clear: mocked.clearSummaryMock,
    setSession: mocked.setSummarySessionMock,
  },
}));

vi.mock("../../../src/interaction/cleanup.js", () => ({
  clearAllInteractionState: mocked.clearInteractionMock,
}));

vi.mock("../../../src/keyboard/manager.js", () => ({
  keyboardManager: {
    initialize: mocked.keyboardInitializeMock,
    getKeyboard: mocked.keyboardGetKeyboardMock,
    updateContext: mocked.keyboardUpdateContextMock,
    getContextInfo: mocked.keyboardGetContextInfoMock,
  },
}));

vi.mock("../../../src/pinned/manager.js", () => ({
  pinnedMessageManager: {
    isInitialized: mocked.pinnedIsInitializedMock,
    initialize: mocked.pinnedInitializeMock,
    onSessionChange: mocked.pinnedOnSessionChangeMock,
    loadContextFromHistory: mocked.pinnedLoadContextFromHistoryMock,
    getContextInfo: mocked.pinnedGetContextInfoMock,
    getContextLimit: mocked.pinnedGetContextLimitMock,
    refreshContextLimit: mocked.pinnedRefreshContextLimitMock,
  },
}));

vi.mock("../../../src/utils/safe-background-task.js", () => ({
  safeBackgroundTask: mocked.safeBackgroundTaskMock,
}));

type SessionStub = {
  id: string;
  title: string;
  location: { directory: string };
  time: {
    created: number;
    archived?: number;
  };
};

function createSession(index: number): SessionStub {
  return {
    id: `session-${index + 1}`,
    title: `Session ${index + 1}`,
    location: { directory: "/repo" },
    time: {
      created: 1700000000000 + index * 1000,
    },
  };
}

function assistantMessage(text: string, created: number) {
  return {
    type: "assistant",
    content: [{ type: "text", text }],
    model: { id: "gpt-5", providerID: "openai" },
    time: { created },
  };
}

function userMessage(text: string, created: number) {
  return { type: "user", text, time: { created } };
}

function sessionInfo(title: string, extra: Record<string, unknown> = {}) {
  return { id: "session-1", title, location: { directory: "/repo" }, ...extra };
}

function createSessionPage(sessions: SessionStub[], next: string | null = null) {
  return { data: sessions, cursor: { next } };
}

function createCommandContext(): Context {
  return {
    chat: { id: 111 },
    reply: vi.fn().mockResolvedValue({ message_id: 456 }),
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    api: {
      sendMessage: vi.fn().mockResolvedValue({ message_id: 999 }),
      deleteMessage: vi.fn().mockResolvedValue(true),
      editMessageText: vi.fn().mockResolvedValue(true),
    },
  } as unknown as Context;
}

function createCallbackContext(data: string, messageId: number, isForumGeneral = false): Context {
  return {
    chat: isForumGeneral
      ? { id: 111, type: "supergroup", is_forum: true }
      : { id: 111 },
    callbackQuery: {
      data,
      message: {
        message_id: messageId,
        message_thread_id: isForumGeneral ? 1 : 777,
      },
    } as Context["callbackQuery"],
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    editMessageText: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue(undefined),
    api: {
      createForumTopic: vi.fn().mockResolvedValue({ message_thread_id: 999 }),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 888 }),
      deleteMessage: vi.fn().mockResolvedValue(true),
      editMessageText: vi.fn().mockResolvedValue(true),
    },
  } as unknown as Context;
}

function startActiveSessionInlineMenu(scopeKey = "111:777"): void {
  interactionManager.start(
    {
      kind: "inline",
      expectedInput: "callback",
      metadata: {
        menuKind: "session",
        messageId: 456,
      },
    },
    scopeKey,
  );
}

function getKeyboardButtons(ctx: Context): Array<Array<{ text: string; callback_data?: string }>> {
  const calls = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls;
  const options = calls[0]?.[1] as {
    reply_markup: { inline_keyboard: Array<Array<{ text: string; callback_data?: string }>> };
  };
  return options.reply_markup.inline_keyboard;
}

const temporaryDirectories: string[] = [];

describe("bot/commands/sessions", () => {
  afterEach(async () => {
    await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
  });

  beforeEach(() => {
    interactionManager.clear("test_setup");
    mocked.currentProject = {
      id: "project-1",
      worktree: "/repo",
    };
    mocked.projectTag = undefined;

    mocked.sessionListMock.mockReset();
    mocked.scopedSessionListMock.mockReset();
    mocked.scopedSessionListMock.mockImplementation((...args) => mocked.sessionListMock(...args));
    mocked.sessionGetMock.mockReset();
    mocked.sessionGetMock.mockResolvedValue(sessionInfo("Default Session"));
    mocked.sessionActiveMock.mockReset();
    mocked.sessionActiveMock.mockResolvedValue({});
    mocked.messageListMock.mockReset();
    mocked.scopedMessageListMock.mockReset();
    mocked.setCurrentProjectMock.mockReset();
    mocked.registerTopicSessionBindingMock.mockReset();
    mocked.messageListMock.mockResolvedValue({
      data: [assistantMessage("Latest agent reply", 2)],
    });
    mocked.scopedMessageListMock.mockResolvedValue({
      data: [assistantMessage("Scoped agent reply", 2)],
    });
    mocked.setCurrentSessionMock.mockReset();
    mocked.setCurrentModelMock.mockReset();
    mocked.clearSummaryMock.mockReset();
    mocked.setSummarySessionMock.mockReset();
    mocked.clearInteractionMock.mockReset();
    mocked.keyboardInitializeMock.mockReset();
    mocked.keyboardGetKeyboardMock.mockReset();
    mocked.keyboardGetKeyboardMock.mockReturnValue({ inline_keyboard: [] });
    mocked.keyboardUpdateContextMock.mockReset();
    mocked.keyboardGetContextInfoMock.mockReset();
    mocked.keyboardGetContextInfoMock.mockReturnValue(null);
    mocked.pinnedIsInitializedMock.mockReset();
    mocked.pinnedIsInitializedMock.mockReturnValue(false);
    mocked.pinnedInitializeMock.mockReset();
    mocked.pinnedOnSessionChangeMock.mockReset();
    mocked.pinnedOnSessionChangeMock.mockResolvedValue(undefined);
    mocked.pinnedLoadContextFromHistoryMock.mockReset();
    mocked.pinnedLoadContextFromHistoryMock.mockResolvedValue(undefined);
    mocked.pinnedGetContextInfoMock.mockReset();
    mocked.pinnedGetContextInfoMock.mockReturnValue(null);
    mocked.pinnedGetContextLimitMock.mockReset();
    mocked.pinnedGetContextLimitMock.mockReturnValue(0);
    mocked.pinnedRefreshContextLimitMock.mockReset();
    mocked.pinnedRefreshContextLimitMock.mockResolvedValue(undefined);
    mocked.safeBackgroundTaskMock.mockReset();
    mocked.gitWorktreeContextMock.mockReset();
    mocked.gitWorktreeContextMock.mockResolvedValue(null);
  });

  it("lists sessions through the current scope server client", async () => {
    const ctx = createCommandContext();
    mocked.scopedSessionListMock.mockResolvedValueOnce(createSessionPage([createSession(0)]));

    await sessionsCommand(ctx as never);

    expect(mocked.scopedSessionListMock).toHaveBeenCalledWith({
      directory: "/repo",
      parentID: null,
      limit: 10,
    });
    expect(mocked.sessionListMock).not.toHaveBeenCalled();
  });

  it("lists and sorts sessions from every Git worktree in the same project", async () => {
    const root = await mkdtemp(join(tmpdir(), "session-worktrees-"));
    const projectPath = join(root, "repo");
    const featurePath = join(root, "feature");
    await mkdir(projectPath);
    await mkdir(featurePath);
    mocked.currentProject = { ...mocked.currentProject, worktree: projectPath };
    mocked.gitWorktreeContextMock.mockResolvedValue({
      mainProjectPath: projectPath,
      activeWorktreePath: projectPath,
      branch: "main",
      isLinkedWorktree: false,
      worktrees: [
        { path: projectPath, branch: "main", isCurrent: true, isMain: true },
        { path: featurePath, branch: "feat/feature", isCurrent: false, isMain: false },
      ],
    });
    mocked.sessionListMock
      .mockResolvedValueOnce(
        createSessionPage([{ ...createSession(0), time: { created: 100 } }]),
      )
      .mockResolvedValueOnce(
        createSessionPage([
          {
            ...createSession(1),
            id: "feature-session",
            title: "Feature Session",
            location: { directory: featurePath },
            time: { created: 200 },
          },
        ]),
      );

    const ctx = createCommandContext();
    try {
      await sessionsCommand(ctx as never);

      expect(mocked.sessionListMock).toHaveBeenNthCalledWith(1, {
        directory: projectPath,
        parentID: null,
        limit: 10,
      });
      expect(mocked.sessionListMock).toHaveBeenNthCalledWith(2, {
        directory: featurePath,
        parentID: null,
        limit: 10,
      });
      const rows = getKeyboardButtons(ctx);
      expect(rows[0]?.[0]?.callback_data).toBe("session:feature-session");
      expect(rows[1]?.[0]?.callback_data).toBe("session:session-1");
      expect(rows[0]?.[0]?.text).toContain("feat/feature");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("keeps non-Git projects on the existing one-directory query", async () => {
    mocked.sessionListMock.mockResolvedValueOnce(createSessionPage([createSession(0)]));
    const ctx = createCommandContext();

    await sessionsCommand(ctx as never);

    expect(mocked.gitWorktreeContextMock).toHaveBeenCalledWith("/repo");
    expect(mocked.sessionListMock).toHaveBeenCalledTimes(1);
    expect(mocked.sessionListMock).toHaveBeenCalledWith({ directory: "/repo", parentID: null, limit: 10 });
  });

  it("shows next-page button when sessions exceed page size", async () => {
    mocked.sessionListMock
      .mockResolvedValueOnce(createSessionPage(Array.from({ length: 10 }, (_, index) => createSession(index)), "opaque-next"))
      .mockResolvedValueOnce(createSessionPage([createSession(10)]));

    const ctx = createCommandContext();
    await sessionsCommand(ctx as never);

    expect(mocked.sessionListMock).toHaveBeenNthCalledWith(1, {
      directory: "/repo",
      parentID: null,
      limit: 10,
    });
    expect(mocked.sessionListMock).toHaveBeenNthCalledWith(2, {
      directory: "/repo",
      parentID: null,
      limit: 10,
      cursor: "opaque-next",
    });

    const keyboardRows = getKeyboardButtons(ctx);
    expect(keyboardRows[0]?.[0]?.callback_data).toBe("session:session-1");
    expect(keyboardRows[9]?.[0]?.callback_data).toBe("session:session-10");
    expect(keyboardRows[10]?.[0]?.callback_data).toBe("session:page:1");
    expect(keyboardRows[11]?.[0]?.callback_data).toBe("session:archived:0");
    expect(keyboardRows[12]?.[0]?.callback_data).toBe("inline:cancel:session");
  });

  it("hides archived sessions by default and offers an archived sessions button", async () => {
    const activeSession = createSession(0);
    const archivedSession = {
      ...createSession(1),
      time: {
        ...createSession(1).time,
        archived: 1700000100000,
      },
    };
    mocked.sessionListMock.mockResolvedValueOnce(createSessionPage([activeSession, archivedSession]));

    const ctx = createCommandContext();
    await sessionsCommand(ctx as never);

    const keyboardRows = getKeyboardButtons(ctx);
    expect(keyboardRows[0]?.[0]?.callback_data).toBe("session:session-1");
    expect(keyboardRows[1]?.[0]?.callback_data).toBe("session:archived:0");
    expect(keyboardRows[1]?.[0]?.text).toBe(t("sessions.button.show_archived"));
    expect(keyboardRows[2]?.[0]?.callback_data).toBe("inline:cancel:session");
  });

  it("treats sessions archived via metadata by /end as archived", async () => {
    const activeSession = createSession(0);
    const endedSession = {
      ...createSession(1),
      metadata: { archived: 1700000100000, archivedBy: "telegram-end" },
    };
    mocked.sessionListMock.mockResolvedValueOnce(createSessionPage([activeSession, endedSession]));

    const ctx = createCommandContext();
    await sessionsCommand(ctx as never);

    const keyboardRows = getKeyboardButtons(ctx);
    expect(keyboardRows[0]?.[0]?.callback_data).toBe("session:session-1");
    expect(keyboardRows[1]?.[0]?.callback_data).toBe("session:archived:0");
  });

  it("continues past an archived-only raw page to show later active sessions", async () => {
    const archivedSession = {
      ...createSession(0),
      time: { ...createSession(0).time, archived: 1700000100000 },
    };
    mocked.sessionListMock
      .mockResolvedValueOnce(createSessionPage([archivedSession], "opaque-active"))
      .mockResolvedValueOnce(createSessionPage([createSession(1)]));
    const ctx = createCommandContext();

    await sessionsCommand(ctx as never);

    expect(ctx.reply).toHaveBeenCalledTimes(1);
    expect(getKeyboardButtons(ctx)[0]?.[0]?.callback_data).toBe("session:session-2");
    expect(mocked.sessionListMock).toHaveBeenNthCalledWith(2, {
      directory: "/repo",
      parentID: null,
      limit: 10,
      cursor: "opaque-active",
    });
  });

  it("fills the visible page across mixed raw cursor pages", async () => {
    const archivedSession = {
      ...createSession(0),
      time: { ...createSession(0).time, archived: 1700000100000 },
    };
    mocked.sessionListMock
      .mockResolvedValueOnce(createSessionPage([createSession(1), archivedSession], "opaque-more"))
      .mockResolvedValueOnce(createSessionPage([createSession(2)]));
    const ctx = createCommandContext();

    await sessionsCommand(ctx as never);

    const keyboardRows = getKeyboardButtons(ctx);
    expect(keyboardRows[0]?.[0]?.callback_data).toBe("session:session-2");
    expect(keyboardRows[1]?.[0]?.callback_data).toBe("session:session-3");
    expect(keyboardRows.some((row) => row[0]?.callback_data === "session:page:1")).toBe(false);
  });

  it("removes next navigation when remaining cursor rows are archived", async () => {
    const archivedSessions = Array.from({ length: 2 }, (_, index) => ({
      ...createSession(index + 10),
      time: { ...createSession(index + 10).time, archived: 1700000100000 + index },
    }));
    mocked.sessionListMock
      .mockResolvedValueOnce(
        createSessionPage(Array.from({ length: 10 }, (_, index) => createSession(index)), "opaque-archived"),
      )
      .mockResolvedValueOnce(createSessionPage(archivedSessions));
    const ctx = createCommandContext();

    await sessionsCommand(ctx as never);

    const keyboardRows = getKeyboardButtons(ctx);
    expect(keyboardRows[9]?.[0]?.callback_data).toBe("session:session-10");
    expect(keyboardRows.some((row) => row[0]?.callback_data === "session:page:1")).toBe(false);
  });

  it("handles archived sessions callback and preserves archived mode in pagination", async () => {
    const sessions = Array.from({ length: 10 }, (_, index) => ({
      ...createSession(index),
      time: {
        ...createSession(index).time,
        archived: 1700000100000 + index,
      },
    }));
    mocked.sessionListMock
      .mockResolvedValueOnce(createSessionPage(sessions, "opaque-next"))
      .mockResolvedValueOnce(createSessionPage([{ ...createSession(10), time: { ...createSession(10).time, archived: 1700000100010 } }]));

    startActiveSessionInlineMenu();

    const ctx = createCallbackContext("session:archived:0", 456);
    const handled = await handleSessionSelect(ctx);

    expect(handled).toBe(true);
    expect(mocked.sessionListMock).toHaveBeenNthCalledWith(1, {
      directory: "/repo",
      parentID: null,
      limit: 10,
    });
    expect(ctx.editMessageText).toHaveBeenCalledTimes(1);

    const [text, options] = (ctx.editMessageText as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      { reply_markup: { inline_keyboard: Array<Array<{ callback_data?: string }>> } },
    ];

    expect(text).toContain(t("sessions.select_with_archived"));
    expect(text).toContain("Routed to server");
    const inlineRows = options.reply_markup.inline_keyboard;
    expect(inlineRows[0]?.[0]?.callback_data).toBe("session:session-1");
    expect(inlineRows[9]?.[0]?.callback_data).toBe("session:session-10");
    expect(inlineRows[10]?.[0]?.callback_data).toBe("session:archived:1");
    expect(inlineRows[11]?.[0]?.callback_data).toBe("inline:cancel:session");
  });

  it("handles next-page callback and renders second page with prev button", async () => {
    mocked.sessionListMock
      .mockResolvedValueOnce(createSessionPage(Array.from({ length: 10 }, (_, index) => createSession(index)), "opaque-next"))
      .mockResolvedValueOnce(createSessionPage([createSession(10), createSession(11)]));

    startActiveSessionInlineMenu();

    const ctx = createCallbackContext("session:page:1", 456);
    const handled = await handleSessionSelect(ctx);

    expect(handled).toBe(true);
    expect(mocked.sessionListMock).toHaveBeenNthCalledWith(1, {
      directory: "/repo",
      parentID: null,
      limit: 10,
    });
    expect(ctx.editMessageText).toHaveBeenCalledTimes(1);

    const [text, options] = (ctx.editMessageText as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      { reply_markup: { inline_keyboard: Array<Array<{ callback_data?: string }>> } },
    ];

    expect(text).toContain(t("sessions.select_page", { page: 2 }));
    expect(text).toContain("Routed to server");
    const inlineRows = options.reply_markup.inline_keyboard;
    expect(inlineRows[0]?.[0]?.callback_data).toBe("session:session-11");
    expect(inlineRows[1]?.[0]?.callback_data).toBe("session:session-12");
    expect(inlineRows[2]?.[0]?.callback_data).toBe("session:page:0");
    expect(inlineRows[3]?.[0]?.callback_data).toBe("session:archived:0");
    expect(inlineRows[4]?.[0]?.callback_data).toBe("inline:cancel:session");
  });

  it("returns page-empty callback message when requested page has no sessions", async () => {
    mocked.sessionListMock.mockResolvedValueOnce(createSessionPage([]));

    startActiveSessionInlineMenu();

    const ctx = createCallbackContext("session:page:2", 456);
    const handled = await handleSessionSelect(ctx);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("sessions.page_empty_callback"),
    });
    expect(ctx.editMessageText).not.toHaveBeenCalled();
  });

  it("keeps active menu and interaction state when page load fails", async () => {
    mocked.sessionListMock.mockRejectedValueOnce(new Error("session list failed"));

    startActiveSessionInlineMenu();

    const ctx = createCallbackContext("session:page:1", 456);
    const handled = await handleSessionSelect(ctx);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("sessions.page_load_error_callback"),
    });
    expect((ctx.api.deleteMessage as ReturnType<typeof vi.fn>).mock.calls).toEqual([]);
    expect(ctx.deleteMessage).not.toHaveBeenCalled();
    expect(mocked.clearInteractionMock).not.toHaveBeenCalled();
  });

  it("keeps generic selection error flow when session details fetch fails", async () => {
    mocked.sessionGetMock.mockRejectedValueOnce(new Error("session get failed"));

    startActiveSessionInlineMenu();

    const ctx = createCallbackContext("session:session-1", 456);
    const handled = await handleSessionSelect(ctx);

    expect(handled).toBe(true);
    expect(mocked.clearInteractionMock).toHaveBeenCalledWith("session_select_error", "111:777");
    expect(ctx.answerCallbackQuery).toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(t("sessions.select_error"), {
      message_thread_id: 777,
    });
  });

  it("routes selected session confirmation and preview to current thread", async () => {
    mocked.sessionGetMock.mockResolvedValueOnce(sessionInfo("Thread Session"));

    mocked.pinnedGetContextLimitMock.mockReturnValue(200000);

    startActiveSessionInlineMenu();
    const ctx = createCallbackContext("session:session-1", 456);
    const handled = await handleSessionSelect(ctx);

    expect(handled).toBe(true);

    const sendMessageCalls = (ctx.api.sendMessage as ReturnType<typeof vi.fn>).mock.calls;
    expect(sendMessageCalls.length).toBeGreaterThanOrEqual(2);
    expect(sendMessageCalls[0]?.[2]).toMatchObject({ message_thread_id: 777 });

    const selectedCall = sendMessageCalls.find(
      (call) => typeof call[1] === "string" && (call[1] as string).includes("Thread Session"),
    );
    expect(selectedCall?.[2]).toMatchObject({ message_thread_id: 777 });

    expect(mocked.safeBackgroundTaskMock).toHaveBeenCalledTimes(1);
    const queued = mocked.safeBackgroundTaskMock.mock.calls[0]?.[0] as {
      task: () => Promise<void>;
    };
    await queued.task();

    const allCalls = (ctx.api.sendMessage as ReturnType<typeof vi.fn>).mock.calls;
    const previewCall = allCalls[allCalls.length - 1];
    expect(previewCall?.[2]).toMatchObject({ message_thread_id: 777 });
    expect(previewCall?.[1]).toContain(t("sessions.resume.assistant_title"));
  });

  it("switches the project context to the worktree owning a selected session", async () => {
    const root = await mkdtemp(join(tmpdir(), "session-selected-worktree-"));
    const projectPath = join(root, "repo");
    const featurePath = join(root, "feature");
    await mkdir(projectPath);
    await mkdir(featurePath);
    mocked.gitWorktreeContextMock.mockResolvedValue({
      mainProjectPath: projectPath,
      activeWorktreePath: projectPath,
      branch: "main",
      isLinkedWorktree: false,
      worktrees: [
        { path: projectPath, branch: "main", isCurrent: true, isMain: true },
        { path: featurePath, branch: "feat/feature", isCurrent: false, isMain: false },
      ],
    });
    mocked.sessionGetMock.mockResolvedValueOnce({
      id: "feature-session",
      title: "Feature Session",
      location: { directory: featurePath },
    });
    startActiveSessionInlineMenu();

    try {
      await handleSessionSelect(createCallbackContext("session:feature-session", 456));

      expect(mocked.setCurrentProjectMock).toHaveBeenCalledWith(
        expect.objectContaining({ worktree: featurePath }),
        expect.any(String),
      );
      expect(mocked.setCurrentSessionMock).toHaveBeenCalledWith(
        expect.objectContaining({ directory: featurePath }),
        expect.any(String),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("loads preview history from the scoped client", async () => {
    mocked.sessionGetMock.mockResolvedValueOnce(sessionInfo("Thread Session"));
    startActiveSessionInlineMenu();

    await handleSessionSelect(createCallbackContext("session:session-1", 456));

    const queued = mocked.safeBackgroundTaskMock.mock.calls[0]?.[0] as {
      task: () => Promise<void>;
    };
    await queued.task();

    expect(mocked.scopedMessageListMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      limit: 1,
      order: "desc",
      type: "assistant",
    });
    expect(mocked.messageListMock).not.toHaveBeenCalled();
  });

  it("copies the resolved server into a legacy General project when creating a topic", async () => {
    mocked.sessionGetMock.mockResolvedValueOnce(sessionInfo("Topic Session"));
    const ctx = createCallbackContext("session:session-1", 456, true);
    startActiveSessionInlineMenu("111:1");

    await handleSessionSelect(ctx);

    expect(mocked.setCurrentProjectMock).toHaveBeenCalledWith(
      { id: "project-1", worktree: "/repo", serverId: "staging" },
      expect.any(String),
    );
  });

  it("syncs the session model into the created topic scope", async () => {
    mocked.sessionGetMock.mockResolvedValue(
      sessionInfo("Topic Session", { model: { id: "gpt-5.5", providerID: "cliproxy" } }),
    );
    mocked.scopedMessageListMock.mockResolvedValue({ data: [] });

    const ctx = createCallbackContext("session:session-1", 456, true);
    startActiveSessionInlineMenu("111:1");

    await handleSessionSelect(ctx);

    expect(mocked.setCurrentModelMock).toHaveBeenCalledWith(
      { providerID: "cliproxy", modelID: "gpt-5.5", variant: "default" },
      expect.any(String),
    );
  });

  it("falls back to the last visible turn when no assistant reply exists", async () => {
    mocked.sessionGetMock.mockResolvedValueOnce(sessionInfo("Thread Session"));
    mocked.scopedMessageListMock.mockResolvedValue({
      data: [userMessage("Latest user note", 1)],
    });

    mocked.pinnedGetContextLimitMock.mockReturnValue(200000);

    startActiveSessionInlineMenu();
    const ctx = createCallbackContext("session:session-1", 456);
    await handleSessionSelect(ctx);

    const queued = mocked.safeBackgroundTaskMock.mock.calls[0]?.[0] as {
      task: () => Promise<void>;
    };
    await queued.task();

    const allCalls = (ctx.api.sendMessage as ReturnType<typeof vi.fn>).mock.calls;
    const previewCall = allCalls[allCalls.length - 1];
    expect(previewCall?.[1]).toContain(t("sessions.resume.last_turn_title"));
    expect(previewCall?.[1]).toContain("Latest user note");
  });

  it("does not convert a successful selection into an error when menu deletion fails", async () => {
    mocked.sessionGetMock.mockResolvedValueOnce(sessionInfo("Thread Session"));

    mocked.pinnedGetContextLimitMock.mockReturnValue(200000);

    startActiveSessionInlineMenu();
    const ctx = createCallbackContext("session:session-1", 456);
    (ctx.deleteMessage as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error("delete failed"),
    );

    const handled = await handleSessionSelect(ctx);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalled();
    expect(ctx.reply).not.toHaveBeenCalledWith(t("sessions.select_error"), expect.anything());
  });

  it("in General topic with a selected project, lists that project's sessions across its worktrees and offers periods as a button", async () => {
    const linkedWorktreeDirectory = await mkdtemp(join(tmpdir(), "sessions-general-worktree-"));
    temporaryDirectories.push(linkedWorktreeDirectory);
    mocked.gitWorktreeContextMock.mockResolvedValue({
      mainProjectPath: "/repo",
      activeWorktreePath: "/repo",
      branch: "main",
      isLinkedWorktree: false,
      worktrees: [
        { path: "/repo", branch: "main", isCurrent: true, isMain: true },
        { path: linkedWorktreeDirectory, branch: "feat/feature", isCurrent: false, isMain: false },
      ],
    });
    mocked.sessionListMock
      .mockResolvedValueOnce(createSessionPage([{ ...createSession(0), time: { created: 100 } }]))
      .mockResolvedValueOnce(
        createSessionPage([
          {
            ...createSession(1),
            id: "feature-session",
            title: "Feature Session",
            location: { directory: linkedWorktreeDirectory },
            time: { created: 200 },
          },
        ]),
      );
    const generalCtx = {
      chat: { id: 111, type: "supergroup", is_forum: true },
      message: { message_thread_id: 1 },
      reply: vi.fn().mockResolvedValue({ message_id: 456 }),
    } as unknown as Context;

    await sessionsCommand(generalCtx as never);

    expect(mocked.sessionListMock).toHaveBeenNthCalledWith(1, { directory: "/repo", parentID: null, limit: 10 });
    expect(mocked.sessionListMock).toHaveBeenNthCalledWith(2, {
      directory: linkedWorktreeDirectory,
      parentID: null,
      limit: 10,
    });
    const rows = (generalCtx.reply as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as {
      reply_markup: { inline_keyboard: Array<Array<{ text: string; callback_data?: string }>> };
    };
    const keyboard = rows.reply_markup.inline_keyboard;
    expect(keyboard[0]?.map((button) => button.callback_data)).toEqual([
      "session:period:now:0",
      "session:period:1h:0",
      "session:period:3h:0",
      "session:period:24h:0",
    ]);
    expect(keyboard[1]?.[0]?.callback_data).toBe("session:feature-session");
    expect(keyboard[1]?.[0]?.text).toContain("feat/feature");
    expect(keyboard[2]?.[0]?.callback_data).toBe("session:session-1");
  });

  it("in General topic without a selected project, offers periods and lists sessions across all projects on current server excluding archived", async () => {
    mocked.currentProject = null;
    const generalCtx = {
      chat: { id: 111, type: "supergroup", is_forum: true },
      message: { message_thread_id: 1 },
      reply: vi.fn().mockResolvedValue({ message_id: 456 }),
    } as unknown as Context;

    const now = Date.now();
    mocked.sessionListMock.mockResolvedValueOnce({
      data: [
        {
          id: "s-active-1",
          title: "Active task in proj A",
          location: { directory: "/repo/a" },
          time: { created: now - 30_000, updated: now - 10_000 },
        },
        {
          id: "s-archived-1",
          title: "Archived task",
          location: { directory: "/repo/b" },
          time: { created: now - 50_000, updated: now - 20_000, archived: now - 5000 },
        },
      ],
      cursor: { next: null },
    });
    mocked.sessionActiveMock.mockResolvedValueOnce({
      "s-active-1": { type: "running" },
    });

    await sessionsCommand(generalCtx as never);

    expect(mocked.scopedSessionListMock).toHaveBeenCalledWith({
      parentID: null,
      limit: 100,
    });

    const replyCalls = (generalCtx.reply as ReturnType<typeof vi.fn>).mock.calls;
    expect(replyCalls.length).toBe(1);
    const options = replyCalls[0]?.[1] as {
      reply_markup: { inline_keyboard: Array<Array<{ text: string; callback_data?: string }>> };
    };
    const keyboard = options.reply_markup.inline_keyboard;
    expect(keyboard[0]?.length).toBe(4);
    expect(keyboard[0]?.[0]?.callback_data).toBe("session:period:now:0");
    expect(keyboard[0]?.[1]?.callback_data).toBe("session:period:1h:0");
    expect(keyboard[0]?.[2]?.callback_data).toBe("session:period:3h:0");
    expect(keyboard[0]?.[3]?.callback_data).toBe("session:period:24h:0");
    expect(keyboard[1]?.[0]?.callback_data).toBe("session:s-active-1");
    expect(keyboard.some((row) => row.some((btn) => btn.callback_data === "session:s-archived-1"))).toBe(false);
  });

  it("keeps project topics locked to their bound session", async () => {
    const topicCtx = {
      chat: { id: 111, type: "supergroup", is_forum: true },
      message: { message_thread_id: 777 },
      reply: vi.fn().mockResolvedValue({ message_id: 456 }),
    } as unknown as Context;

    await sessionsCommand(topicCtx as never);

    expect(topicCtx.reply).toHaveBeenCalledWith(t("sessions.topic_locked"), { message_thread_id: 777 });
    expect(mocked.sessionListMock).not.toHaveBeenCalled();
    expect(mocked.scopedSessionListMock).not.toHaveBeenCalled();
  });

  it("handles period callback to switch to 1h", async () => {
    const now = Date.now();
    mocked.sessionListMock.mockResolvedValueOnce({
      data: [
        {
          id: "s-1h-1",
          title: "Session 1h ago",
          location: { directory: "/repo/c" },
          time: { created: now - 1800_000, updated: now - 1800_000 },
        },
      ],
      cursor: { next: null },
    });
    mocked.sessionActiveMock.mockResolvedValueOnce({});

    startActiveSessionInlineMenu("111:1");
    const ctx = createCallbackContext("session:period:1h:0", 456, true);
    const handled = await handleSessionSelect(ctx);

    expect(handled).toBe(true);
    expect(ctx.editMessageText).toHaveBeenCalledTimes(1);
    const [, editOptions] = (ctx.editMessageText as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      { reply_markup: { inline_keyboard: Array<Array<{ text: string; callback_data?: string }>> } },
    ];
    const keyboard = editOptions.reply_markup.inline_keyboard;
    expect(keyboard[0]?.[1]?.text).toMatch(/•|\[/);
    expect(keyboard[1]?.[0]?.callback_data).toBe("session:s-1h-1");
  });

  it("tolerates Telegram 'message is not modified' error for period callback without error", async () => {
    mocked.sessionListMock.mockResolvedValueOnce({
      data: [],
      cursor: { next: null },
    });
    mocked.sessionActiveMock.mockResolvedValueOnce({});

    startActiveSessionInlineMenu("111:1");
    const ctx = createCallbackContext("session:period:now:0", 456, true);
    (ctx.editMessageText as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error("Bad Request: message is not modified: content is identical"),
    );

    const handled = await handleSessionSelect(ctx);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith();
    expect(ctx.answerCallbackQuery).not.toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.anything() }),
    );
  });

  it("derives project info from session.location.directory when selecting session from another project in General", async () => {
    mocked.currentProject = {
      id: "project-stale",
      worktree: "/stale-repo",
    };
    mocked.sessionGetMock.mockResolvedValueOnce({
      id: "session-other",
      title: "Other Project Session",
      location: { directory: "/other-repo" },
    });

    const ctx = createCallbackContext("session:session-other", 456, true);
    startActiveSessionInlineMenu("111:1");

    await handleSessionSelect(ctx);

    expect(mocked.setCurrentProjectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        worktree: "/other-repo",
        serverId: "staging",
      }),
      expect.any(String),
    );
    expect(mocked.registerTopicSessionBindingMock).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: "session-other",
        projectWorktree: "/other-repo",
      }),
    );
  });

  it("selecting a session in General reuses existing topic, shows latest message and routes subsequent updates", async () => {
    mocked.sessionGetMock.mockResolvedValueOnce(
      sessionInfo("Reused Topic Session", { location: { directory: "/repo/custom" } }),
    );
    mocked.scopedMessageListMock.mockResolvedValue({
      data: [assistantMessage("Latest visible reply in topic", 2)],
    });

    const topicBinding = {
      chatId: 111,
      threadId: 555,
      scopeKey: "111:555",
      sessionId: "session-1",
      topicName: "Existing Topic",
    };
    const { getTopicBindingBySessionId } = await import("../../../src/topic/manager.js");
    (getTopicBindingBySessionId as ReturnType<typeof vi.fn>).mockReturnValueOnce(topicBinding);

    startActiveSessionInlineMenu("111:1");
    const ctx = createCallbackContext("session:session-1", 456, true);
    const handled = await handleSessionSelect(ctx);

    expect(handled).toBe(true);
    // Sets session on summaryAggregator for subsequent updates routing
    expect(mocked.setSummarySessionMock).toHaveBeenCalledWith({
      serverId: "staging",
      sessionId: "session-1",
    });

    // Shows latest visible message via sendSessionPreview
    expect(mocked.safeBackgroundTaskMock).toHaveBeenCalled();
    const queued = mocked.safeBackgroundTaskMock.mock.calls.find(
      (c) => c[0]?.taskName === "sessions.sendPreviewReusedTopic",
    )?.[0] as { task: () => Promise<void> } | undefined;
    expect(queued).toBeDefined();
    await queued?.task();

    const sendMessageCalls = (ctx.api.sendMessage as ReturnType<typeof vi.fn>).mock.calls;
    const previewCall = sendMessageCalls.find(
      (c) => typeof c[1] === "string" && (c[1] as string).includes("Latest visible reply in topic"),
    );
    expect(previewCall).toBeDefined();
    expect(previewCall?.[2]).toMatchObject({ message_thread_id: 555 });
  });

  it("selecting a session in General creates bound topic, shows latest message and routes subsequent updates", async () => {
    mocked.sessionGetMock.mockResolvedValueOnce(
      sessionInfo("New Topic Session", { location: { directory: "/repo/custom" } }),
    );
    mocked.scopedMessageListMock.mockResolvedValue({
      data: [assistantMessage("Latest visible reply in new topic", 2)],
    });

    const { getTopicBindingBySessionId } = await import("../../../src/topic/manager.js");
    (getTopicBindingBySessionId as ReturnType<typeof vi.fn>).mockReturnValueOnce(null);

    startActiveSessionInlineMenu("111:1");
    const ctx = createCallbackContext("session:session-1", 456, true);
    const handled = await handleSessionSelect(ctx);

    expect(handled).toBe(true);
    // Created forum topic
    expect(ctx.api.createForumTopic).toHaveBeenCalledWith(
      111,
      expect.stringContaining("New Topic Session"),
      expect.anything(),
    );
    // Bound topic registered
    expect(mocked.registerTopicSessionBindingMock).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: "session-1",
        threadId: 999,
      }),
    );
    // Sets session on summaryAggregator for subsequent updates routing
    expect(mocked.setSummarySessionMock).toHaveBeenCalledWith({
      serverId: "staging",
      sessionId: "session-1",
    });

    // Shows latest visible message via sendSessionPreview
    expect(mocked.safeBackgroundTaskMock).toHaveBeenCalled();
    const queued = mocked.safeBackgroundTaskMock.mock.calls.find(
      (c) => c[0]?.taskName === "sessions.sendPreviewCreatedTopic",
    )?.[0] as { task: () => Promise<void> } | undefined;
    expect(queued).toBeDefined();
    await queued?.task();

    const sendMessageCalls = (ctx.api.sendMessage as ReturnType<typeof vi.fn>).mock.calls;
    const previewCall = sendMessageCalls.find(
      (c) => typeof c[1] === "string" && (c[1] as string).includes("Latest visible reply in new topic"),
    );
    expect(previewCall).toBeDefined();
    expect(previewCall?.[2]).toMatchObject({ message_thread_id: 999 });
  });

  it("does not duplicate the project tag already present in the session title", async () => {
    mocked.projectTag = "project";
    mocked.sessionGetMock.mockResolvedValueOnce(sessionInfo("project: Existing title"));
    startActiveSessionInlineMenu("111:1");
    const ctx = createCallbackContext("session:session-1", 456, true);

    await handleSessionSelect(ctx);

    expect(ctx.api.createForumTopic).toHaveBeenCalledWith(111, "project: Existing title", expect.anything());
  });

  it("does not duplicate the project tag when the session title has an empty tagged suffix", async () => {
    mocked.projectTag = "project";
    mocked.sessionGetMock.mockResolvedValueOnce(sessionInfo("project: "));
    startActiveSessionInlineMenu("111:1");
    const ctx = createCallbackContext("session:session-1", 456, true);

    await handleSessionSelect(ctx);

    expect(ctx.api.createForumTopic).toHaveBeenCalledWith(111, "project: Session", expect.anything());
  });

  it("adds the project tag to an untagged session title", async () => {
    mocked.projectTag = "project";
    mocked.sessionGetMock.mockResolvedValueOnce(sessionInfo("Existing title"));
    startActiveSessionInlineMenu("111:1");
    const ctx = createCallbackContext("session:session-1", 456, true);

    await handleSessionSelect(ctx);

    expect(ctx.api.createForumTopic).toHaveBeenCalledWith(111, "project: Existing title", expect.anything());
  });

  it("keeps an untagged session title when project tag is absent", async () => {
    mocked.sessionGetMock.mockResolvedValueOnce(sessionInfo("Existing title"));
    startActiveSessionInlineMenu("111:1");
    const ctx = createCallbackContext("session:session-1", 456, true);

    await handleSessionSelect(ctx);

    expect(ctx.api.createForumTopic).toHaveBeenCalledWith(111, "Existing title", expect.anything());
  });

  it("uses the selected linked worktree for a reused General topic", async () => {
    const root = await mkdtemp(join(tmpdir(), "session-reused-worktree-"));
    const linkedDirectory = join(root, "feature");
    await mkdir(linkedDirectory);
    mocked.sessionGetMock.mockResolvedValueOnce(
      sessionInfo("Linked Session", { location: { directory: linkedDirectory } }),
    );
    const binding = { chatId: 111, threadId: 555, scopeKey: "111:555", sessionId: "session-1" };
    const { getTopicBindingBySessionId } = await import("../../../src/topic/manager.js");
    (getTopicBindingBySessionId as ReturnType<typeof vi.fn>).mockReturnValueOnce(binding);
    startActiveSessionInlineMenu("111:1");

    try {
      await handleSessionSelect(createCallbackContext("session:session-1", 456, true));

      expect(mocked.setCurrentProjectMock).toHaveBeenCalledWith(
        expect.objectContaining({ worktree: linkedDirectory }),
        binding.scopeKey,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
