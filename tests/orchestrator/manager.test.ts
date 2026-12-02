import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRuntimeLocale, setRuntimeLocale } from "../../src/i18n/index.js";

const mocked = vi.hoisted(() => {
  const state: Record<string, unknown> = {};
  return {
    state,
    sessionCreate: vi.fn(),
    instructionPut: vi.fn(),
    prompt: vi.fn(),
    registerBinding: vi.fn(),
    setSession: vi.fn(),
    applySelection: vi.fn(),
  };
});

function resetState(): void {
  for (const key of Object.keys(mocked.state)) {
    delete mocked.state[key];
  }
  Object.assign(mocked.state, {
    enabled: true,
    mode: "manual",
    checkIntervalMinutes: 15,
    autonomy: "propose",
    priorities: {},
  });
}

vi.mock("../../src/settings/manager.js", () => ({
  TOPIC_SESSION_STATUS: { ACTIVE: "active" },
  getOrchestratorSettings: () => ({ ...mocked.state }),
  getOrchestrationSettings: () => undefined,
  hasScopeSettings: (scopeKey: string) =>
    scopeKey.endsWith(":77") && typeof mocked.state.chatId === "number",
  setOrchestratorSettings: vi.fn(async (partial: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(partial)) {
      if (value === undefined) {
        delete mocked.state[key];
      } else {
        mocked.state[key] = value;
      }
    }
  }),
  setOrchestratorPriority: vi.fn(),
  setCurrentAgent: vi.fn(),
  setCurrentModel: vi.fn(),
  setCurrentProject: vi.fn(),
  getDevopsSettings: () => ({}),
  getTranscribeSettings: () => ({}),
  getScheduledTaskTopics: () => [],
  findTopicSessionBindingByScopeKey: (scopeKey: string) =>
    scopeKey.endsWith(":77") && typeof mocked.state.chatId === "number" ? { scopeKey } : undefined,
}));

vi.mock("../../src/server/client-scope.js", () => ({
  getClientForServer: vi.fn(async () => ({
    client: {
      session: {
        create: mocked.sessionCreate,
        prompt: mocked.prompt,
        instructions: { entry: { put: mocked.instructionPut } },
      },
    },
  })),
}));
vi.mock("../../src/server/registry.js", () => ({
  loadServerRegistry: vi.fn(async () => ({ getDefaultServer: () => ({ id: "local" }) })),
}));
vi.mock("../../src/topic/manager.js", () => ({
  registerTopicSessionBinding: mocked.registerBinding,
}));
vi.mock("../../src/session/manager.js", () => ({ setCurrentSession: vi.fn() }));
vi.mock("../../src/project/manager.js", () => ({
  createProjectInfoFromWorktree: (worktree: string) => ({ id: "prj", worktree, name: "p" }),
}));
vi.mock("../../src/agent/manager.js", () => ({
  getStoredAgent: () => "build",
  resolveProjectAgent: async () => "build",
}));
vi.mock("../../src/model/manager.js", () => ({
  getStoredModel: () => ({
    providerID: "cliproxy",
    modelID: "claude-sonnet-5-5",
    variant: "default",
  }),
}));
vi.mock("../../src/opencode/session/selection.js", () => ({
  applySessionSelection: mocked.applySelection,
}));
vi.mock("../../src/bot/handlers/prompt.js", () => ({
  activatePromptResponseMode: vi.fn(),
  getDefaultPromptResponseMode: () => "text_only",
}));
vi.mock("../../src/bot/commands/quotas.js", () => ({ getCliproxyClient: () => null }));
vi.mock("../../src/utils/safe-background-task.js", () => ({
  safeBackgroundTask: ({
    task,
    onError,
  }: {
    task: () => Promise<unknown>;
    onError?: (error: unknown) => void;
  }) => {
    void Promise.resolve().then(task).catch(onError);
  },
}));

import { summaryAggregator } from "../../src/summary/aggregator.js";
import {
  OrchestratorManager,
  type OrchestratorDataSources,
} from "../../src/orchestrator/manager.js";

const emptyUsage = {
  since: 0,
  until: 0,
  rows: [],
  totals: {
    messages: 0,
    input: 0,
    output: 0,
    reasoning: 0,
    cacheRead: 0,
    cacheWrite: 0,
    quotaErrors: 0,
    total: 0,
  },
  byModel: [],
  byProject: [],
  quotaHits: [],
};

function makeApi() {
  return {
    createForumTopic: vi.fn().mockResolvedValue({ message_thread_id: 77 }),
    sendMessage: vi.fn().mockResolvedValue({ message_id: 500 }),
    editMessageText: vi.fn().mockResolvedValue(true),
    pinChatMessage: vi.fn().mockResolvedValue(true),
  };
}

