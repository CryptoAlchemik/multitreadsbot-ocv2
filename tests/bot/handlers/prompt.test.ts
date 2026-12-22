import { beforeEach, describe, expect, it, vi } from "vitest";
import { GrammyError } from "grammy";
import type { Bot, Context } from "grammy";
import {
  __resetQueuedPromptsForTests,
  syncTopicSessionState,
  consumePromptResponseMode,
  dispatchNextQueuedPrompt,
  dropQueuedPromptRequestsForRoute,
  handleQueueCancelCallback,
  handleQueueSendNowCallback,
  processUserPrompt,
} from "../../../src/bot/handlers/prompt.js";
import {
  __resetServerConfirmationsForTests,
  handleServerConfirmationCallback,
} from "../../../src/bot/handlers/server-confirmation.js";
import { t } from "../../../src/i18n/index.js";
import { assistantRunState } from "../../../src/bot/assistant-run-state.js";

const mocked = vi.hoisted(() => ({
  getCurrentProjectMock: vi.fn(),
  setCurrentProjectMock: vi.fn(),
  getProjectByWorktreeMock: vi.fn(),
  updateTopicBindingProjectMock: vi.fn(),
  isTtsEnabledMock: vi.fn(),
  getScheduledTaskTopicByChatAndThreadMock: vi.fn(),
  getCurrentSessionMock: vi.fn(),
  getServerMock: vi.fn(),
  getStoredAgentMock: vi.fn(),
  getStoredModelMock: vi.fn(),
  resolveAutomaticDispatchModelMock: vi.fn(async () => undefined),
  getCurrentSessionSettingMock: vi.fn(),
  selectModelMock: vi.fn(),
  selectAgentMock: vi.fn(),
  getPendingSelectionMock: vi.fn(),
  clearPendingSelectionMock: vi.fn(),
  markPendingSelectionMock: vi.fn(),
  getPendingSessionSettingMock: vi.fn(),
  clearPendingSessionSettingMock: vi.fn(),
  getTopicBindingByScopeKeyMock: vi.fn(),
  safeBackgroundTaskMock: vi.fn(),
  sessionActiveMock: vi.fn(),
  sessionPromptMock: vi.fn(),
  sessionGetMock: vi.fn(),
  switchAgentMock: vi.fn(),
  switchModelMock: vi.fn(),
  scopedSessionCreateMock: vi.fn(),
  getClientForScopeMock: vi.fn(),
  getClientForServerMock: vi.fn(),
  setCurrentSessionMock: vi.fn(),
  setSessionMock: vi.fn(),
  getScopeFromContextMock: vi.fn(),
  loggerErrorMock: vi.fn(),
  codexOnlyMode: false,
  codexModel: null as { providerID: string; modelID: string } | null,
  codexCatalogModels: [] as Array<{ providerID: string; modelID: string }>,
  codexCatalogFailure: false,
}));

vi.mock("../../../src/opencode/client.js", () => ({
  opencodeClient: {
    session: {
      active: mocked.sessionActiveMock,
      create: vi.fn(),
      prompt: mocked.sessionPromptMock,
    },
  },
}));

vi.mock("../../../src/session/manager.js", () => ({
  clearSession: vi.fn(),
  getCurrentSession: mocked.getCurrentSessionMock,
  setCurrentSession: mocked.setCurrentSessionMock,
}));

vi.mock("../../../src/session/cache-manager.js", () => ({
  ingestSessionInfoForCache: vi.fn(),
  __resetSessionDirectoryCacheForTests: vi.fn(),
}));

vi.mock("../../../src/quotas/protection-runtime.js", () => ({
  refreshClaudeQuotaProtection: vi.fn(async () => undefined),
  flushGeneralQuotaNotice: vi.fn(async () => undefined),
  armClaudeQuotaRecoveryTimer: vi.fn(),
  setGeneralQuotaSender: vi.fn(),
}));
vi.mock("../../../src/settings/manager.js", () => ({
  getCurrentProject: mocked.getCurrentProjectMock,
  setCurrentProject: mocked.setCurrentProjectMock,
  isTtsEnabled: mocked.isTtsEnabledMock,
  getOrchestrationSettings: vi.fn(() => undefined),
  getDevopsSettings: vi.fn(() => ({})),
  getTranscribeSettings: vi.fn(() => ({})),
  getOrchestratorSettings: vi.fn(() => ({})),
  getScheduledTaskTopics: vi.fn(() => []),
  findTopicSessionBindingByScopeKey: vi.fn(() => undefined),
  hasScopeSettings: vi.fn(() => false),
  getCurrentSession: mocked.getCurrentSessionSettingMock,
  getPendingSessionSelection: mocked.getPendingSessionSettingMock,
  clearPendingSessionSelection: mocked.clearPendingSessionSettingMock,
  markPendingSessionSelection: mocked.markPendingSelectionMock,
  resolveAutomaticDispatchModel: mocked.resolveAutomaticDispatchModelMock,
  loadClaudeQuotaEvidence: vi.fn(async () => ({ kind: "known", fetchedAt: 1, remainingPercent: 90, windows: ["7d"], resetAt: { "7d": 9 } })),
}));

vi.mock("../../../src/agent/manager.js", () => ({
  getStoredAgent: mocked.getStoredAgentMock,
  resolveProjectAgent: vi.fn(async (agent: string) => agent),
  selectAgent: mocked.selectAgentMock,
}));

vi.mock("../../../src/model/manager.js", () => ({
  getStoredModel: mocked.getStoredModelMock,
  selectModel: mocked.selectModelMock,
}));

vi.mock("../../../src/variant/manager.js", () => ({
  formatVariantForButton: vi.fn(),
}));

vi.mock("../../../src/bot/utils/keyboard.js", () => ({
  createMainKeyboard: vi.fn(),
  getMainKeyboardOptionsForScope: vi.fn(() => undefined),
}));

vi.mock("../../../src/keyboard/manager.js", () => ({
  keyboardManager: {
    initialize: vi.fn(),
    getContextInfo: vi.fn(),
    updateModel: vi.fn(),
    updateAgent: vi.fn(),
  },
}));

vi.mock("../../../src/pinned/manager.js", () => ({
  pinnedMessageManager: {
    isInitialized: vi.fn(),
    initialize: vi.fn(),
    onSessionChange: vi.fn(),
    getContextLimit: vi.fn(),
    refreshContextLimit: vi.fn(),
    getContextInfo: vi.fn(),
    getState: vi.fn(() => ({ messageId: null })),
  },
}));

vi.mock("../../../src/summary/aggregator.js", () => ({
  summaryAggregator: {
    setSession: mocked.setSessionMock,
    clear: vi.fn(),
  },
}));

vi.mock("../../../src/interaction/manager.js", () => ({
  interactionManager: {
    getSnapshot: vi.fn(),
    clear: vi.fn(),
  },
}));

vi.mock("../../../src/interaction/cleanup.js", () => ({
  clearAllInteractionState: vi.fn(),
}));

vi.mock("../../../src/utils/safe-background-task.js", () => ({
  safeBackgroundTask: mocked.safeBackgroundTaskMock,
}));

vi.mock("../../../src/utils/error-format.js", () => ({
  formatErrorDetails: vi.fn(),
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: mocked.loggerErrorMock,
  },
}));

