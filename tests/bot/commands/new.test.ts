import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { createNewCommand } from "../../../src/bot/commands/new.js";

const mocked = vi.hoisted(() => ({
  sessionCreateMock: vi.fn(),
  sessionPromptMock: vi.fn(),
  sessionGetMock: vi.fn(),
  scopedSessionCreateMock: vi.fn(),
  setCurrentProjectMock: vi.fn(),
  setCurrentSessionMock: vi.fn(),
  setCurrentAgentMock: vi.fn(),
  setCurrentModelMock: vi.fn(),
  getCurrentProjectMock: vi.fn(),
  clearProjectMock: vi.fn(),
  clearSessionMock: vi.fn(),
  clearTopicSessionBindingMock: vi.fn(),
  clearAllInteractionStateMock: vi.fn(),
  setSummarySessionMock: vi.fn(),
  ingestSessionInfoForCacheMock: vi.fn(),
  pinnedIsInitializedMock: vi.fn(() => false),
  pinnedInitializeMock: vi.fn(),
  pinnedOnSessionChangeMock: vi.fn(),
  pinnedGetContextLimitMock: vi.fn(() => 0),
  pinnedRefreshContextLimitMock: vi.fn(),
  pinnedGetContextInfoMock: vi.fn(() => null),
  keyboardInitializeMock: vi.fn(),
  keyboardGetContextInfoMock: vi.fn(() => null),
  getStoredAgentMock: vi.fn(() => "builder"),
  getStoredModelMock: vi.fn(() => ({ providerID: "openai", modelID: "gpt-5", variant: "fast" })),
  resolveAutomaticDispatchModelMock: vi.fn(async () => undefined),
  setDialogAutoTierMock: vi.fn(async () => undefined),
  setDialogModelSourceMock: vi.fn(async () => undefined),
  applySessionSelectionMock: vi.fn(async () => undefined),
  formatVariantForButtonMock: vi.fn(() => "Fast"),
  createMainKeyboardMock: vi.fn(() => ({ keyboard: [] })),
  tMock: vi.fn((key: string, params?: Record<string, string>) => {
    if (params?.url) {
      return `${key}:${params.url}`;
    }
    if (params?.title) {
      return `${key}:${params.title}`;
    }
    return key;
  }),
  safeBackgroundTaskMock: vi.fn(),
  getScopeFromContextMock: vi.fn(),
  isTopicScopeMock: vi.fn(() => false),
  createScopeKeyFromParamsMock: vi.fn(() => "chat:123:thread:777"),
  getThreadSendOptionsMock: vi.fn((threadId: number | null) =>
    threadId === null ? {} : { message_thread_id: threadId },
  ),
  registerTopicSessionBindingMock: vi.fn(),
  syncTopicTitleForSessionMock: vi.fn(),
  formatTopicTitleMock: vi.fn((_topicName: string, sessionTitle: string) => sessionTitle),
  buildTopicMessageLinkMock: vi.fn(() => "https://t.me/c/123/555"),
  loggerDebugMock: vi.fn(),
  loggerInfoMock: vi.fn(),
  loggerWarnMock: vi.fn(),
  loggerErrorMock: vi.fn(),
}));

vi.mock("../../../src/server/client-scope.js", () => ({
  getClientForScope: vi.fn(async () => ({
    serverId: "staging",
    client: {
      session: {
        create: mocked.scopedSessionCreateMock,
        prompt: mocked.sessionPromptMock,
        get: mocked.sessionGetMock,
      },
    },
  })),
}));

vi.mock("../../../src/opencode/client.js", () => ({
  opencodeClient: {
    session: {
      create: mocked.sessionCreateMock,
      prompt: mocked.sessionPromptMock,
      get: mocked.sessionGetMock,
    },
  },
}));

vi.mock("../../../src/session/manager.js", () => ({
  setCurrentSession: mocked.setCurrentSessionMock,
  clearSession: mocked.clearSessionMock,
}));