function makeSources(overrides: Partial<OrchestratorDataSources> = {}): OrchestratorDataSources {
  return {
    readUsage: () => emptyUsage as never,
    loadProviderQuotas: async () => null,
    loadDevopsStatus: async () => null,
    ...overrides,
  };
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("OrchestratorManager", () => {
  beforeEach(() => {
    setRuntimeLocale("en");
    resetState();
    vi.clearAllMocks();
    vi.spyOn(summaryAggregator, "setSession").mockImplementation(mocked.setSession);
    mocked.sessionCreate.mockResolvedValue({ id: "ses_orch" });
    mocked.instructionPut.mockResolvedValue(undefined);
    mocked.prompt.mockResolvedValue(undefined);
    mocked.applySelection.mockResolvedValue(undefined);
    return () => resetRuntimeLocale();
  });

  function makeManager(sources = makeSources()) {
    const api = makeApi();
    const ensureEventSubscription = vi.fn().mockResolvedValue(undefined);
    const manager = new OrchestratorManager(api as never, -1001, {
      ensureEventSubscription,
      sources,
      now: () => 1_000_000,
    });
    return { api, manager, ensureEventSubscription };
  }

  it("creates the topic once and reuses the stored thread id", async () => {
    const { api, manager } = makeManager();
    const [a, b] = await Promise.all([manager.ensureTopic(), manager.ensureTopic()]);
    expect(a).toBe(77);
    expect(b).toBe(77);
    expect(api.createForumTopic).toHaveBeenCalledTimes(1);
    expect(mocked.state.threadId).toBe(77);
    expect(await manager.ensureTopic()).toBe(77);
    expect(api.createForumTopic).toHaveBeenCalledTimes(1);
  });

  it("creates and binds the session once with its own instruction key", async () => {
    const { api, manager, ensureEventSubscription } = makeManager();
    const first = await manager.ensureSession();
    const second = await manager.ensureSession();
    expect(first).toEqual({ sessionId: "ses_orch", serverId: "local" });
    expect(second).toEqual(first);
    expect(mocked.sessionCreate).toHaveBeenCalledTimes(1);
    expect(mocked.registerBinding).toHaveBeenCalledTimes(1);
    expect(mocked.registerBinding.mock.calls[0][0]).toMatchObject({
      sessionId: "ses_orch",
      threadId: 77,
      chatId: -1001,
    });
    expect(mocked.instructionPut.mock.calls[0][0].key).toBe("telegram-bot.orchestrator");
    expect(ensureEventSubscription).toHaveBeenCalledTimes(1);
    expect(mocked.setSession).toHaveBeenCalledWith({ serverId: "local", sessionId: "ses_orch" });
    expect(mocked.state.sessionId).toBe("ses_orch");
    expect(api.sendMessage).toHaveBeenCalledWith(
      -1001,
      expect.stringContaining("Orchestrator"),
      expect.objectContaining({
        message_thread_id: 77,
        reply_markup: expect.anything(),
      }),
    );
    expect(mocked.sessionCreate).toHaveBeenCalledOnce();
  });

  it("returns null when session creation fails", async () => {
    mocked.sessionCreate.mockRejectedValue(new Error("down"));
    const { manager } = makeManager();
    expect(await manager.ensureSession()).toBeNull();
  });

  it("manual mode: a timer tick updates the card but does not prompt", async () => {
    const { api, manager } = makeManager();
    await manager.tick("timer");
    await flush();
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    expect(api.pinChatMessage).toHaveBeenCalledTimes(1);
    expect(mocked.state.pinnedMessageId).toBe(500);
    expect(mocked.prompt).not.toHaveBeenCalled();
    expect(manager.getLastDigest()).not.toBeNull();
  });

  it("a second tick edits the pinned card instead of sending a new one", async () => {
    const { api, manager } = makeManager();
    await manager.tick("timer");
    await manager.tick("timer");
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    expect(api.editMessageText).toHaveBeenCalledTimes(1);
  });

  it("a manual tick always prompts the session", async () => {
    const { manager } = makeManager();
    await manager.tick("manual");
    await flush();
    expect(mocked.prompt).toHaveBeenCalledTimes(1);
    expect(mocked.prompt.mock.calls[0][0].text).toContain("[DIGEST] mode=manual autonomy=propose");
  });

  it("auto mode prompts on a changed signature and stays quiet when unchanged", async () => {
    mocked.state.mode = "auto";
    const { manager } = makeManager();
    await manager.tick("timer");
    await flush();
    expect(mocked.prompt).toHaveBeenCalledTimes(1);

    await manager.tick("timer");
    await flush();
    expect(mocked.prompt).toHaveBeenCalledTimes(1);
  });

  it("survives failing optional data sources", async () => {
    const { manager } = makeManager(
      makeSources({
        loadProviderQuotas: async () => {
          throw new Error("cliproxy down");
        },
        loadDevopsStatus: async () => {
          throw new Error("cli missing");
        },
      }),
    );
    await manager.tick("timer");
    expect(manager.getLastDigest()).not.toBeNull();
  });

  it("skips the tick when usage cannot be read", async () => {
    const { api, manager } = makeManager(
      makeSources({
        readUsage: () => {
          throw new Error("db locked");
        },
      }),
    );
    await manager.tick("manual");
    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(manager.getLastDigest()).toBeNull();
  });

  it("recovers the topic when the thread was deleted", async () => {
    mocked.state.threadId = 11;
    mocked.state.pinnedMessageId = undefined;
    const { api, manager } = makeManager();
    api.sendMessage
      .mockRejectedValueOnce(new Error("Bad Request: message thread not found"))
      .mockResolvedValue({ message_id: 600 });
    await manager.tick("timer");
    expect(api.createForumTopic).toHaveBeenCalledTimes(1);
    expect(mocked.state.threadId).toBe(77);
    expect(mocked.state.pinnedMessageId).toBe(600);
  });
});