vi.mock("../../../src/bot/scope.js", () => ({
  GLOBAL_SCOPE_KEY: "global",
  SCOPE_CONTEXT: {
    GROUP_TOPIC: "group-topic",
  },
  getScopeFromContext: mocked.getScopeFromContextMock,
  getScopeKeyFromContext: (ctx: Context) => mocked.getScopeFromContextMock(ctx)?.key ?? "global",
  getThreadSendOptions: vi.fn((threadId: number | null) =>
    threadId === null ? {} : { message_thread_id: threadId },
  ),
}));

vi.mock("../../../src/server/client-scope.js", () => ({
  getClientForScope: mocked.getClientForScopeMock,
  getClientForServer: mocked.getClientForServerMock,
}));

vi.mock("../../../src/server/registry.js", () => ({
  loadServerRegistry: vi.fn(async () => ({ getServer: mocked.getServerMock })),
}));

vi.mock("../../../src/config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/config.js")>();
  return {
    ...actual,
    config: {
      ...actual.config,
      quotaRouting: {
        get codexOnly() { return mocked.codexOnlyMode; },
        get codexModel() { return mocked.codexModel; },
      },
    },
  };
});

vi.mock("../../../src/i18n/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/i18n/index.js")>();
  return {
    ...actual,
    normalizeLocale: (value: unknown, fallback: string) =>
      typeof value === "string" && value ? value : fallback,
  };
});

vi.mock("../../../src/opencode/models.js", () => ({
  findModel: vi.fn(async (_client, providerID: string, modelID: string) => {
    if (mocked.codexCatalogFailure) throw new Error("catalog unavailable");
    return mocked.codexCatalogModels.find((model) =>
      model.providerID === providerID && model.modelID === modelID,
    ) ?? null;
  }),
}));

const pendingBackgroundTasks: Promise<void>[] = [];

async function flushBackgroundTasks(): Promise<void> {
  await Promise.all(pendingBackgroundTasks.splice(0));
}

function createServerClient() {
  return {
    session: {
      active: mocked.sessionActiveMock,
      get: mocked.sessionGetMock,
      prompt: mocked.sessionPromptMock,
      switchAgent: mocked.switchAgentMock,
      switchModel: mocked.switchModelMock,
    },
  };
}

function expectSelectionAppliedBeforePrompt(): void {
  expect(mocked.switchAgentMock).toHaveBeenCalledWith({ sessionID: "session-1", agent: "builder" });
  expect(mocked.switchModelMock).toHaveBeenCalledWith({
    sessionID: "session-1",
    model: { id: "gpt-5", providerID: "openai", variant: "fast" },
  });
  expect(mocked.switchModelMock.mock.invocationCallOrder[0]).toBeLessThan(
    mocked.sessionPromptMock.mock.invocationCallOrder[0],
  );
}

function defaultScope(ctx: Context) {
  return {
    key: "-100123:555",
    context: "group-topic",
    threadId: ctx.message?.message_thread_id ?? null,
  };
}

vi.mock("../../../src/bot/constants.js", () => ({
  BOT_I18N_KEY: {
    TOPIC_UNBOUND: "topic.unbound",
  },
  CHAT_TYPE: {
    PRIVATE: "private",
  },
}));

vi.mock("../../../src/interaction/constants.js", () => ({
  INTERACTION_CLEAR_REASON: {
    SESSION_MISMATCH_RESET: "session_mismatch_reset",
  },
}));

vi.mock("../../../src/topic/manager.js", () => ({
  getTopicBindingByScopeKey: mocked.getTopicBindingByScopeKeyMock,
  persistSessionDeliveryOrigin: vi.fn().mockResolvedValue(undefined),
  updateTopicBindingProjectByScopeKey: mocked.updateTopicBindingProjectMock,
}));

vi.mock("../../../src/project/manager.js", () => ({
  getProjectByWorktree: mocked.getProjectByWorktreeMock,
}));

vi.mock("../../../src/scheduled-task/store.js", () => ({
  getScheduledTaskTopicByChatAndThread: mocked.getScheduledTaskTopicByChatAndThreadMock,
}));

function createContext(): Context {
  return {
    chat: {
      id: -100123,
      type: "supergroup",
    },
    from: { id: 42, is_bot: false, first_name: "Tester" },
    message: {
      text: "Test",
      message_thread_id: 555,
    },
    reply: vi.fn().mockResolvedValue({ message_id: 123 }),
    api: { sendMessage: vi.fn().mockResolvedValue({ message_id: 124 }) },
  } as unknown as Context;
}

