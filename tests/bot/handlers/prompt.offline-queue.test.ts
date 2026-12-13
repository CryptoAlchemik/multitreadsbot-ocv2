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
  queueUnavailablePromptMock: vi.fn(),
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

vi.mock("../../../src/bot/handlers/offline-queue.js", () => ({
  queueUnavailablePrompt: mocked.queueUnavailablePromptMock,
}));

vi.mock("../../../src/server/registry.js", () => ({
  loadServerRegistry: vi.fn(async () => ({ getServer: mocked.getServerMock })),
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

describe("bot/handlers/prompt offline queue", () => {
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
    mocked.setCurrentProjectMock.mockReset();
    mocked.getProjectByWorktreeMock.mockReset();
    mocked.updateTopicBindingProjectMock.mockReset();
    mocked.queueUnavailablePromptMock.mockReset();
    mocked.queueUnavailablePromptMock.mockResolvedValue(true);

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

  function botWithApi() {
    return {
      api: {
        sendMessage: vi.fn().mockResolvedValue({ message_id: 1 }),
        pinChatMessage: vi.fn().mockResolvedValue(true),
      },
    } as unknown as Bot<Context>;
  }

  const UNAVAILABLE_ERRORS: Array<[string, unknown]> = [
    ["fetch failed", new TypeError("fetch failed")],
    ["ECONNREFUSED", Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } })],
    ["HTTP 503", { status: 503, message: "Service Unavailable" }],
  ];

  for (const [label, error] of UNAVAILABLE_ERRORS) {
    it(`queues on unavailable (${label}) from session.prompt instead of prompt_send_error`, async () => {
      mocked.sessionPromptMock.mockRejectedValue(error);
      const ctx = createContext();
      (ctx.message as { message_id?: number }).message_id = 77;
      const bot = botWithApi();

      await processUserPrompt(ctx, "Test", { bot, ensureEventSubscription: vi.fn() });
      await flushBackgroundTasks();

      expect(mocked.queueUnavailablePromptMock).toHaveBeenCalledWith(
        bot.api,
        expect.objectContaining({ chatId: -100123, threadId: 555, messageId: 77, text: "Test", hasFiles: false, userId: 42 }),
      );
      const texts = (bot.api.sendMessage as ReturnType<typeof vi.fn>).mock.calls.map((call) => call[1]);
      expect(texts).not.toContain(t("bot.prompt_send_error"));
      expect(texts).not.toContain(t("error.generic"));
    });

    it(`queues on unavailable (${label}) from the session sync instead of error.generic`, async () => {
      mocked.sessionGetMock.mockRejectedValue(error);
      const ctx = createContext();
      (ctx.message as { message_id?: number }).message_id = 78;
      const bot = botWithApi();

      expect(await processUserPrompt(ctx, "Test", { bot, ensureEventSubscription: vi.fn() })).toBe(false);

      expect(mocked.queueUnavailablePromptMock).toHaveBeenCalledWith(
        bot.api,
        expect.objectContaining({ messageId: 78, text: "Test" }),
      );
      expect(ctx.reply).not.toHaveBeenCalledWith(t("error.generic"), expect.anything());
      expect(mocked.sessionPromptMock).not.toHaveBeenCalled();
    });
  }

  it("keeps error.generic for a non-network session sync failure", async () => {
    mocked.sessionGetMock.mockRejectedValue({ status: 500, message: "boom" });
    const ctx = createContext();
    await processUserPrompt(ctx, "Test", { bot: botWithApi(), ensureEventSubscription: vi.fn() });
    expect(mocked.queueUnavailablePromptMock).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(t("error.generic"), { message_thread_id: 555 });
  });

  it("keeps prompt_send_error for a 4xx/429 session.prompt failure", async () => {
    mocked.sessionPromptMock.mockRejectedValue({ status: 429, message: "rate limited" });
    const bot = botWithApi();
    await processUserPrompt(createContext(), "Test", { bot, ensureEventSubscription: vi.fn() });
    await flushBackgroundTasks();
    expect(mocked.queueUnavailablePromptMock).not.toHaveBeenCalled();
    expect(bot.api.sendMessage).toHaveBeenCalledWith(-100123, t("bot.prompt_send_error"), { message_thread_id: 555 });
  });

  it("falls back to the old error when the offline queue is not running", async () => {
    mocked.queueUnavailablePromptMock.mockResolvedValue(false);
    mocked.sessionPromptMock.mockRejectedValue(new TypeError("fetch failed"));
    const bot = botWithApi();
    await processUserPrompt(createContext(), "Test", { bot, ensureEventSubscription: vi.fn() });
    await flushBackgroundTasks();
    expect(bot.api.sendMessage).toHaveBeenCalledWith(-100123, t("bot.prompt_send_error"), { message_thread_id: 555 });
  });

  it("media: a prompt with binary file parts is reported with hasFiles", async () => {
    mocked.sessionPromptMock.mockRejectedValue(new TypeError("fetch failed"));
    const bot = botWithApi();
    const ctx = createContext();
    (ctx.message as { message_id?: number }).message_id = 79;
    await processUserPrompt(ctx, "caption", { bot, ensureEventSubscription: vi.fn() }, [
      { url: "data:image/png;base64,AA", filename: "p.png" },
    ]);
    await flushBackgroundTasks();
    expect(mocked.queueUnavailablePromptMock).toHaveBeenCalledWith(
      bot.api,
      expect.objectContaining({ hasFiles: true }),
    );
  });

  it("replay: uses the original message id and reports accepted / unavailable / failed outcomes", async () => {
    const outcomes: string[] = [];
    const bot = botWithApi();
    const ctx = createContext();
    delete (ctx as { message?: unknown }).message;
    mocked.getScopeFromContextMock.mockReturnValue({ key: "-100123:555", context: "group-topic", threadId: 555 });

    await processUserPrompt(ctx, "first", { bot, ensureEventSubscription: vi.fn() }, [], {
      replay: { messageId: 501 },
      onSubmitOutcome: (outcome) => outcomes.push(outcome),
    });
    await flushBackgroundTasks();
    expect(bot.api.pinChatMessage).toHaveBeenCalledWith(-100123, 501, { disable_notification: true });

    mocked.sessionPromptMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await processUserPrompt(ctx, "second", { bot, ensureEventSubscription: vi.fn() }, [], {
      replay: { messageId: 502 },
      onSubmitOutcome: (outcome) => outcomes.push(outcome),
    });
    await flushBackgroundTasks();

    mocked.sessionPromptMock.mockRejectedValueOnce({ status: 400, message: "bad" });
    await processUserPrompt(ctx, "third", { bot, ensureEventSubscription: vi.fn() }, [], {
      replay: { messageId: 503 },
      onSubmitOutcome: (outcome) => outcomes.push(outcome),
    });
    await flushBackgroundTasks();

    expect(outcomes).toEqual(["accepted", "unavailable", "failed"]);
    // A replayed prompt is never re-queued by the prompt handler: the offline queue owns it.
    expect(mocked.queueUnavailablePromptMock).not.toHaveBeenCalled();
  });

  // Every preparation step that can reach OpenCode must hand an unavailable failure to the same
  // single decision point (takeOverUnavailable). Each path gets its own test (review defect b).
  it("prep: ensureEventSubscription unavailable is queued, not thrown", async () => {
    const error = new TypeError("fetch failed");
    const bot = botWithApi();
    const ctx = createContext();
    (ctx.message as { message_id?: number }).message_id = 90;
    const ensureEventSubscription = vi.fn().mockRejectedValue(error);

    await expect(processUserPrompt(ctx, "Test", { bot, ensureEventSubscription })).resolves.toBe(false);

    expect(mocked.queueUnavailablePromptMock).toHaveBeenCalledWith(
      bot.api,
      expect.objectContaining({ messageId: 90, text: "Test", chatId: -100123, threadId: 555 }),
    );
    expect(mocked.sessionPromptMock).not.toHaveBeenCalled();
  });

  it("prep: loadServerRegistry unavailable is queued, not thrown", async () => {
    const { loadServerRegistry } = await import("../../../src/server/registry.js");
    vi.mocked(loadServerRegistry).mockRejectedValueOnce(new TypeError("fetch failed"));
    const bot = botWithApi();
    const ctx = createContext();
    (ctx.message as { message_id?: number }).message_id = 91;

    await expect(processUserPrompt(ctx, "Test", { bot, ensureEventSubscription: vi.fn() })).resolves.toBe(false);

    expect(mocked.queueUnavailablePromptMock).toHaveBeenCalledWith(
      bot.api,
      expect.objectContaining({ messageId: 91, text: "Test" }),
    );
    expect(mocked.sessionPromptMock).not.toHaveBeenCalled();
  });

  it("replay: an unavailable session sync reports the outcome instead of queueing", async () => {
    mocked.sessionGetMock.mockRejectedValue(new TypeError("fetch failed"));
    const outcomes: string[] = [];
    const ctx = createContext();
    const result = await processUserPrompt(ctx, "x", { bot: botWithApi(), ensureEventSubscription: vi.fn() }, [], {
      replay: { messageId: 9 },
      onSubmitOutcome: (outcome) => outcomes.push(outcome),
    });
    expect(result).toBe(true);
    expect(outcomes).toEqual(["unavailable"]);
    expect(mocked.queueUnavailablePromptMock).not.toHaveBeenCalled();
  });
});