vi.mock("../../../src/session/cache-manager.js", () => ({
  ingestSessionInfoForCache: mocked.ingestSessionInfoForCacheMock,
  __resetSessionDirectoryCacheForTests: vi.fn(),
}));

vi.mock("../../../src/opencode/session/selection.js", () => ({
  applySessionSelection: mocked.applySessionSelectionMock,
}));

vi.mock("../../../src/quotas/protection-runtime.js", () => ({
  refreshClaudeQuotaProtection: vi.fn(async () => undefined),
  flushGeneralQuotaNotice: vi.fn(async () => undefined),
  armClaudeQuotaRecoveryTimer: vi.fn(),
  setGeneralQuotaSender: vi.fn(),
}));
vi.mock("../../../src/settings/manager.js", () => ({
  TOPIC_SESSION_STATUS: {
    ACTIVE: "active",
  },
  resolveAutomaticDispatchModel: mocked.resolveAutomaticDispatchModelMock,
  setDialogAutoTier: mocked.setDialogAutoTierMock,
  setDialogModelSource: mocked.setDialogModelSourceMock,
  isTtsEnabled: vi.fn(() => false),
  loadClaudeQuotaEvidence: vi.fn(async () => ({ kind: "known", fetchedAt: 1, remainingPercent: 90, windows: ["7d"], resetAt: { "7d": 9 } })),
  getCurrentProject: mocked.getCurrentProjectMock,
  clearProject: mocked.clearProjectMock,
  clearTopicSessionBinding: mocked.clearTopicSessionBindingMock,
  getTopicSessionBinding: vi.fn(() => undefined),
  getProjectTag: vi.fn(() => undefined),
  setCurrentProject: mocked.setCurrentProjectMock,
  setCurrentAgent: mocked.setCurrentAgentMock,
  getOrchestrationSettings: vi.fn(() => undefined),
  setOrchestrationSettings: vi.fn(),
  setCurrentModel: mocked.setCurrentModelMock,
}));

vi.mock("../../../src/interaction/cleanup.js", () => ({
  clearAllInteractionState: mocked.clearAllInteractionStateMock,
}));

vi.mock("../../../src/summary/aggregator.js", () => ({
  summaryAggregator: {
    setSession: mocked.setSummarySessionMock,
    clear: vi.fn(),
  },
}));

vi.mock("../../../src/pinned/manager.js", () => ({
  pinnedMessageManager: {
    isInitialized: mocked.pinnedIsInitializedMock,
    initialize: mocked.pinnedInitializeMock,
    onSessionChange: mocked.pinnedOnSessionChangeMock,
    getContextLimit: mocked.pinnedGetContextLimitMock,
    refreshContextLimit: mocked.pinnedRefreshContextLimitMock,
    getContextInfo: mocked.pinnedGetContextInfoMock,
  },
}));

vi.mock("../../../src/keyboard/manager.js", () => ({
  keyboardManager: {
    initialize: mocked.keyboardInitializeMock,
    getContextInfo: mocked.keyboardGetContextInfoMock,
  },
}));

vi.mock("../../../src/agent/manager.js", () => ({
  getStoredAgent: mocked.getStoredAgentMock,
  resolveProjectAgent: vi.fn(async (agent: string) => agent),
}));

vi.mock("../../../src/model/manager.js", () => ({
  getStoredModel: mocked.getStoredModelMock,
}));

vi.mock("../../../src/variant/manager.js", () => ({
  formatVariantForButton: mocked.formatVariantForButtonMock,
}));

vi.mock("../../../src/bot/utils/keyboard.js", () => ({
  createMainKeyboard: mocked.createMainKeyboardMock,
  getMainKeyboardOptionsForScope: vi.fn(() => undefined),
}));

vi.mock("../../../src/i18n/index.js", () => ({
  t: mocked.tMock,
  normalizeLocale: (locale: string, fallback: string) => locale || fallback,
}));

vi.mock("../../../src/utils/safe-background-task.js", () => ({
  safeBackgroundTask: mocked.safeBackgroundTaskMock,
}));