describe("bot/handlers/prompt", () => {
  beforeEach(() => {
    assistantRunState.__resetForTests();
    __resetQueuedPromptsForTests();
    __resetServerConfirmationsForTests();
    mocked.getCurrentProjectMock.mockReset();
    mocked.isTtsEnabledMock.mockReset();
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockReset();
    mocked.getCurrentSessionMock.mockReset();
    mocked.getServerMock.mockReset();
    mocked.getStoredAgentMock.mockReset();
    mocked.getStoredModelMock.mockReset();
    mocked.getCurrentSessionSettingMock.mockReset();
    mocked.selectModelMock.mockReset();
    mocked.selectAgentMock.mockReset();
    mocked.getPendingSelectionMock.mockReset();
    mocked.clearPendingSelectionMock.mockReset();
    mocked.markPendingSelectionMock.mockReset();
    mocked.getPendingSessionSettingMock.mockReset();
    mocked.clearPendingSessionSettingMock.mockReset();
    mocked.getTopicBindingByScopeKeyMock.mockReset();
    mocked.safeBackgroundTaskMock.mockReset();
    mocked.sessionActiveMock.mockReset();
    mocked.sessionPromptMock.mockReset();
    mocked.sessionGetMock.mockReset();
    mocked.switchAgentMock.mockReset();
    mocked.switchModelMock.mockReset();
    mocked.scopedSessionCreateMock.mockReset();
    mocked.getClientForScopeMock.mockReset();
    mocked.getClientForServerMock.mockReset();
    mocked.setCurrentSessionMock.mockReset();
    mocked.setSessionMock.mockReset();
    mocked.getScopeFromContextMock.mockReset();
    mocked.loggerErrorMock.mockReset();
    mocked.codexOnlyMode = false;
    mocked.codexModel = null;
    mocked.codexCatalogModels = [];
    mocked.codexCatalogFailure = false;
    mocked.setCurrentProjectMock.mockReset();
    mocked.getProjectByWorktreeMock.mockReset();
    mocked.updateTopicBindingProjectMock.mockReset();

    mocked.getCurrentProjectMock.mockReturnValue({ id: "project-1", worktree: "/repo/app" });
    mocked.isTtsEnabledMock.mockReturnValue(false);
    mocked.getCurrentSessionMock.mockReturnValue({
      id: "session-1",
      title: "Session",
      directory: "/repo/app",
    });
    mocked.getServerMock.mockReturnValue({
      id: "staging",
      name: "Staging",
      enabled: true,
      api: { url: "https://staging.example.com" },
      management: { mode: "external" },
    });
    mocked.getStoredAgentMock.mockReturnValue("builder");
    mocked.getStoredModelMock.mockReturnValue({
      providerID: "openai",
      modelID: "gpt-5",
      variant: "fast",
    });
    mocked.getTopicBindingByScopeKeyMock.mockReturnValue({ sessionId: "session-1" });
    mocked.sessionActiveMock.mockResolvedValue({});
    mocked.sessionPromptMock.mockResolvedValue({});
    mocked.sessionGetMock.mockResolvedValue({
      id: "session-1",
      title: "Session",
      location: { directory: "/repo/app" },
    });
    mocked.switchAgentMock.mockResolvedValue(undefined);
    mocked.switchModelMock.mockResolvedValue(undefined);
    mocked.getScopeFromContextMock.mockImplementation(defaultScope);
    mocked.getClientForScopeMock.mockResolvedValue({
      serverId: "staging",
      client: {
        session: {
          create: mocked.scopedSessionCreateMock,
        },
      },
    });
    mocked.getClientForServerMock.mockResolvedValue({
      serverId: "staging",
      client: createServerClient(),
    });
    pendingBackgroundTasks.length = 0;
    mocked.safeBackgroundTaskMock.mockImplementation(
      ({
        task,
        onSuccess,
        onError,
      }: {
        task: () => Promise<unknown>;
        onSuccess?: (value: unknown) => void | Promise<void>;
        onError?: (error: unknown) => void | Promise<void>;
      }) => {
        const run = (async () => {
          try {
            const value = await task();
            if (onSuccess) {
              await onSuccess(value);
            }
          } catch (error) {
            if (onError) {
              await onError(error);
            }
          }
        })();
        pendingBackgroundTasks.push(run);
        return run;
      },
    );
  });

  it("syncs remote model and agent but preserves explicit local selections when remote fields are absent", async () => {
    const remoteModel = { id: "claude-remote", providerID: "anthropic", variant: "careful" };
    mocked.getStoredModelMock.mockReturnValue({ providerID: "openai", modelID: "gpt-stale", variant: "fast" });
    mocked.sessionGetMock.mockResolvedValue({
      id: "session-1",
      location: { directory: "/repo/app" },
      model: remoteModel,
      agent: "plan-remote",
    });

    await syncTopicSessionState("-100123:555", {
      id: "session-1",
      title: "Session",
      directory: "/repo/app",
      serverId: "staging",
    });

    expect(mocked.selectModelMock).toHaveBeenCalledWith(
      { providerID: "anthropic", modelID: "claude-remote", variant: "careful" },
      "-100123:555",
    );
    expect(mocked.selectAgentMock).toHaveBeenCalledWith("plan-remote", "-100123:555");

    mocked.selectModelMock.mockClear();
    mocked.selectAgentMock.mockClear();
    mocked.sessionGetMock.mockResolvedValue({
      id: "session-1",
      location: { directory: "/repo/app" },
    });
    await syncTopicSessionState("-100123:555", {
      id: "session-1",
      title: "Session",
      directory: "/repo/app",
      serverId: "staging",
    });
    expect(mocked.selectModelMock).not.toHaveBeenCalled();
    expect(mocked.selectAgentMock).not.toHaveBeenCalled();
    mocked.getPendingSessionSettingMock.mockReturnValue({
      sessionId: "previous-session",
      model: true,
      agent: true,
    });
    mocked.getStoredModelMock.mockReturnValue({
      providerID: "openai",
      modelID: "telegram-choice",
      variant: "fast",
    });
    mocked.getStoredAgentMock.mockReturnValue("telegram-agent");
    mocked.sessionGetMock.mockResolvedValue({
      id: "session-1",
      location: { directory: "/repo/app" },
      model: { id: "new-remote", providerID: "anthropic" },
      agent: "new-remote-agent",
    });
    const staleIntent = await syncTopicSessionState("-100123:555", {
      id: "session-1",
      title: "Session",
      directory: "/repo/app",
      serverId: "staging",
    });
    expect(mocked.clearPendingSessionSettingMock).toHaveBeenCalledWith("-100123:555", "previous-session");
    expect(staleIntent?.model?.modelID).toBe("new-remote");
    expect(staleIntent?.agent).toBe("new-remote-agent");
  });

  it("protects an explicit selection for the bound session from stale remote state", async () => {
    mocked.getPendingSessionSettingMock.mockReturnValue({
      sessionId: "session-1",
      model: true,
      agent: true,
    });
    mocked.getStoredModelMock.mockReturnValue({
      providerID: "openai",
      modelID: "telegram-choice",
      variant: "fast",
    });
    mocked.getStoredAgentMock.mockReturnValue("telegram-agent");
    mocked.getCurrentSessionSettingMock.mockReturnValue({
      id: "session-1",
      title: "Session",
      directory: "/repo/app",
    });
    mocked.sessionGetMock.mockResolvedValue({
      id: "session-1",
      location: { directory: "/repo/app" },
      model: { id: "stale-remote", providerID: "anthropic", variant: "careful" },
      agent: "stale-agent",
    });

    const synced = await syncTopicSessionState("-100123:555", {
      id: "session-1",
      title: "Session",
      directory: "/repo/app",
      serverId: "staging",
    });

    expect(synced?.model).toEqual({
      providerID: "openai",
      modelID: "telegram-choice",
      variant: "fast",
    });
    expect(synced?.agent).toBe("telegram-agent");
    expect(mocked.selectModelMock).not.toHaveBeenCalled();
    expect(mocked.selectAgentMock).not.toHaveBeenCalled();

    await flushBackgroundTasks();
    expect(mocked.clearPendingSessionSettingMock).not.toHaveBeenCalled();
  });

  it("does not send stale stored selection to applySessionSelection after a pending user choice", async () => {
    mocked.getPendingSessionSettingMock.mockReturnValue({ sessionId: "session-1", model: true, agent: true });
    mocked.getStoredModelMock.mockReturnValue({ providerID: "openai", modelID: "telegram-choice", variant: "fast" });
    mocked.getStoredAgentMock.mockReturnValue("telegram-agent");
    mocked.getCurrentSessionSettingMock.mockReturnValue({
      id: "session-1",
      title: "Session",
      directory: "/repo/app",
    });
    mocked.sessionGetMock.mockResolvedValue({
      id: "session-1",
      location: { directory: "/repo/app" },
      model: { id: "stale-remote", providerID: "anthropic", variant: "careful" },
      agent: "stale-agent",
    });

    const queued = await processUserPrompt(createContext(), "hello", {
      bot: {} as Bot<Context>,
      ensureEventSubscription: vi.fn(),
    });

    expect(queued).toBe(true);
    await flushBackgroundTasks();
    expect(mocked.switchAgentMock).toHaveBeenCalledWith({ sessionID: "session-1", agent: "telegram-agent" });
    expect(mocked.switchModelMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      model: { id: "telegram-choice", providerID: "openai", variant: "fast" },
    });
    expect(mocked.clearPendingSessionSettingMock).not.toHaveBeenCalledWith("-100123:555", "session-1");
  });

  it("fails closed when the authoritative session read fails", async () => {
    mocked.sessionGetMock.mockRejectedValue(new Error("unavailable"));

    const synced = await syncTopicSessionState("-100123:555", {
      id: "session-1",
      title: "Session",
      directory: "/repo/app",
      serverId: "staging",
    });

    expect(synced).toBeNull();
  });

  it("keeps an explicit model and variant pending until the session snapshot matches", async () => {
    mocked.getPendingSessionSettingMock.mockReturnValue({ sessionId: "session-1", model: true });
    mocked.getStoredModelMock.mockReturnValue({ providerID: "openai", modelID: "telegram", variant: "fast" });
    mocked.sessionGetMock.mockResolvedValue({
      id: "session-1",
      location: { directory: "/repo/app" },
      model: { id: "stale", providerID: "anthropic", variant: "careful" },
      agent: "builder",
    });

    await syncTopicSessionState("-100123:555", {
      id: "session-1",
      title: "Session",
      directory: "/repo/app",
      serverId: "staging",
    });

    expect(mocked.clearPendingSessionSettingMock).not.toHaveBeenCalled();
    expect(mocked.getStoredModelMock).toHaveBeenCalled();
  });

  it("clears each pending selection only when the authoritative snapshot matches it", async () => {
    mocked.getPendingSessionSettingMock.mockReturnValue({ sessionId: "session-1", model: true, agent: true });
    mocked.getStoredModelMock.mockReturnValue({ providerID: "openai", modelID: "telegram", variant: "fast" });
    mocked.getStoredAgentMock.mockReturnValue("telegram-agent");
    mocked.sessionGetMock.mockResolvedValue({
      id: "session-1",
      location: { directory: "/repo/app" },
      model: { id: "telegram", providerID: "openai", variant: "fast" },
      agent: "old-agent",
    });

    await syncTopicSessionState("-100123:555", {
      id: "session-1",
      title: "Session",
      directory: "/repo/app",
      serverId: "staging",
    });

    expect(mocked.clearPendingSessionSettingMock).toHaveBeenCalledWith("-100123:555", "session-1", "model");
    expect(mocked.clearPendingSessionSettingMock).not.toHaveBeenCalledWith("-100123:555", "session-1", "agent");
  });

  it("allows authoritative remote state to correct stale persisted model and agent without pending selection", async () => {
    mocked.getPendingSessionSettingMock.mockReturnValue(undefined);
    mocked.getCurrentSessionSettingMock.mockReturnValue({
      id: "session-1",
      title: "Session",
      directory: "/repo/app",
    });
    mocked.getStoredModelMock.mockReturnValue({
      providerID: "openai",
      modelID: "stale-local",
      variant: "fast",
    });
    mocked.sessionGetMock.mockResolvedValue({
      id: "session-1",
      location: { directory: "/repo/app" },
      model: { id: "remote-current", providerID: "anthropic", variant: "careful" },
      agent: "remote-current-agent",
    });

    const synced = await syncTopicSessionState("-100123:555", {
      id: "session-1",
      title: "Session",
      directory: "/repo/app",
      serverId: "staging",
    });

    expect(synced?.model).toEqual({
      providerID: "anthropic",
      modelID: "remote-current",
      variant: "careful",
    });
    expect(synced?.agent).toBe("remote-current-agent");
    expect(mocked.selectModelMock).toHaveBeenCalledWith(synced?.model, "-100123:555");
    expect(mocked.selectAgentMock).toHaveBeenCalledWith("remote-current-agent", "-100123:555");
  });

  it("blocks prompt text in scheduled task output topics with better guidance", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue({
      chatId: -100123,
      projectId: "project-1",
      projectWorktree: "/repo/app",
      threadId: 555,
      topicName: "⏰ Scheduled Task Output",
      createdAt: "2026-03-26T00:00:00.000Z",
      updatedAt: "2026-03-26T00:00:00.000Z",
    });

    const ctx = createContext();
    const result = await processUserPrompt(ctx, "Test", {
      bot: {} as Bot<Context>,
      ensureEventSubscription: vi.fn(),
    });

    expect(result).toBe(false);
    expect(ctx.reply).toHaveBeenCalledWith(t("task.output_topic_blocked"), {
      message_thread_id: 555,
    });
    expect(mocked.getCurrentProjectMock).not.toHaveBeenCalled();
  });

  it("syncs topic project, session and binding when the session directory moved in OpenCode", async () => {
    const movedProject = { id: "project-2", worktree: "/repo/moved", name: "moved" };
    mocked.sessionGetMock.mockResolvedValue({
      id: "session-1",
      title: "Session",
      location: { directory: "/repo/moved" },
    });
    mocked.getProjectByWorktreeMock.mockResolvedValue(movedProject);
    mocked.getCurrentProjectMock
      .mockReturnValueOnce({ id: "project-1", worktree: "/repo/app" })
      .mockReturnValue(movedProject);
    const ensureEventSubscription = vi.fn();

    const ctx = createContext();
    await processUserPrompt(ctx, "Test", {
      bot: {} as Bot<Context>,
      ensureEventSubscription,
    });

    expect(mocked.setCurrentProjectMock).toHaveBeenCalledWith(movedProject, "-100123:555");
    expect(mocked.setCurrentSessionMock).toHaveBeenCalledWith(
      expect.objectContaining({ id: "session-1", directory: "/repo/moved" }),
      "-100123:555",
    );
    expect(mocked.updateTopicBindingProjectMock).toHaveBeenCalledWith(
      "-100123:555",
      "project-2",
      "/repo/moved",
    );
    expect(ensureEventSubscription).toHaveBeenCalledWith("default", "/repo/moved");
    expect(ctx.reply).not.toHaveBeenCalledWith(t("bot.session_reset_project_mismatch"));
  });

  it("queues prompts while the current session is busy and dispatches them on idle", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    mocked.sessionActiveMock.mockResolvedValueOnce({ "session-1": {} });

    const ctx = createContext();
    const bot = {
      api: {
        sendMessage: vi.fn().mockResolvedValue(undefined),
      },
    } as unknown as Bot<Context>;

    const result = await processUserPrompt(
      ctx,
      "Test",
      {
        bot,
        ensureEventSubscription: vi.fn(),
      },
      [],
      { responseMode: "text_and_tts" },
    );

    expect(result).toBe(true);
    expect(ctx.reply).toHaveBeenCalledWith(
      t("bot.session_queued", { position: "1" }),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
    expect(mocked.sessionPromptMock).not.toHaveBeenCalled();

    mocked.sessionActiveMock.mockResolvedValueOnce({});

    const dispatched = await dispatchNextQueuedPrompt("session-1");

    expect(dispatched).toBe(true);
    expect(bot.api.sendMessage).toHaveBeenCalledWith(
      -100123,
      t("bot.session_queue_started", { preview: "Test" }),
      { message_thread_id: 555 },
    );
    await flushBackgroundTasks();
    expect(mocked.sessionPromptMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      text: "Test",
    });
    expectSelectionAppliedBeforePrompt();
    expect(consumePromptResponseMode("session-1")).toBe("text_and_tts");
  });

  it("sends a queued prompt immediately with steer delivery when the send-now button is pressed", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    mocked.sessionActiveMock.mockResolvedValueOnce({ "session-1": {} });

    const ctx = createContext();
    const bot = { api: { sendMessage: vi.fn() } } as unknown as Bot<Context>;
    await processUserPrompt(ctx, "Code 123456", { bot, ensureEventSubscription: vi.fn() });

    const replyOptions = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls[0][1];
    const callbackData = replyOptions.reply_markup.inline_keyboard[0][0].callback_data as string;
    expect(callbackData).toMatch(/^queue:now:/);

    const callbackCtx = {
      callbackQuery: { data: callbackData },
      editMessageReplyMarkup: vi.fn().mockResolvedValue(undefined),
      answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    } as unknown as Context;

    expect(await handleQueueSendNowCallback(callbackCtx)).toBe(true);
    await flushBackgroundTasks();
    expect(mocked.sessionPromptMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      text: "Code 123456",
      delivery: "steer",
    });

    expect(await dispatchNextQueuedPrompt("session-1")).toBe(false);
    expect(await handleQueueSendNowCallback(callbackCtx)).toBe(true);
    expect(callbackCtx.answerCallbackQuery).toHaveBeenLastCalledWith({
      text: t("bot.session_queue_send_now_inactive"),
    });
  });

  it("drops a queued prompt without sending it when the cancel button is pressed", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    mocked.sessionActiveMock.mockResolvedValueOnce({ "session-1": {} });

    const ctx = createContext();
    const bot = { api: { sendMessage: vi.fn() } } as unknown as Bot<Context>;
    await processUserPrompt(ctx, "Code 123456", { bot, ensureEventSubscription: vi.fn() });

    const buttons = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls[0][1].reply_markup
      .inline_keyboard[0];
    const cancelData = buttons[1].callback_data as string;
    expect(cancelData).toMatch(/^queue:cancel:/);

    const callbackCtx = {
      callbackQuery: { data: cancelData },
      deleteMessage: vi.fn().mockResolvedValue(true),
      editMessageReplyMarkup: vi.fn().mockResolvedValue(undefined),
      answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    } as unknown as Context;

    expect(await handleQueueCancelCallback(callbackCtx)).toBe(true);
    expect(callbackCtx.deleteMessage).toHaveBeenCalledTimes(1);
    expect(callbackCtx.editMessageReplyMarkup).not.toHaveBeenCalled();
    expect(callbackCtx.answerCallbackQuery).toHaveBeenLastCalledWith({
      text: t("bot.session_queue_cancel_done"),
    });

    mocked.sessionActiveMock.mockResolvedValueOnce({});
    expect(await dispatchNextQueuedPrompt("session-1")).toBe(false);
    await flushBackgroundTasks();
    expect(mocked.sessionPromptMock).not.toHaveBeenCalled();
  });

  it("runs the beforeDispatch hook right before a queued prompt is sent", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    mocked.sessionActiveMock.mockResolvedValueOnce({ "session-1": {} });
    const order: string[] = [];
    const beforeDispatch = vi.fn(async () => {
      order.push("hook");
    });
    mocked.sessionPromptMock.mockImplementationOnce(async () => {
      order.push("prompt");
    });

    const ctx = createContext();
    const bot = { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Bot<Context>;
    await processUserPrompt(ctx, "Test", { bot, ensureEventSubscription: vi.fn() }, [], { beforeDispatch });

    expect(beforeDispatch).not.toHaveBeenCalled();
    expect(mocked.sessionPromptMock).not.toHaveBeenCalled();

    mocked.sessionActiveMock.mockResolvedValueOnce({});
    expect(await dispatchNextQueuedPrompt("session-1")).toBe(true);
    await flushBackgroundTasks();

    expect(beforeDispatch).toHaveBeenCalledTimes(1);
    expect(order).toEqual(["hook", "prompt"]);
  });

  it("runs the beforeDispatch hook when a queued prompt is sent now", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    mocked.sessionActiveMock.mockResolvedValueOnce({ "session-1": {} });
    const beforeDispatch = vi.fn().mockResolvedValue(undefined);

    const ctx = createContext();
    const bot = { api: { sendMessage: vi.fn() } } as unknown as Bot<Context>;
    await processUserPrompt(ctx, "Code 123456", { bot, ensureEventSubscription: vi.fn() }, [], {
      beforeDispatch,
    });

    const replyOptions = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls[0][1];
    const callbackData = replyOptions.reply_markup.inline_keyboard[0][0].callback_data as string;
    const callbackCtx = {
      callbackQuery: { data: callbackData },
      editMessageReplyMarkup: vi.fn().mockResolvedValue(undefined),
      answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    } as unknown as Context;

    expect(await handleQueueSendNowCallback(callbackCtx)).toBe(true);
    await flushBackgroundTasks();

    expect(beforeDispatch).toHaveBeenCalledTimes(1);
    expect(mocked.sessionPromptMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      text: "Code 123456",
      delivery: "steer",
    });
  });

  it("does not send a queued prompt and notifies the user when the beforeDispatch hook fails", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    mocked.sessionActiveMock.mockResolvedValueOnce({ "session-1": {} });
    const beforeDispatch = vi.fn().mockRejectedValue(new Error("secret internal detail"));

    const ctx = createContext();
    const bot = { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Bot<Context>;
    await processUserPrompt(ctx, "Test", { bot, ensureEventSubscription: vi.fn() }, [], { beforeDispatch });

    mocked.sessionActiveMock.mockResolvedValueOnce({});
    await dispatchNextQueuedPrompt("session-1");
    await flushBackgroundTasks();

    expect(beforeDispatch).toHaveBeenCalledTimes(1);
    expect(mocked.sessionPromptMock).not.toHaveBeenCalled();
    expect(bot.api.sendMessage).toHaveBeenCalledWith(
      -100123,
      t("bot.prompt_before_dispatch_error"),
      { message_thread_id: 555 },
    );
    expect(mocked.loggerErrorMock).toHaveBeenCalledWith(
      "[Bot] Prompt not sent: beforeDispatch hook failed",
      expect.objectContaining({ sessionId: "session-1" }),
    );
    const sentTexts = JSON.stringify(vi.mocked(bot.api.sendMessage).mock.calls);
    expect(sentTexts).not.toContain("secret internal detail");
  });

  it("rejects explicit non-Codex model override in Codex-only admission before prompt dispatch", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    mocked.sessionActiveMock.mockResolvedValueOnce({});
    mocked.codexOnlyMode = true;
    mocked.codexModel = { providerID: "openai", modelID: "gpt-codex-configured" };
    mocked.codexCatalogModels = [{ providerID: "openai", modelID: "gpt-codex-configured" }];
    const ctx = createContext();
    const bot = { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Bot<Context>;

    await processUserPrompt(
      ctx,
      "Test",
      { bot, ensureEventSubscription: vi.fn() },
      [],
      { modelOverride: { providerID: "anthropic", modelID: "claude-explicit" } },
    );
    await flushBackgroundTasks();

    expect(mocked.sessionPromptMock).not.toHaveBeenCalled();
    expect(mocked.switchModelMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ model: { providerID: "anthropic", id: "claude-explicit" } }),
    );
  });

  it("L3: accepts the approved cliproxy Codex model in Codex-only admission (not hard-coded to openai)", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    mocked.sessionActiveMock.mockResolvedValueOnce({});
    mocked.codexOnlyMode = true;
    mocked.codexModel = { providerID: "cliproxy", modelID: "gpt-6.3-astra" };
    mocked.codexCatalogModels = [{ providerID: "cliproxy", modelID: "gpt-6.3-astra" }];
    const ctx = createContext();
    const bot = { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Bot<Context>;

    await processUserPrompt(ctx, "Test", { bot, ensureEventSubscription: vi.fn() }, []);
    await flushBackgroundTasks();

    expect(bot.api.sendMessage).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining("requires an available configured Codex model"),
      expect.anything(),
    );
    expect(mocked.switchModelMock).toHaveBeenCalledWith(
      expect.objectContaining({ model: { providerID: "cliproxy", id: "gpt-6.3-astra" } }),
    );
  });

  it("refuses Codex-only dispatch when no configured Codex model is available", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    mocked.sessionActiveMock.mockResolvedValueOnce({});
    mocked.codexOnlyMode = true;
    mocked.sessionGetMock.mockResolvedValue({
      id: "session-1",
      directory: "/project",
      agent: "build",
      model: { providerID: "anthropic", id: "claude-current" },
    });
    mocked.getStoredModelMock.mockReturnValue({ providerID: "anthropic", modelID: "claude-current" });
    const ctx = createContext();
    const bot = { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Bot<Context>;

    await processUserPrompt(ctx, "Test", { bot, ensureEventSubscription: vi.fn() });
    await flushBackgroundTasks();

    expect(mocked.sessionPromptMock).not.toHaveBeenCalled();
    expect(mocked.switchModelMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ model: expect.objectContaining({ providerID: "openai" }) }),
    );
  });

  it("refuses Codex-only dispatch when the configured model is absent from the catalog", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    mocked.sessionActiveMock.mockResolvedValueOnce({});
    mocked.codexOnlyMode = true;
    mocked.codexModel = { providerID: "openai", modelID: "gpt-codex-configured" };
    const ctx = createContext();
    const bot = { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Bot<Context>;

    await processUserPrompt(ctx, "Test", { bot, ensureEventSubscription: vi.fn() });
    await flushBackgroundTasks();

    expect(mocked.sessionPromptMock).not.toHaveBeenCalled();
    expect(mocked.switchModelMock).not.toHaveBeenCalled();
  });

  it("refuses Codex-only dispatch when the model catalog is unavailable", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    mocked.sessionActiveMock.mockResolvedValueOnce({});
    mocked.codexOnlyMode = true;
    mocked.codexModel = { providerID: "openai", modelID: "gpt-codex-configured" };
    mocked.codexCatalogFailure = true;
    mocked.getStoredModelMock.mockReturnValue({ providerID: "anthropic", modelID: "claude-current" });
    const ctx = createContext();
    const bot = { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Bot<Context>;

    await processUserPrompt(ctx, "Test", { bot, ensureEventSubscription: vi.fn() });
    await flushBackgroundTasks();

    expect(mocked.sessionPromptMock).not.toHaveBeenCalled();
    expect(mocked.switchModelMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ model: { id: "claude-current", providerID: "anthropic" } }),
    );
  });

  it("submits the automatic Luna replacement, not the protected Claude model, under unknown quota", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    mocked.sessionActiveMock.mockResolvedValueOnce({});
    mocked.getStoredModelMock.mockReturnValue({ providerID: "cliproxy", modelID: "claude-haiku-5-5" });
    mocked.resolveAutomaticDispatchModelMock.mockResolvedValueOnce({ providerID: "cliproxy", modelID: "gpt-6-luna" });
    const ctx = createContext();
    const bot = { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Bot<Context>;

    await processUserPrompt(ctx, "Test", { bot, ensureEventSubscription: vi.fn() });
    await flushBackgroundTasks();

    expect(mocked.sessionPromptMock).toHaveBeenCalledTimes(1);
    // The dispatched model is applied through switchModel before session.prompt.
    expect(mocked.switchModelMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      model: { id: "gpt-6-luna", providerID: "cliproxy" },
    });
    expect(mocked.switchModelMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ model: expect.objectContaining({ id: "claude-haiku-5-5" }) }),
    );
  });

  it("dispatches with the configured Codex model in Codex-only mode", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    mocked.sessionActiveMock.mockResolvedValueOnce({});
    mocked.codexOnlyMode = true;
    mocked.codexModel = { providerID: "openai", modelID: "gpt-codex-configured" };
    mocked.codexCatalogModels = [{ providerID: "openai", modelID: "gpt-codex-configured" }];
    mocked.getStoredModelMock.mockReturnValue({ providerID: "anthropic", modelID: "claude-current" });
    const ctx = createContext();
    const bot = { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Bot<Context>;

    await processUserPrompt(ctx, "Test", { bot, ensureEventSubscription: vi.fn() });
    await flushBackgroundTasks();

    expect(mocked.switchModelMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      model: { id: "gpt-codex-configured", providerID: "openai" },
    });
    expect(mocked.sessionPromptMock).toHaveBeenCalledTimes(1);
  });

  it("rejects an explicit Claude override in Codex-only mode", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    mocked.sessionActiveMock.mockResolvedValueOnce({});
    mocked.codexOnlyMode = true;
    mocked.codexModel = { providerID: "openai", modelID: "gpt-codex-configured" };
    mocked.codexCatalogModels = [{ providerID: "openai", modelID: "gpt-codex-configured" }];
    const ctx = createContext();
    const bot = { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Bot<Context>;

    await processUserPrompt(
      ctx,
      "Test",
      { bot, ensureEventSubscription: vi.fn() },
      [],
      { modelOverride: { providerID: "anthropic", modelID: "claude-explicit" } },
    );
    await flushBackgroundTasks();

    expect(mocked.sessionPromptMock).not.toHaveBeenCalled();
    expect(mocked.switchModelMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ model: { id: "claude-explicit", providerID: "anthropic" } }),
    );
  });

  it("keeps existing dispatch behavior when Codex-only mode is off", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    mocked.sessionActiveMock.mockResolvedValueOnce({});
    mocked.getStoredModelMock.mockReturnValue({ providerID: "anthropic", modelID: "claude-current" });
    const ctx = createContext();
    const bot = { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Bot<Context>;

    await processUserPrompt(ctx, "Test", { bot, ensureEventSubscription: vi.fn() });
    await flushBackgroundTasks();

    expect(mocked.sessionPromptMock).toHaveBeenCalledWith({ sessionID: "session-1", text: "Test" });
  });

  it("drops queued prompts for a specific session route", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    mocked.sessionActiveMock.mockResolvedValueOnce({ "session-1": {} });

    const ctx = createContext();
    const bot = { api: { sendMessage: vi.fn() } } as unknown as Bot<Context>;
    await processUserPrompt(ctx, "Queued command", { bot, ensureEventSubscription: vi.fn() });

    const dropped = dropQueuedPromptRequestsForRoute({ serverId: "default", sessionId: "session-1" });
    expect(dropped).toBe(1);

    mocked.sessionActiveMock.mockResolvedValueOnce({});
    expect(await dispatchNextQueuedPrompt("session-1")).toBe(false);
    await flushBackgroundTasks();
    expect(mocked.sessionPromptMock).not.toHaveBeenCalled();
  });

  it("pins the accepted prompt message silently without unpinning earlier prompts", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    const ctx = createContext();
    ctx.message!.message_id = 777;
    const bot = {
      api: {
        sendMessage: vi.fn().mockResolvedValue(undefined),
        pinChatMessage: vi.fn().mockResolvedValue(true),
        unpinChatMessage: vi.fn().mockResolvedValue(true),
      },
    } as unknown as Bot<Context>;

    await processUserPrompt(ctx, "Test", { bot, ensureEventSubscription: vi.fn() });
    await flushBackgroundTasks();

    expect(mocked.sessionPromptMock).toHaveBeenCalledTimes(1);
    expect(bot.api.pinChatMessage).toHaveBeenCalledTimes(1);
    expect(bot.api.pinChatMessage).toHaveBeenCalledWith(-100123, 777, { disable_notification: true });
    expect(bot.api.unpinChatMessage).not.toHaveBeenCalled();
  });

  it("does not pin a prompt that OpenCode failed to accept", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    mocked.sessionPromptMock.mockRejectedValueOnce(new Error("submit failed"));
    const ctx = createContext();
    ctx.message!.message_id = 777;
    const bot = {
      api: {
        sendMessage: vi.fn().mockResolvedValue(undefined),
        pinChatMessage: vi.fn().mockResolvedValue(true),
      },
    } as unknown as Bot<Context>;

    await processUserPrompt(ctx, "Test", { bot, ensureEventSubscription: vi.fn() });
    await flushBackgroundTasks();

    expect(bot.api.pinChatMessage).not.toHaveBeenCalled();
  });

  it("keeps the prompt flow successful when pinning fails", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    const ctx = createContext();
    ctx.message!.message_id = 777;
    const bot = {
      api: {
        sendMessage: vi.fn().mockResolvedValue(undefined),
        pinChatMessage: vi.fn().mockRejectedValue(new Error("not enough rights")),
      },
    } as unknown as Bot<Context>;

    const dispatched = await processUserPrompt(ctx, "Test", { bot, ensureEventSubscription: vi.fn() });
    await flushBackgroundTasks();

    expect(dispatched).toBe(true);
    expect(mocked.sessionPromptMock).toHaveBeenCalledTimes(1);
    expect(bot.api.sendMessage).not.toHaveBeenCalledWith(
      -100123,
      t("bot.prompt_send_error"),
      expect.anything(),
    );
  });

  it("uses TTS response mode by default when the scope setting is enabled", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    mocked.isTtsEnabledMock.mockReturnValue(true);

    const ctx = createContext();

    await processUserPrompt(ctx, "Test", {
      bot: {} as Bot<Context>,
      ensureEventSubscription: vi.fn(),
    });

    expect(consumePromptResponseMode("session-1")).toBe("text_and_tts");
    expect(mocked.isTtsEnabledMock).toHaveBeenCalledWith();
  });

  it("still submits the user prompt when preparing the previous stream message fails with an uneditable error", async () => {
    // D11: the previous assistant stream message can no longer be edited (400). That failure
    // belongs to the previous message and must not cancel the new user prompt.
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    const prepareSessionForPrompt = vi.fn().mockRejectedValue(
      new GrammyError(
        "Call to 'editMessageText' failed! (400: Bad Request: message can't be edited)",
        { ok: false, error_code: 400, description: "Bad Request: message can't be edited" },
        "editMessageText",
        {},
      ),
    );
    const bot = { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Bot<Context>;

    await processUserPrompt(
      createContext(),
      "Here is my large prompt",
      { bot, ensureEventSubscription: vi.fn(), prepareSessionForPrompt },
    );

    await flushBackgroundTasks();
    expect(mocked.sessionPromptMock).toHaveBeenCalledWith(
      expect.objectContaining({ sessionID: "session-1", text: "Here is my large prompt" }),
    );
  });

  it("preserves document attachments in the V2 prompt payload", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    const route = { serverId: "staging", sessionId: "session-1" };
    mocked.sessionPromptMock.mockImplementationOnce(async () => {
      expect(assistantRunState.getRun(route)).toMatchObject({
        configuredAgent: "builder",
        configuredProviderID: "openai",
        configuredModelID: "gpt-5",
      });
      expect(mocked.switchModelMock.mock.invocationCallOrder[0]).toBeLessThan(
        mocked.sessionPromptMock.mock.invocationCallOrder[0],
      );
      return {};
    });

    const bot = { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Bot<Context>;
    await processUserPrompt(
      createContext(),
      "Review this document",
      { bot, ensureEventSubscription: vi.fn() },
      [{ url: "data:application/pdf;base64,cGRm", filename: "report.pdf" }],
    );

    await flushBackgroundTasks();
    expect(mocked.sessionPromptMock).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionID: "session-1",
        text: "Review this document",
        files: [{ uri: "data:application/pdf;base64,cGRm", name: "report.pdf" }],
      }),
    );
  });

  it("applies a model override to a single prompt without changing the stored model", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    const route = { serverId: "staging", sessionId: "session-1" };
    mocked.sessionPromptMock.mockImplementationOnce(async () => {
      expect(assistantRunState.getRun(route)).toMatchObject({
        configuredAgent: "builder",
        configuredProviderID: "opencode",
        configuredModelID: "muse-spark-1.3-contributor-free",
      });
      return {};
    });

    await processUserPrompt(
      createContext(),
      "Read this",
      { bot: { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Bot<Context>, ensureEventSubscription: vi.fn() },
      [{ url: "data:application/pdf;base64,cGRm", filename: "report.pdf" }],
      { modelOverride: { providerID: "opencode", modelID: "muse-spark-1.3-contributor-free" } },
    );

    await flushBackgroundTasks();
    expect(mocked.switchModelMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      model: { id: "muse-spark-1.3-contributor-free", providerID: "opencode" },
    });
    expect(mocked.switchModelMock.mock.invocationCallOrder[0]).toBeLessThan(
      mocked.sessionPromptMock.mock.invocationCallOrder[0],
    );
    expect(mocked.getStoredModelMock).toHaveBeenCalled();
    expect(mocked.switchModelMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ model: expect.objectContaining({ id: "gpt-5" }) }),
    );

    mocked.switchModelMock.mockClear();
    mocked.sessionPromptMock.mockClear();
    await processUserPrompt(createContext(), "Next question", {
      bot: { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Bot<Context>,
      ensureEventSubscription: vi.fn(),
    });

    await flushBackgroundTasks();
    expect(mocked.switchModelMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      model: { id: "gpt-5", providerID: "openai", variant: "fast" },
    });
  });

  it("clears the scoped assistant run and reports a rejected prompt dispatch", async () => {
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    const route = { serverId: "staging", sessionId: "session-1" };
    const bot = { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Bot<Context>;
    mocked.sessionPromptMock.mockImplementationOnce(async () => {
      expect(assistantRunState.getRun(route)).toMatchObject({ configuredAgent: "builder", configuredModelID: "gpt-5" });
      throw new Error("dispatch rejected");
    });

    await processUserPrompt(createContext(), "Run", { bot, ensureEventSubscription: vi.fn() });
    await flushBackgroundTasks();

    expect(assistantRunState.getRun(route)).toBeNull();
    expect(bot.api.sendMessage).toHaveBeenCalledWith(-100123, t("bot.prompt_send_error"), {
      message_thread_id: 555,
    });
  });

  it("defers a production prompt until the user confirms it", async () => {
    // Given an active session pinned to production.
    mocked.getCurrentSessionMock.mockReturnValue({
      id: "session-1",
      title: "Session",
      directory: "/repo/app",
      serverId: "prod",
    });
    mocked.getServerMock.mockReturnValue({
      id: "prod",
      name: "Production",
      stage: "prod",
      enabled: true,
      api: { url: "https://prod.example.com" },
      management: { mode: "external" },
    });
    mocked.getClientForServerMock.mockResolvedValue({
      serverId: "prod",
      client: createServerClient(),
    });
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    const ctx = createContext();

    // When the user submits a prompt.
    await processUserPrompt(ctx, "Test", {
      bot: {} as Bot<Context>,
      ensureEventSubscription: vi.fn(),
    });

    // Then the prompt is not submitted until confirmation.
    expect(mocked.sessionPromptMock).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
  });

  it("submits allowed remote topic production prompts without extra confirmation", async () => {
    // Given a remote topic session pinned to production and the requester is allowed.
    mocked.getCurrentSessionMock.mockReturnValue({
      id: "session-1",
      title: "Session",
      directory: "/repo/app",
      serverId: "prod",
    });
    mocked.getServerMock.mockReturnValue({
      id: "prod",
      name: "Production",
      stage: "prod",
      enabled: true,
      api: { url: "https://prod.example.com" },
      management: { mode: "external" },
    });
    mocked.getTopicBindingByScopeKeyMock.mockReturnValue({
      serverId: "prod",
      scopeKey: "-100123:555",
      chatId: -100123,
      threadId: 555,
      sessionId: "session-1",
      projectId: "project-1",
      projectWorktree: "/repo/app",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
      isRemote: true,
      allowedUserIds: [42],
    });
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    const ctx = createContext();

    // When the allowed user submits a prompt in that remote session topic.
    await processUserPrompt(ctx, "Test", {
      bot: {} as Bot<Context>,
      ensureEventSubscription: vi.fn(),
    });

    // Then the prompt is submitted directly instead of asking for server confirmation again.
    await flushBackgroundTasks();
    expect(mocked.sessionPromptMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      text: "Test",
    });
    expectSelectionAppliedBeforePrompt();
    expect(ctx.reply).not.toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
  });

  it("submits remote topic production prompts without extra confirmation when no allow list is stored", async () => {
    // Given a remote topic session pinned to production without a stored allow list.
    mocked.getCurrentSessionMock.mockReturnValue({
      id: "session-1",
      title: "Session",
      directory: "/repo/app",
      serverId: "prod",
    });
    mocked.getServerMock.mockReturnValue({
      id: "prod",
      name: "Production",
      stage: "prod",
      enabled: true,
      api: { url: "https://prod.example.com" },
      management: { mode: "external" },
    });
    mocked.getTopicBindingByScopeKeyMock.mockReturnValue({
      serverId: "prod",
      scopeKey: "-100123:555",
      chatId: -100123,
      threadId: 555,
      sessionId: "session-1",
      projectId: "project-1",
      projectWorktree: "/repo/app",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
      isRemote: true,
    });
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    const ctx = createContext();

    // When the user submits a prompt in that remote session topic.
    await processUserPrompt(ctx, "Test", {
      bot: {} as Bot<Context>,
      ensureEventSubscription: vi.fn(),
    });

    // Then the prompt is submitted directly instead of asking for server confirmation again.
    await flushBackgroundTasks();
    expect(mocked.sessionPromptMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      text: "Test",
    });
    expectSelectionAppliedBeforePrompt();
    expect(ctx.reply).not.toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
  });

  it("submits a confirmed production prompt once on its pinned server", async () => {
    // Given a prompt awaiting confirmation for a production session.
    mocked.getCurrentSessionMock.mockReturnValue({
      id: "session-1",
      title: "Session",
      directory: "/repo/app",
      serverId: "prod",
    });
    mocked.getServerMock.mockReturnValue({
      id: "prod",
      name: "Production",
      stage: "prod",
      enabled: true,
      api: { url: "https://prod.example.com" },
      management: { mode: "external" },
    });
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    const ctx = createContext();
    await processUserPrompt(ctx, "Test", {
      bot: {} as Bot<Context>,
      ensureEventSubscription: vi.fn(),
    });
    const callbackContext = {
      ...ctx,
      callbackQuery: { data: "server-confirm:confirm", message: { message_id: 123 } },
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
      deleteMessage: vi.fn().mockResolvedValue(true),
    } as unknown as Context;

    // When the confirmation callback is received twice.
    await handleServerConfirmationCallback(callbackContext);
    await handleServerConfirmationCallback(callbackContext);

    // Then the original prompt submits once through the production route.
    await flushBackgroundTasks();
    expect(mocked.getClientForServerMock).toHaveBeenCalledWith("prod");
    expect(mocked.sessionPromptMock).toHaveBeenCalledTimes(1);
  });

  it("does not submit a production prompt when confirmation is cancelled", async () => {
    // Given a production prompt awaiting confirmation.
    mocked.getCurrentSessionMock.mockReturnValue({
      id: "session-1",
      title: "Session",
      directory: "/repo/app",
      serverId: "prod",
    });
    mocked.getServerMock.mockReturnValue({
      id: "prod",
      name: "Production",
      stage: "prod",
      enabled: true,
      api: { url: "https://prod.example.com" },
      management: { mode: "external" },
    });
    mocked.getScheduledTaskTopicByChatAndThreadMock.mockResolvedValue(null);
    const ctx = createContext();
    await processUserPrompt(ctx, "Test", {
      bot: {} as Bot<Context>,
      ensureEventSubscription: vi.fn(),
    });
    const callbackContext = {
      ...ctx,
      callbackQuery: { data: "server-confirm:cancel", message: { message_id: 123 } },
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
      deleteMessage: vi.fn().mockResolvedValue(true),
    } as unknown as Context;

    // When the confirmation is cancelled.
    await handleServerConfirmationCallback(callbackContext);

    // Then the prompt remains unsubmitted.
    expect(mocked.sessionPromptMock).not.toHaveBeenCalled();
  });

  it("creates a new session through the selected server and retains its route", async () => {
    // Given a selected staging server with no current session in a non-topic scope.
    mocked.getScopeFromContextMock.mockReturnValue({
      key: "-100123:0",
      context: "group-general",
      threadId: null,
    });
    mocked.getCurrentSessionMock.mockReturnValue(null);
    mocked.getCurrentProjectMock.mockReturnValue({
      id: "project-1",
      worktree: "/repo/app",
      serverId: "staging",
    });
    mocked.scopedSessionCreateMock.mockResolvedValue({ id: "created-on-staging", title: "Created" });
    const ensureEventSubscription = vi.fn().mockResolvedValue(undefined);
    const ctx = createContext();

    // When a prompt creates a new OpenCode session.
    await processUserPrompt(ctx, "Test", {
      bot: { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Bot<Context>,
      ensureEventSubscription,
    });

    // Then session creation, persistence, subscription, and aggregation all use staging.
    expect(mocked.getClientForScopeMock).toHaveBeenCalledWith("-100123:0");
    expect(mocked.scopedSessionCreateMock).toHaveBeenCalledWith({ location: { directory: "/repo/app" } });
    expect(mocked.setCurrentSessionMock).toHaveBeenCalledWith(
      {
        id: "created-on-staging",
        title: "Created",
        directory: "/repo/app",
        serverId: "staging",
      },
      "-100123:0",
    );
    expect(ensureEventSubscription).toHaveBeenCalledWith("staging", "/repo/app");
    expect(mocked.setSessionMock).toHaveBeenCalledWith({
      serverId: "staging",
      sessionId: "created-on-staging",
    });
  });

  it("reports a rejected V2 session creation without submitting the prompt", async () => {
    // Given a non-topic scope without a current session and a V2 create rejection.
    mocked.getScopeFromContextMock.mockReturnValue({
      key: "-100123:0",
      context: "group-general",
      threadId: null,
    });
    mocked.getCurrentSessionMock.mockReturnValue(null);
    mocked.scopedSessionCreateMock.mockRejectedValue(new Error("V2 session creation failed"));
    const ctx = createContext();

    // When the user submits a prompt that requires a session.
    const result = await processUserPrompt(ctx, "Test", {
      bot: { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Bot<Context>,
      ensureEventSubscription: vi.fn(),
    });

    // Then the rejection is handled as a localized creation error and no prompt is submitted.
    expect(result).toBe(false);
    expect(ctx.reply).toHaveBeenCalledWith(t("bot.create_session_error"));
    expect(mocked.loggerErrorMock).toHaveBeenCalledWith(
      "[Bot] Failed to create session for prompt",
      expect.objectContaining({ scopeKey: "-100123:0", directory: "/repo/app", serverId: "staging" }),
      expect.any(Error),
    );
    expect(mocked.sessionPromptMock).not.toHaveBeenCalled();
  });
});