vi.mock("../../../src/bot/scope.js", () => ({
  GENERAL_TOPIC_THREAD_ID: 1,
  GLOBAL_SCOPE_KEY: "global",
  SCOPE_CONTEXT: {
    GROUP_GENERAL: "group-general",
    GROUP_TOPIC: "group-topic",
  },
  createScopeKeyFromParams: mocked.createScopeKeyFromParamsMock,
  getScopeFromContext: mocked.getScopeFromContextMock,
  getThreadSendOptions: mocked.getThreadSendOptionsMock,
  isTopicScope: mocked.isTopicScopeMock,
  resolveAdminRemoteOriginContext: () => null,
}));

vi.mock("../../../src/topic/colors.js", () => ({
  TOPIC_COLORS: {
    BLUE: 123,
  },
}));

vi.mock("../../../src/topic/manager.js", () => ({
  createTopicBindingKey: (chatId: number, threadId: number) => `${chatId}:${threadId}`,
  registerTopicSessionBinding: mocked.registerTopicSessionBindingMock,
}));

vi.mock("../../../src/topic/title-sync.js", () => ({
  syncTopicTitleForSession: mocked.syncTopicTitleForSessionMock,
}));

vi.mock("../../../src/topic/title-format.js", () => ({
  formatTopicTitle: mocked.formatTopicTitleMock,
}));

vi.mock("../../../src/bot/utils/topic-link.js", () => ({
  buildTopicMessageLink: mocked.buildTopicMessageLinkMock,
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: {
    debug: mocked.loggerDebugMock,
    info: mocked.loggerInfoMock,
    warn: mocked.loggerWarnMock,
    error: mocked.loggerErrorMock,
  },
}));

function createContext(text = "/new Audit branches"): Context {
  return {
    chat: {
      id: -100123,
      type: "supergroup",
      is_forum: true,
    },
    message: {
      text,
    },
    reply: vi.fn().mockResolvedValue({ message_id: 321 }),
    api: {
      createForumTopic: vi.fn().mockResolvedValue({ message_thread_id: 777 }),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 555 }),
    },
  } as unknown as Context;
}

describe("bot/commands/new", () => {
  beforeEach(() => {
    mocked.sessionCreateMock.mockReset();
    mocked.sessionPromptMock.mockReset();
    mocked.sessionGetMock.mockReset();
    mocked.scopedSessionCreateMock.mockReset();
    mocked.setCurrentProjectMock.mockReset();
    mocked.setCurrentSessionMock.mockReset();
    mocked.setCurrentAgentMock.mockReset();
    mocked.setCurrentModelMock.mockReset();
    mocked.getCurrentProjectMock.mockReset();
    mocked.clearAllInteractionStateMock.mockReset();
    mocked.setSummarySessionMock.mockReset();
    mocked.ingestSessionInfoForCacheMock.mockReset();
    mocked.pinnedIsInitializedMock.mockReset();
    mocked.pinnedInitializeMock.mockReset();
    mocked.pinnedOnSessionChangeMock.mockReset();
    mocked.pinnedGetContextLimitMock.mockReset();
    mocked.pinnedRefreshContextLimitMock.mockReset();
    mocked.pinnedGetContextInfoMock.mockReset();
    mocked.keyboardInitializeMock.mockReset();
    mocked.keyboardGetContextInfoMock.mockReset();
    mocked.getStoredAgentMock.mockReset();
    mocked.getStoredModelMock.mockReset();
    mocked.formatVariantForButtonMock.mockReset();
    mocked.createMainKeyboardMock.mockReset();
    mocked.tMock.mockClear();
    mocked.safeBackgroundTaskMock.mockReset();
    mocked.getScopeFromContextMock.mockReset();
    mocked.isTopicScopeMock.mockReset();
    mocked.createScopeKeyFromParamsMock.mockReset();
    mocked.getThreadSendOptionsMock.mockClear();
    mocked.registerTopicSessionBindingMock.mockReset();
    mocked.clearProjectMock.mockReset();
    mocked.clearSessionMock.mockReset();
    mocked.clearTopicSessionBindingMock.mockReset();
    mocked.syncTopicTitleForSessionMock.mockReset();
    mocked.formatTopicTitleMock.mockReset();
    mocked.buildTopicMessageLinkMock.mockReset();
    mocked.loggerDebugMock.mockReset();
    mocked.loggerInfoMock.mockReset();
    mocked.loggerWarnMock.mockReset();
    mocked.loggerErrorMock.mockReset();

    mocked.getCurrentProjectMock.mockReturnValue({
      id: "project-1",
      worktree: "/repo/culinary-commander",
    });
    mocked.pinnedIsInitializedMock.mockReturnValue(false);
    mocked.pinnedOnSessionChangeMock.mockResolvedValue(undefined);
    mocked.pinnedGetContextLimitMock.mockReturnValue(0);
    mocked.pinnedRefreshContextLimitMock.mockResolvedValue(undefined);
    mocked.pinnedGetContextInfoMock.mockReturnValue(null);
    mocked.keyboardGetContextInfoMock.mockReturnValue(null);
    mocked.getStoredAgentMock.mockReturnValue("builder");
    mocked.getStoredModelMock.mockReturnValue({
      providerID: "openai",
      modelID: "gpt-5",
      variant: "fast",
    });
    mocked.formatVariantForButtonMock.mockReturnValue("Fast");
    mocked.createMainKeyboardMock.mockReturnValue({ keyboard: [] });
    mocked.getScopeFromContextMock.mockReturnValue({
      key: "chat:-100123:general",
      context: "group-general",
      threadId: 1,
    });
    mocked.isTopicScopeMock.mockReturnValue(false);
    mocked.createScopeKeyFromParamsMock.mockReturnValue("chat:-100123:thread:777");
    mocked.registerTopicSessionBindingMock.mockImplementation((input: { projectWorktree: string }) => ({
      projectWorktree: input.projectWorktree,
    }));
    mocked.formatTopicTitleMock.mockImplementation(
      (_topicName: string, sessionTitle: string) => sessionTitle,
    );
    mocked.buildTopicMessageLinkMock.mockReturnValue("https://t.me/c/123/555");
    mocked.sessionCreateMock.mockResolvedValue({
      id: "session-123",
      title: "Open PRs and unpushed branch audit",
      location: { directory: "/repo/culinary-commander" },
    });
    mocked.scopedSessionCreateMock.mockResolvedValue({
      id: "session-123",
      title: "Open PRs and unpushed branch audit",
      location: { directory: "/repo/culinary-commander" },
    });
  });

  it("creates the topic from the General project currently stored for the chat", async () => {
    const ensureEventSubscription = vi.fn().mockResolvedValue(undefined);
    const command = createNewCommand({ ensureEventSubscription });

    await command(createContext() as never);

    expect(mocked.getCurrentProjectMock).toHaveBeenCalledWith("chat:-100123:general");
    expect(mocked.scopedSessionCreateMock).toHaveBeenCalledWith({
      location: { directory: "/repo/culinary-commander" },
    });
  });

  it("rolls back a topic whose binding project differs from the session directory", async () => {
    const ensureEventSubscription = vi.fn().mockResolvedValue(undefined);
    const command = createNewCommand({ ensureEventSubscription });
    const ctx = createContext();

    mocked.registerTopicSessionBindingMock.mockReturnValue({
      projectWorktree: "/repo/stale-worktree",
    });

    await command(ctx as never);

    expect(mocked.loggerErrorMock).toHaveBeenCalledWith(
      "[Bot] Topic project invariant violated after /new",
      expect.objectContaining({
        bindingProjectWorktree: "/repo/stale-worktree",
        sessionDirectory: "/repo/culinary-commander",
      }),
    );
    // The reason is required: the ledger records it as unbound(new_invariant_violation).
    expect(mocked.clearTopicSessionBindingMock).toHaveBeenCalledWith("-100123:777", "new_invariant_violation");
    expect(mocked.clearProjectMock).toHaveBeenCalledWith("chat:-100123:thread:777");
    expect(mocked.clearSessionMock).toHaveBeenCalledWith("chat:-100123:thread:777");
    expect(ctx.reply).toHaveBeenCalledWith("new.create_error");
  });

  it("does not create a topic or bind it when the session directory differs from the project", async () => {
    const ensureEventSubscription = vi.fn().mockResolvedValue(undefined);
    const command = createNewCommand({ ensureEventSubscription });
    const ctx = createContext();

    mocked.scopedSessionCreateMock.mockResolvedValue({
      id: "session-123",
      title: "Open PRs and unpushed branch audit",
      location: { directory: "/repo/other-worktree" },
    });

    await command(ctx as never);

    expect(mocked.loggerErrorMock).toHaveBeenCalledWith(
      "[Bot] Session directory does not match General project; topic not created",
      expect.objectContaining({
        projectWorktree: "/repo/culinary-commander",
        sessionDirectory: "/repo/other-worktree",
      }),
    );
    expect(ctx.api.createForumTopic).not.toHaveBeenCalled();
    expect(mocked.registerTopicSessionBindingMock).not.toHaveBeenCalled();
    expect(mocked.setCurrentProjectMock).not.toHaveBeenCalled();
    expect(mocked.setCurrentSessionMock).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith("new.create_error");
  });

  it("ensures event subscription before tracking and prompting a new session", async () => {
    const ensureEventSubscription = vi.fn().mockResolvedValue(undefined);
    const command = createNewCommand({ ensureEventSubscription });
    const ctx = createContext();

    await command(ctx as never);

    expect(ensureEventSubscription).toHaveBeenCalledWith("staging", "/repo/culinary-commander");
    expect(ensureEventSubscription.mock.invocationCallOrder[0]).toBeLessThan(
      mocked.setSummarySessionMock.mock.invocationCallOrder[0],
    );

    const promptTask = mocked.safeBackgroundTaskMock.mock.calls.find(
      ([options]) => options.taskName === "new.session.prompt",
    )?.[0];
    expect(promptTask).toBeDefined();

    expect((ctx.api.sendMessage as ReturnType<typeof vi.fn>).mock.calls).toContainEqual([
      -100123,
      "sessions.preview.you\nAudit branches",
      { message_thread_id: 777 },
    ]);
  });

  it("creates a topic session with the General scope server", async () => {
    const ensureEventSubscription = vi.fn().mockResolvedValue(undefined);
    const command = createNewCommand({ ensureEventSubscription });

    await command(createContext() as never);

    expect(mocked.scopedSessionCreateMock).toHaveBeenCalledWith({
      location: { directory: "/repo/culinary-commander" },
    });
    expect(mocked.setCurrentProjectMock).toHaveBeenCalledWith(
      {
        id: "project-1",
        worktree: "/repo/culinary-commander",
        serverId: "staging",
      },
      "chat:-100123:thread:777",
    );
    expect(mocked.setCurrentSessionMock).toHaveBeenCalledWith(
      {
        id: "session-123",
        title: "Open PRs and unpushed branch audit",
        directory: "/repo/culinary-commander",
        serverId: "staging",
      },
      "chat:-100123:thread:777",
    );
    expect(mocked.registerTopicSessionBindingMock).toHaveBeenCalledWith(
      expect.objectContaining({ serverId: "staging" }),
    );
  });

  it("marks a /new dialog as explicit Auto M and leaves the stored model pinned-equivalent", async () => {
    const ensureEventSubscription = vi.fn().mockResolvedValue(undefined);
    const command = createNewCommand({ ensureEventSubscription });
    await command(createContext("/new Review pending PRs") as never);

    expect(mocked.setDialogAutoTierMock).toHaveBeenCalledWith("chat:-100123:thread:777", "M");
    expect(mocked.setDialogModelSourceMock).not.toHaveBeenCalledWith("chat:-100123:thread:777", "pinned");
  });

  it("applies the automatic Luna replacement, not the protected Claude model, under unknown quota on /new", async () => {
    mocked.getStoredModelMock.mockReturnValue({ providerID: "cliproxy", modelID: "claude-haiku-5-5", variant: "default" });
    mocked.resolveAutomaticDispatchModelMock.mockResolvedValueOnce({ providerID: "cliproxy", modelID: "gpt-6-luna" });
    const ensureEventSubscription = vi.fn().mockResolvedValue(undefined);
    const command = createNewCommand({ ensureEventSubscription });
    const ctx = createContext("/new Review pending PRs");

    await command(ctx as never);
    const promptTask = mocked.safeBackgroundTaskMock.mock.calls.find(
      ([options]) => options.taskName === "new.session.prompt",
    )?.[0] as { task: () => Promise<unknown> } | undefined;
    expect(promptTask).toBeDefined();
    await promptTask!.task();

    expect(mocked.applySessionSelectionMock).toHaveBeenCalledWith(
      expect.anything(),
      "session-123",
      expect.objectContaining({ providerID: "cliproxy", modelID: "gpt-6-luna" }),
    );
    expect(mocked.applySessionSelectionMock).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ modelID: "claude-haiku-5-5" }),
    );
  });

  it("echoes the inline /new prompt into the created topic before background submission", async () => {
    const ensureEventSubscription = vi.fn().mockResolvedValue(undefined);
    const command = createNewCommand({ ensureEventSubscription });
    const ctx = createContext("/new Review pending PRs");

    await command(ctx as never);

    const sendMessageCalls = (ctx.api.sendMessage as ReturnType<typeof vi.fn>).mock.calls;
    expect(sendMessageCalls[0]?.[0]).toBe(-100123);
    expect(sendMessageCalls[0]?.[1]).toContain(
      "new.topic_created:Open PRs and unpushed branch audit",
    );
    expect(sendMessageCalls[0]?.[1]).toContain("common.server_label");
    expect(sendMessageCalls[0]?.[2]).toEqual({
      message_thread_id: 777,
      reply_markup: { keyboard: [] },
    });
    expect(sendMessageCalls[1]).toEqual([
      -100123,
      "sessions.preview.you\nReview pending PRs",
      { message_thread_id: 777 },
    ]);
    expect(
      (ctx.api.sendMessage as ReturnType<typeof vi.fn>).mock.invocationCallOrder[1],
    ).toBeLessThan(mocked.safeBackgroundTaskMock.mock.invocationCallOrder[0]);
  });

  it("surfaces background prompt API errors in the created topic", async () => {
    const ensureEventSubscription = vi.fn().mockResolvedValue(undefined);
    const command = createNewCommand({ ensureEventSubscription });
    const ctx = createContext();

    await command(ctx as never);

    const promptTask = mocked.safeBackgroundTaskMock.mock.calls.find(
      ([options]) => options.taskName === "new.session.prompt",
    )?.[0] as { onError?: (error: unknown) => Promise<void> };

    expect(promptTask.onError).toBeTypeOf("function");
    await promptTask.onError?.(new Error("prompt failed"));

    expect((ctx.api.sendMessage as ReturnType<typeof vi.fn>).mock.calls).toContainEqual([
      -100123,
      "bot.prompt_send_error",
      { message_thread_id: 777 },
    ]);
  });

  it("shows a server creation error when session creation fails before topic creation", async () => {
    const ensureEventSubscription = vi.fn().mockResolvedValue(undefined);
    const command = createNewCommand({ ensureEventSubscription });
    const ctx = createContext();

    mocked.sessionCreateMock.mockRejectedValue(new Error("server unavailable"));
    mocked.scopedSessionCreateMock.mockRejectedValue(new Error("server unavailable"));

    await command(ctx as never);

    expect(ctx.reply).toHaveBeenCalledWith("new.create_error");
    expect(ctx.api.createForumTopic).not.toHaveBeenCalled();
  });
});
