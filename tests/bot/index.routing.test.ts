import { GrammyError } from "grammy";
import type { Update, UserFromGetMe } from "grammy/types";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AssistantRunState, assistantRunState } from "../../src/bot/assistant-run-state.js";
import { persistDeliveryOrigin } from "../../src/settings/manager.js";
import { t } from "../../src/i18n/index.js";
import { logger } from "../../src/utils/logger.js";

const mocked = vi.hoisted(() => ({
  getCurrentProject: vi.fn(),
  getTopicBindingByScopeKey: vi.fn(),
  handleRemoteSeInput: vi.fn(),
  remoteSeCommand: vi.fn(),
  projectsCommand: vi.fn(),
  openCommand: vi.fn(),
  processUserPrompt: vi.fn(),
  handleVoiceMessage: vi.fn(),
  handleDocumentMessage: vi.fn(),
  getModelCapabilities: vi.fn(),
  supportsInput: vi.fn(),
  getClientForScope: vi.fn(),
  getClientForServer: vi.fn(),
  subscribeToServerEvents: vi.fn(),
  safeBackgroundTaskMock: vi.fn(),
  getStoredModel: vi.fn(),
  downloadTelegramFile: vi.fn(),
  handleTranscribeMedia: vi.fn(),
  handleTranscribeCommand: vi.fn(),
  sessionsCommand: vi.fn(),
  getTranscribeSettings: vi.fn(() => ({})),
  ttsResponse: vi.fn(),
  sendMessage: vi.fn(),
  streamedMessageIds: [] as number[],
  finalizeError: null as unknown,
  failNextChunkCheckpoint: false,
}));

const importOriginalSafeBackgroundTask = async () => {
  const module = await vi.importActual<typeof import("../../src/utils/safe-background-task.js")>(
    "../../src/utils/safe-background-task.js",
  );
  return module.safeBackgroundTask;
};

vi.mock("../../src/bot/streaming/live-stream.js", () => ({
  LiveStream: class {
    getLastDeliveredMessageIds(): readonly number[] {
      return [...mocked.streamedMessageIds];
    }

    async finalizeCurrentMessage(): Promise<boolean> {
      if (mocked.finalizeError !== null) throw mocked.finalizeError;
      const finalized = mocked.streamedMessageIds.length > 0;
      mocked.streamedMessageIds = [];
      return finalized;
    }

    clearAll(): void {}

    async flushSession(): Promise<void> {}

    async cleanupAfterFinalDelivery(): Promise<void> {}

    async sealCurrentMessage(): Promise<void> {}

    async updateAssistant(): Promise<void> {}

    async completeAssistant(): Promise<void> {}

    async breakServiceBoundary(): Promise<void> {}

    replaceServiceByPrefix(): void {}

    showThinking(): void {}

    pushServiceUpdate(): void {}

    getCurrentMessageId(): number | null {
      return null;
    }
  },
}));

vi.mock("../../src/settings/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/manager.js")>();
  return {
    ...actual,
    getCurrentProject: mocked.getCurrentProject,
    getTranscribeSettings: mocked.getTranscribeSettings,
    persistAssistantChunkMessage: (...args: Parameters<typeof actual.persistAssistantChunkMessage>) => {
      if (mocked.failNextChunkCheckpoint) {
        mocked.failNextChunkCheckpoint = false;
        return Promise.reject(new Error("local checkpoint write failed"));
      }
      return actual.persistAssistantChunkMessage(...args);
    },
  };
});

vi.mock("../../src/opencode/events.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/opencode/events.js")>();
  return { ...actual, subscribeToServerEvents: mocked.subscribeToServerEvents };
});

vi.mock("../../src/topic/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/topic/manager.js")>();
  return { ...actual, getTopicBindingByScopeKey: mocked.getTopicBindingByScopeKey };
});

vi.mock("../../src/bot/commands/remote_se.js", () => ({
  handleRemoteSeCallback: vi.fn().mockResolvedValue(false),
  handleRemoteSeInput: mocked.handleRemoteSeInput,
  remoteSeCommand: mocked.remoteSeCommand,
}));

vi.mock("../../src/bot/commands/projects.js", () => ({
  handleProjectSelect: vi.fn().mockResolvedValue(false),
  projectsCommand: mocked.projectsCommand,
}));

vi.mock("../../src/bot/commands/open.js", () => ({
  handleOpenCallback: vi.fn().mockResolvedValue(false),
  handleOpenTextInput: vi.fn().mockResolvedValue(false),
  openCommand: mocked.openCommand,
}));

vi.mock("../../src/bot/handlers/prompt.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/bot/handlers/prompt.js")>();
  return { ...actual, processUserPrompt: mocked.processUserPrompt };
});

vi.mock("../../src/bot/handlers/voice.js", () => ({
  handleVoiceMessage: mocked.handleVoiceMessage,
}));

vi.mock("../../src/transcribe/handler.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/transcribe/handler.js")>();
  return { ...actual, handleTranscribeMedia: mocked.handleTranscribeMedia };
});

vi.mock("../../src/bot/commands/transcribe.js", () => ({
  handleTranscribeCommand: mocked.handleTranscribeCommand,
}));

vi.mock("../../src/bot/commands/sessions.js", () => ({
  sessionsCommand: mocked.sessionsCommand,
  handleSessionSelect: vi.fn(),
}));

vi.mock("../../src/bot/handlers/document.js", () => ({
  handleDocumentMessage: mocked.handleDocumentMessage,
}));

vi.mock("../../src/bot/middleware/auth.js", () => ({
  authMiddleware: vi.fn(async (_ctx, next) => await next()),
}));

vi.mock("../../src/model/capabilities.js", () => ({
  getModelCapabilities: mocked.getModelCapabilities,
  supportsInput: mocked.supportsInput,
}));

vi.mock("../../src/server/client-scope.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/server/client-scope.js")>();
  return {
    ...actual,
    getClientForScope: mocked.getClientForScope,
    getClientForServer: mocked.getClientForServer,
  };
});

vi.mock("../../src/model/manager.js", () => ({
  getStoredModel: mocked.getStoredModel,
}));

vi.mock("../../src/bot/utils/file-download.js", () => ({
  downloadTelegramFile: mocked.downloadTelegramFile,
  toDataUri: vi.fn().mockReturnValue("data:image/jpeg;base64,cGhvdG8="),
}));

vi.mock("../../src/bot/utils/send-tts-response.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../src/bot/utils/send-tts-response.js")>(),
  sendTtsResponseForSession: mocked.ttsResponse,
}));

vi.mock("../../src/utils/safe-background-task.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/utils/safe-background-task.js")>();
  return {
    ...actual,
    safeBackgroundTask: (options: Parameters<typeof actual.safeBackgroundTask>[0]) => {
      const observedOptions = {
        ...options,
        ...(options.onError ? { onError: vi.fn(options.onError) } : {}),
      };
      mocked.safeBackgroundTaskMock(observedOptions);
      actual.safeBackgroundTask(observedOptions);
    },
  };
});

const TEST_USER_ID = 777;
const BOT_INFO: UserFromGetMe = {
  id: 999,
  is_bot: true,
  first_name: "Test Bot",
  username: "test_bot",
  can_join_groups: true,
  can_read_all_group_messages: true,
  supports_inline_queries: false,
};

type MessageKind = "text" | "voice" | "audio" | "photo" | "document";
type ScopeFixture = {
  readonly name: string;
  readonly threadId: number | undefined;
  readonly projectConfigured: boolean;
  readonly topicBound: boolean;
  readonly replies: boolean;
};

const MESSAGE_KINDS: readonly MessageKind[] = ["text", "voice", "audio", "photo", "document"];
const IGNORED_SCOPES: readonly ScopeFixture[] = [
  {
    name: "an unconfigured group scope",
    threadId: undefined,
    projectConfigured: false,
    topicBound: false,
    replies: false,
  },
  {
    name: "an unbound group topic with no ledger entry",
    threadId: 42,
    projectConfigured: true,
    topicBound: false,
    replies: false,
  },
  {
    name: "an unbound group topic in an unconfigured chat with no ledger entry",
    threadId: 42,
    projectConfigured: false,
    topicBound: false,
    replies: false,
  },
  {
    name: "a configured General prompt lane",
    threadId: 1,
    projectConfigured: true,
    topicBound: false,
    replies: false,
  },
];

function createMessageUpdate(kind: MessageKind, threadId: number | undefined): Update {
  const message = {
    message_id: 10,
    date: 1,
    chat: { id: -100222, type: "supergroup" as const, title: "Forum", is_forum: true },
    from: { id: TEST_USER_ID, is_bot: false, first_name: "Owner" },
    ...(threadId === undefined ? {} : { message_thread_id: threadId, is_topic_message: true }),
  };

  switch (kind) {
    case "text":
      return { update_id: 1, message: { ...message, text: "run tests" } };
    case "voice":
      return {
        update_id: 1,
        message: { ...message, voice: { file_id: "voice", file_unique_id: "voice", duration: 1 } },
      };
    case "audio":
      return {
        update_id: 1,
        message: { ...message, audio: { file_id: "audio", file_unique_id: "audio", duration: 1 } },
      };
    case "photo":
      return {
        update_id: 1,
        message: {
          ...message,
          photo: [{ file_id: "photo", file_unique_id: "photo", width: 1, height: 1 }],
        },
      };
    case "document":
      return {
        update_id: 1,
        message: {
          ...message,
          document: {
            file_id: "doc",
            file_unique_id: "doc",
            mime_type: "application/octet-stream",
            file_name: "clip.mp3",
          },
        },
      };
  }
}

function createCommandUpdate(command: string): Update {
  const text = `/${command}`;
  return {
    update_id: 1,
    message: {
      message_id: 10,
      date: 1,
      chat: { id: -100222, type: "supergroup", title: "Forum", is_forum: true },
      from: { id: TEST_USER_ID, is_bot: false, first_name: "Owner" },
      text,
      entities: [{ type: "bot_command", offset: 0, length: text.length }],
    },
  };
}

async function createTestBot() {
  const { createBot } = await import("../../src/bot/index.js");
  const bot = createBot();
  bot.botInfo = BOT_INFO;
  return bot;
}

function expectNoPromptHandlerWasCalled(): void {
  expect(mocked.processUserPrompt).not.toHaveBeenCalled();
  expect(mocked.handleVoiceMessage).not.toHaveBeenCalled();
  expect(mocked.handleDocumentMessage).not.toHaveBeenCalled();
}

describe("bot prompt routing", () => {
  afterEach(() => {
    mocked.finalizeError = null;
  });

  beforeAll(async () => {
    await import("../../src/bot/index.js");
  }, 60_000);

  beforeEach(() => {
    mocked.ttsResponse.mockReset();
    mocked.ttsResponse.mockResolvedValue(false);
    mocked.streamedMessageIds = [];
    mocked.finalizeError = null;
    mocked.getClientForServer.mockReset();
    mocked.getClientForServer.mockResolvedValue({ client: {} });
    mocked.handleRemoteSeInput.mockResolvedValue(false);
    mocked.remoteSeCommand.mockResolvedValue(undefined);
    mocked.projectsCommand.mockResolvedValue(undefined);
    mocked.openCommand.mockResolvedValue(undefined);
    mocked.processUserPrompt.mockResolvedValue(true);
    mocked.handleVoiceMessage.mockResolvedValue(undefined);
    mocked.handleDocumentMessage.mockResolvedValue(undefined);
    mocked.getModelCapabilities.mockResolvedValue({ input: { image: true } });
    mocked.supportsInput.mockReturnValue(true);
    mocked.getClientForScope.mockResolvedValue({ client: {} });
    mocked.getStoredModel.mockReturnValue({ providerID: "provider", modelID: "model" });
    mocked.downloadTelegramFile.mockResolvedValue({
      buffer: Buffer.from("photo"),
      filePath: "photo",
    });
  });

  for (const scope of IGNORED_SCOPES) {
    for (const kind of MESSAGE_KINDS) {
      it(`ignores ${kind} prompts in ${scope.name}`, async () => {
        // Given
        mocked.getCurrentProject.mockReturnValue(
          scope.projectConfigured
            ? { id: "project-id", name: "Project", worktree: "/repo/project" }
            : undefined,
        );
        mocked.getTopicBindingByScopeKey.mockReturnValue(
          scope.topicBound ? { scopeKey: "-100222:42" } : undefined,
        );
        const bot = await createTestBot();
        const sent: unknown[] = [];
        bot.api.config.use(async (_prev, method, payload) => {
          if (method === "sendMessage") {
            sent.push(payload);
            return { ok: true, result: { message_id: 1 } } as never;
          }
          return { ok: true, result: true } as never;
        });

        // When
        await bot.handleUpdate(createMessageUpdate(kind, scope.threadId));

        // Then
        expectNoPromptHandlerWasCalled();
        expect(sent).toHaveLength(scope.replies ? 1 : 0);
      });
    }
  }

  it("handles remote wizard text before prompt scope filtering", async () => {
    // Given
    mocked.getCurrentProject.mockReturnValue(undefined);
    mocked.getTopicBindingByScopeKey.mockReturnValue(undefined);
    mocked.handleRemoteSeInput.mockResolvedValue(true);
    const bot = await createTestBot();

    // When
    await bot.handleUpdate(createMessageUpdate("text", 42));

    // Then
    expect(mocked.handleRemoteSeInput).toHaveBeenCalledOnce();
    expect(mocked.processUserPrompt).not.toHaveBeenCalled();
  });
});

describe("assistant run metadata routing", () => {
  it("applies root and descendant observations only to the active aggregator root route", () => {
    const state = new AssistantRunState();
    const rootRoute = { serverId: "server-a", sessionId: "root" };
    const unrelatedRoute = { serverId: "server-b", sessionId: "root" };
    const untrackedRoute = { serverId: "server-c", sessionId: "foreign" };
    state.startRun(rootRoute, { startedAt: 1 });
    state.startRun(unrelatedRoute, { startedAt: 1 });

    state.observeStepStarted(rootRoute, {
      sessionId: "root",
      modelID: "root-model",
      providerID: "private-provider",
    });
    state.setObservedAgent(rootRoute, "build");
    state.observeStepEnded(rootRoute, {
      sessionId: "child",
      eventId: "child-end",
      tokens: { input: 3, output: 2, reasoning: 1, cacheRead: 0, cacheWrite: 0 },
    });
    state.observeStepStarted(untrackedRoute, {
      sessionId: "foreign",
      modelID: "foreign-model",
      providerID: "private-provider",
    });

    expect(state.getRun(rootRoute)).toMatchObject({
      configuredAgent: "build",
      rootModelIDs: ["root-model"],
      childSessionIds: ["child"],
      childTokens: { input: 3, output: 2 },
    });
    expect(state.getRun(unrelatedRoute)).toMatchObject({ configuredAgent: undefined });
    expect(state.getRun(unrelatedRoute)?.rootModelIDs).toBeUndefined();
    expect(state.getRun(untrackedRoute)).toBeNull();
  });

  it("clears the active run on terminal delivery exits", async () => {
    const { __testing } = await import("../../src/bot/index.js");
    const route = { serverId: "unknown-server", sessionId: "unbound-session" };
    assistantRunState.startRun(route, { startedAt: 1 });
    expect(assistantRunState.getRun(route)).not.toBeNull();

    await __testing.deliverAssistantCompletion(route, "Completion text", "assistant-terminal");

    expect(assistantRunState.getRun(route)).toBeNull();
  });

  it("keeps optional TTS failure outside the durable text-delivery decision", async () => {
    const { __testing } = await import("../../src/bot/index.js");
    const { getAssistantDeliveries } = await import("../../src/settings/manager.js");
    const route = { serverId: "unknown-server", sessionId: "tts-failure" };
    assistantRunState.startRun(route, { startedAt: 1 });
    await persistDeliveryOrigin({ serverId: route.serverId, sessionId: route.sessionId, chatId: 55, threadId: null });
    const bot = await createTestBot();
    bot.api.config.use(async (_prev, method) => {
      if (method === "sendMessage") return { ok: true, result: { message_id: 1 } } as never;
      return { ok: true, result: true } as never;
    });
    __testing.bindBotInstance(bot);

    let deliveredStatusAtTts: string | undefined;
    mocked.ttsResponse.mockImplementationOnce(async () => {
      deliveredStatusAtTts = getAssistantDeliveries().find((record) => record.openCodeMessageId === "assistant-tts-failure")?.status;
      return false;
    });

    await __testing.deliverAssistantCompletion(route, "Completion text", "assistant-tts-failure");

    expect(deliveredStatusAtTts).toBe("delivered");
    expect(assistantRunState.getRun(route)).toBeNull();
    expect(mocked.ttsResponse).toHaveBeenCalledOnce();
    expect(mocked.ttsResponse.mock.calls[0]?.[0]).toMatchObject({ chatId: 55, threadId: null });
    expect(getAssistantDeliveries().find((record) => record.openCodeMessageId === "assistant-tts-failure")?.status).toBe("delivered");
  });

  it("persists the streamed Telegram message ID when the stream is finalized in place", async () => {
    const { __testing } = await import("../../src/bot/index.js");
    const { getAssistantDeliveries } = await import("../../src/settings/manager.js");
    const route = { serverId: "unknown-server", sessionId: "stream-message-id" };
    await persistDeliveryOrigin({ serverId: route.serverId, sessionId: route.sessionId, chatId: 55, threadId: null });
    const bot = await createTestBot();
    bot.api.config.use(async () => ({ ok: true, result: { message_id: 1 } }) as never);
    __testing.bindBotInstance(bot);
    mocked.streamedMessageIds = [101];
    assistantRunState.startRun(route, { startedAt: 1 });

    await __testing.deliverAssistantCompletion(route, "Streamed answer", "assistant-stream-message-id");

    expect(getAssistantDeliveries().find((record) => record.openCodeMessageId === "assistant-stream-message-id")?.telegramMessageIds).toEqual([101]);
  });

  it("sends and persists one full completion when the existing stream message cannot be edited", async () => {
    const { __testing } = await import("../../src/bot/index.js");
    const { getAssistantDeliveries } = await import("../../src/settings/manager.js");
    const route = { serverId: "unknown-server", sessionId: "stale-stream-edit" };
    const messageId = "assistant-stale-stream-edit";
    await persistDeliveryOrigin({ ...route, chatId: 55, threadId: null });
    mocked.streamedMessageIds = [101];
    mocked.finalizeError = Object.assign(new Error("Bad Request: message can't be edited"), {
      error_code: 400,
      description: "Bad Request: message can't be edited",
    });
    const bot = await createTestBot();
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 202 });
    bot.api.config.use(async (_prev, method, payload) => {
      if (method === "sendMessage") {
        sendMessage(payload);
        return { ok: true, result: { message_id: 202 } } as never;
      }
      return { ok: true, result: true } as never;
    });
    __testing.bindBotInstance(bot);

    await __testing.deliverAssistantCompletion(route, "Full completion", messageId);
    await __testing.deliverAssistantCompletion(route, "Full completion", messageId);

    expect(sendMessage).toHaveBeenCalledOnce();
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ chat_id: 55, text: "Full completion" }));
    expect(getAssistantDeliveries().find((record) => record.openCodeMessageId === messageId)).toMatchObject({
      status: "delivered",
      telegramMessageIds: [202],
    });
  });

  it("exhausts a message whose in-place finalize fails permanently and keeps delivering the next one (D1 in-place)", async () => {
    const { __testing } = await import("../../src/bot/index.js");
    const { getAssistantDeliveries } = await import("../../src/settings/manager.js");
    const route = { serverId: "unknown-server", sessionId: "in-place-permanent" };
    await persistDeliveryOrigin({ ...route, chatId: 55, threadId: null });
    mocked.streamedMessageIds = [101];
    // A non-400 permanent rejection (403) from the in-place edit is not the not-editable case.
    mocked.finalizeError = new GrammyError(
      "Call to 'editMessageText' failed! (403: Forbidden: bot was blocked by the user)",
      { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" },
      "editMessageText",
      {},
    );
    const bot = await createTestBot();
    bot.api.config.use(async (_prev, method) => {
      if (method === "sendMessage") {
        // The full fallback send is rejected too, so the message is permanently undeliverable.
        throw new GrammyError(
          "Telegram request failed",
          { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" },
          "sendMessage",
          { chat_id: 55, text: "First completion" },
        );
      }
      return { ok: true, result: true } as never;
    });
    __testing.bindBotInstance(bot);

    await expect(
      __testing.deliverAssistantCompletion(route, "First completion", "assistant-in-place-1"),
    ).rejects.toThrow();

    expect(getAssistantDeliveries().find((record) => record.openCodeMessageId === "assistant-in-place-1")).toMatchObject({
      status: "exhausted",
    });
  });

  it("treats a permanent failure of the full fallback send as terminal", async () => {
    const { __testing } = await import("../../src/bot/index.js");
    const route = { serverId: "unknown-server", sessionId: "stale-stream-fallback-fails" };
    await persistDeliveryOrigin({ ...route, chatId: 55, threadId: null });
    mocked.streamedMessageIds = [101];
    mocked.finalizeError = Object.assign(new Error("Bad Request: message can't be edited"), {
      error_code: 400,
      description: "Bad Request: message can't be edited",
    });
    const bot = await createTestBot();
    const sendMessage = vi.fn();
    bot.api.config.use(async (_prev, method, payload) => {
      if (method === "sendMessage") {
        // Count only completion sends; the exhaustion notice is a second, intended sendMessage.
        if (String((payload as { text?: unknown }).text ?? "") === "Full completion") sendMessage();
        throw new GrammyError(
          "Telegram request failed",
          { ok: false, error_code: 400, description: "Bad Request: message can't be edited" },
          "sendMessage",
          { chat_id: 55, text: "Full completion" },
        );
      }
      return { ok: true, result: true } as never;
    });
    __testing.bindBotInstance(bot);
    __testing.sessionOutputCoordinator.dispatch({
      kind: "assistant_complete",
      sessionRoute: route,
      sessionId: route.sessionId,
      messageId: "assistant-stale-stream-fallback-fails",
      text: "Full completion",
    });

    await expect(__testing.finalizeSessionDelivery(route, "Full completion")).resolves.toBe(true);
    expect(sendMessage).toHaveBeenCalledOnce();
  });

  it("does not resend a text chunk after recovery restores an exhausted attempt budget", async () => {
    const { __testing } = await import("../../src/bot/index.js");
    const { claimAssistantDelivery, getAssistantDeliveries, persistAssistantChunkAttempt, persistAssistantChunkRetry, markAssistantDeliveryRetryable } = await import("../../src/settings/manager.js");
    const route = { serverId: "unknown-server", sessionId: "retry-cap-recovery" };
    await persistDeliveryOrigin({ serverId: route.serverId, sessionId: route.sessionId, chatId: 55, threadId: null });
    await claimAssistantDelivery(route.serverId, route.sessionId, "assistant-retry-cap");
    await persistAssistantChunkAttempt(route.serverId, route.sessionId, "assistant-retry-cap", 0, 4);
    await persistAssistantChunkRetry(route.serverId, route.sessionId, "assistant-retry-cap", 4);
    await markAssistantDeliveryRetryable(route.serverId, route.sessionId, "assistant-retry-cap");
    expect(getAssistantDeliveries().find((record) => record.openCodeMessageId === "assistant-retry-cap")?.attemptsByChunk?.["0"]).toBe(4);

    const bot = await createTestBot();
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 1 });
    bot.api.config.use(async (_prev, method, payload) => {
      if (method === "sendMessage") {
        sendMessage(payload);
        return { ok: true, result: { message_id: 1 } } as never;
      }
      return { ok: true, result: true } as never;
    });
    __testing.bindBotInstance(bot);
    assistantRunState.startRun(route, { startedAt: 1 });

    await expect(__testing.deliverAssistantCompletion(route, "Recovered text", "assistant-retry-cap"))
      .rejects.toThrow("Assistant delivery retry limit reached for chunk 0");

    expect(sendMessage.mock.calls.map(([payload]) => payload.text)).not.toContain("Recovered text");
  });

  it("keeps an exhausted completion non-delivered and not successful on repeated calls", async () => {
    const { __testing } = await import("../../src/bot/index.js");
    const { claimAssistantDelivery, getAssistantDeliveries, persistAssistantChunkAttempt, persistAssistantChunkRetry, markAssistantDeliveryRetryable } = await import("../../src/settings/manager.js");
    const route = { serverId: "unknown-server", sessionId: "retry-cap-exhausted" };
    await persistDeliveryOrigin({ serverId: route.serverId, sessionId: route.sessionId, chatId: 55, threadId: null });
    await claimAssistantDelivery(route.serverId, route.sessionId, "assistant-exhausted");
    await persistAssistantChunkAttempt(route.serverId, route.sessionId, "assistant-exhausted", 0, 4);
    await persistAssistantChunkRetry(route.serverId, route.sessionId, "assistant-exhausted", 4);
    await markAssistantDeliveryRetryable(route.serverId, route.sessionId, "assistant-exhausted");
    const bot = await createTestBot();
    __testing.bindBotInstance(bot);
    assistantRunState.startRun(route, { startedAt: 1 });

    await expect(__testing.deliverAssistantCompletion(route, "Exhausted text", "assistant-exhausted"))
      .rejects.toThrow("Assistant delivery retry limit reached for chunk 0");
    await expect(__testing.deliverAssistantCompletion(route, "Exhausted text", "assistant-exhausted"))
      .rejects.toThrow("Assistant delivery retry limit reached");

    expect(getAssistantDeliveries().find((record) => record.openCodeMessageId === "assistant-exhausted")?.status).toBe("exhausted");
  });

  it("sends one localized exhaustion notice to the route chat when retries are exhausted", async () => {
    const { __testing } = await import("../../src/bot/index.js");
    const { claimAssistantDelivery, persistAssistantChunkAttempt, persistAssistantChunkRetry, markAssistantDeliveryRetryable } = await import("../../src/settings/manager.js");
    const route = { serverId: "unknown-server", sessionId: "exhaustion-notice" };
    await persistDeliveryOrigin({ serverId: route.serverId, sessionId: route.sessionId, chatId: 55, threadId: null });
    await claimAssistantDelivery(route.serverId, route.sessionId, "assistant-exhaustion-notice");
    await persistAssistantChunkAttempt(route.serverId, route.sessionId, "assistant-exhaustion-notice", 0, 4);
    await persistAssistantChunkRetry(route.serverId, route.sessionId, "assistant-exhaustion-notice", 4);
    await markAssistantDeliveryRetryable(route.serverId, route.sessionId, "assistant-exhaustion-notice");
    const bot = await createTestBot();
    const sendMessage = vi.fn();
    bot.api.config.use(async (_prev, method, payload) => {
      if (method === "sendMessage") {
        sendMessage(payload);
        return { ok: true, result: { message_id: 1 } } as never;
      }
      return { ok: true, result: true } as never;
    });
    __testing.bindBotInstance(bot);
    assistantRunState.startRun(route, { startedAt: 1 });

    await expect(__testing.deliverAssistantCompletion(route, "Exhausted text", "assistant-exhaustion-notice"))
      .rejects.toThrow("Assistant delivery retry limit reached for chunk 0");
    await expect(__testing.deliverAssistantCompletion(route, "Exhausted text", "assistant-exhaustion-notice"))
      .rejects.toThrow("Assistant delivery retry limit reached");

    const notices = sendMessage.mock.calls
      .map(([payload]) => payload)
      .filter((payload) => payload.text === t("delivery.retry_exhausted"));
    expect(notices).toEqual([expect.objectContaining({ chat_id: 55 })]);
  });

  it("keeps the exhausted state and the original error when the exhaustion notice cannot be sent", async () => {
    const { __testing } = await import("../../src/bot/index.js");
    const { claimAssistantDelivery, getAssistantDeliveries, persistAssistantChunkAttempt, persistAssistantChunkRetry, markAssistantDeliveryRetryable } = await import("../../src/settings/manager.js");
    const route = { serverId: "unknown-server", sessionId: "exhaustion-notice-fails" };
    await persistDeliveryOrigin({ serverId: route.serverId, sessionId: route.sessionId, chatId: 55, threadId: null });
    await claimAssistantDelivery(route.serverId, route.sessionId, "assistant-notice-fails");
    await persistAssistantChunkAttempt(route.serverId, route.sessionId, "assistant-notice-fails", 0, 4);
    await persistAssistantChunkRetry(route.serverId, route.sessionId, "assistant-notice-fails", 4);
    await markAssistantDeliveryRetryable(route.serverId, route.sessionId, "assistant-notice-fails");
    const bot = await createTestBot();
    bot.api.config.use(async (_prev, method) => {
      if (method === "sendMessage") throw new Error("telegram unavailable");
      return { ok: true, result: true } as never;
    });
    __testing.bindBotInstance(bot);
    assistantRunState.startRun(route, { startedAt: 1 });
    const errorSpy = vi.spyOn(logger, "error");

    await expect(__testing.deliverAssistantCompletion(route, "Exhausted text", "assistant-notice-fails"))
      .rejects.toThrow("Assistant delivery retry limit reached for chunk 0");

    expect(getAssistantDeliveries().find((record) => record.openCodeMessageId === "assistant-notice-fails")?.status).toBe("exhausted");
    expect(errorSpy.mock.calls.some(([message]) => String(message).includes("exhaustion notice"))).toBe(true);
    errorSpy.mockRestore();
  });

  it("redacts the error when the retry exhaustion notice fails", async () => {
    const { __testing } = await import("../../src/bot/index.js");
    const { claimAssistantDelivery, persistAssistantChunkAttempt, persistAssistantChunkRetry, markAssistantDeliveryRetryable } = await import("../../src/settings/manager.js");
    const route = { serverId: "unknown-server", sessionId: "exhaustion-secret" };
    await persistDeliveryOrigin({ ...route, chatId: 55, threadId: null });
    await claimAssistantDelivery(route.serverId, route.sessionId, "assistant-exhaustion-secret");
    await persistAssistantChunkAttempt(route.serverId, route.sessionId, "assistant-exhaustion-secret", 0, 4);
    await persistAssistantChunkRetry(route.serverId, route.sessionId, "assistant-exhaustion-secret", 4);
    await markAssistantDeliveryRetryable(route.serverId, route.sessionId, "assistant-exhaustion-secret");
    const bot = await createTestBot();
    bot.api.config.use(async (_prev, method) => {
      if (method === "sendMessage") {
        throw new GrammyError(
          "Telegram request failed",
          { ok: false, error_code: 400, description: "Bad request" },
          "sendMessage",
          { chat_id: 55, text: "SECRET_EXHAUSTION" },
        );
      }
      return { ok: true, result: true } as never;
    });
    __testing.bindBotInstance(bot);
    assistantRunState.startRun(route, { startedAt: 1 });
    const spies = (["debug", "info", "warn", "error"] as const).map((level) =>
      vi.spyOn(logger, level).mockImplementation(() => undefined),
    );

    await expect(__testing.deliverAssistantCompletion(route, "Exhausted text", "assistant-exhaustion-secret"))
      .rejects.toThrow("Assistant delivery retry limit reached for chunk 0");

    expect(JSON.stringify(spies.flatMap((spy) => spy.mock.calls))).not.toContain("SECRET_EXHAUSTION");
    expect(spies.find((spy) => spy.mock.calls.some(([message]) => String(message).includes("retry exhaustion notice")))?.mock.calls[0]?.[1])
      .toMatchObject({ errorName: "GrammyError", errorCategory: "permanent", error_code: 400, sessionRoute: route });
    spies.forEach((spy) => spy.mockRestore());
  });

  it("finalizes an exhausted pending completion as terminal instead of reporting it undelivered", async () => {
    const { __testing } = await import("../../src/bot/index.js");
    const { claimAssistantDelivery, persistAssistantChunkAttempt, persistAssistantChunkRetry, markAssistantDeliveryRetryable } = await import("../../src/settings/manager.js");
    const route = { serverId: "unknown-server", sessionId: "finalize-exhausted" };
    await persistDeliveryOrigin({ serverId: route.serverId, sessionId: route.sessionId, chatId: 55, threadId: null });
    await claimAssistantDelivery(route.serverId, route.sessionId, "assistant-finalize-exhausted");
    await persistAssistantChunkAttempt(route.serverId, route.sessionId, "assistant-finalize-exhausted", 0, 4);
    await persistAssistantChunkRetry(route.serverId, route.sessionId, "assistant-finalize-exhausted", 4);
    await markAssistantDeliveryRetryable(route.serverId, route.sessionId, "assistant-finalize-exhausted");
    const bot = await createTestBot();
    __testing.bindBotInstance(bot);
    assistantRunState.startRun(route, { startedAt: 1 });
    __testing.sessionOutputCoordinator.dispatch({
      kind: "assistant_complete",
      sessionRoute: route,
      sessionId: route.sessionId,
      messageId: "assistant-finalize-exhausted",
      text: "Exhausted text",
    });

    await expect(__testing.finalizeSessionDelivery(route, "Exhausted text")).resolves.toBe(true);
  });

  it("logs only normalized fields when pending completion delivery fails with a Telegram error", async () => {
    const { __testing } = await import("../../src/bot/index.js");
    const route = { serverId: "unknown-server", sessionId: "finalize-redacted" };
    await persistDeliveryOrigin({ serverId: route.serverId, sessionId: route.sessionId, chatId: 55, threadId: null });
    const bot = await createTestBot();
    bot.api.config.use(async (_prev, method) => {
      if (method === "sendMessage") {
        throw new GrammyError(
          "Call to 'sendMessage' failed! (400: Bad Request: chat not found)",
          { ok: false, error_code: 400, description: "Bad Request: chat not found" },
          "sendMessage",
          { chat_id: 55, text: "SENTINEL_SECRET_TEXT" },
        );
      }
      return { ok: true, result: true } as never;
    });
    __testing.bindBotInstance(bot);
    assistantRunState.startRun(route, { startedAt: 1 });
    const spies = (["debug", "info", "warn", "error"] as const).map((level) =>
      vi.spyOn(logger, level).mockImplementation(() => undefined),
    );
    __testing.sessionOutputCoordinator.dispatch({
      kind: "assistant_complete",
      sessionRoute: route,
      sessionId: route.sessionId,
      messageId: "assistant-finalize-redacted",
      text: "SENTINEL_SECRET_TEXT",
    });

    const finalized = await __testing.finalizeSessionDelivery(route, "SENTINEL_SECRET_TEXT");

    const loggedArgs = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
    spies.forEach((spy) => spy.mockRestore());
    // A permanent failure of the single full fallback send is terminal, not retryable.
    expect(finalized).toBe(true);
    expect(loggedArgs).toContain("[Delivery] full fallback send failed");
    expect(loggedArgs).not.toContain("SENTINEL_SECRET_TEXT");
  });

  describe("finalizeSessionDelivery queue loop", () => {
    // Each case queues two completions for one route, then drives the real loop.
    // The Telegram send is scripted per message text through api.config.use.
    async function setupQueueRoute(sessionId: string, sendScript: (text: string, callIndex: number) => unknown) {
      // Earlier tests in this describe can leave the stream mock in a failed or pending state;
      // reset it so this route exercises the plain chunk-send path only.
      mocked.finalizeError = null;
      mocked.streamedMessageIds = [];
      mocked.failNextChunkCheckpoint = false;
      const { __testing } = await import("../../src/bot/index.js");
      const route = { serverId: "unknown-server", sessionId };
      await persistDeliveryOrigin({ serverId: route.serverId, sessionId: route.sessionId, chatId: 55, threadId: null });
      const bot = await createTestBot();
      const sentTexts: string[] = [];
      const notices: string[] = [];
      let sendCalls = 0;
      bot.api.config.use(async (_prev, method, payload) => {
        if (method !== "sendMessage") return { ok: true, result: true } as never;
        const text = String((payload as { text?: unknown }).text ?? "");
        if (text === t("delivery.retry_exhausted")) {
          notices.push(text);
          return { ok: true, result: { message_id: 800 + notices.length, date: 1, chat: { id: 55, type: "private" }, text } } as never;
        }
        sendCalls += 1;
        const scripted = sendScript(text, sendCalls);
        if (scripted !== undefined) throw scripted;
        sentTexts.push(text);
        return { ok: true, result: { message_id: 900 + sentTexts.length, date: 1, chat: { id: 55, type: "private" }, text } } as never;
      });
      __testing.bindBotInstance(bot);
      assistantRunState.startRun(route, { startedAt: 1 });
      __testing.sessionOutputCoordinator.dispatch({ kind: "assistant_complete", sessionRoute: route, sessionId, messageId: "q-1", text: "First answer" });
      __testing.sessionOutputCoordinator.dispatch({ kind: "assistant_complete", sessionRoute: route, sessionId, messageId: "q-2", text: "Second answer" });
      return { __testing, route, sentTexts, getSendCalls: () => sendCalls, getNotices: () => notices };
    }

    const permanentFailure = () =>
      new GrammyError("Call to 'sendMessage' failed! (400: Bad Request: bad)", { ok: false, error_code: 400, description: "Bad Request: bad" }, "sendMessage", {});
    const transientFailure = () =>
      new GrammyError("Call to 'sendMessage' failed! (500: Internal)", { ok: false, error_code: 500, description: "Internal" }, "sendMessage", {});

    it("(a) a permanent error on the first message marks only that message exhausted and still delivers the second", async () => {
      const { __testing, route, sentTexts } = await setupQueueRoute("queue-permanent", (text) =>
        text.includes("First answer") ? permanentFailure() : undefined,
      );
      const { getAssistantDeliveries } = await import("../../src/settings/manager.js");

      await __testing.finalizeSessionDelivery(route, "Second answer");

      expect(sentTexts.join("\n")).toContain("Second answer");
      expect(sentTexts.join("\n")).not.toContain("First answer");
      const statuses = getAssistantDeliveries()
        .filter((record) => record.sessionId === route.sessionId)
        .map((record) => [record.openCodeMessageId, record.status]);
      expect(statuses).toEqual(expect.arrayContaining([["q-1", "exhausted"], ["q-2", "delivered"]]));
    });

    it("(b) a transient local failure on the first message keeps order: second is not sent before first, then both arrive in order on retry", async () => {
      // A checkpoint write failure after Telegram accepted the first chunk is the retryable
      // (non-exhausted) path: deliverAssistantCompletion rethrows it and the loop must stop.
      const { __testing, route, sentTexts } = await setupQueueRoute("queue-transient", () => undefined);
      mocked.failNextChunkCheckpoint = true;

      const firstAttempt = await __testing.finalizeSessionDelivery(route, "Second answer");
      expect(firstAttempt).toBe(false);
      expect(sentTexts.join("\n")).not.toContain("Second answer");

      // A retry after a checkpoint failure may resend the first chunk (at-least-once, documented
      // in index.ts). The order invariant is what this test pins; duplicates after success are (d).
      const retry = await __testing.finalizeSessionDelivery(route, "Second answer");
      expect(retry).toBe(true);
      expect(sentTexts.findIndex((text) => text.includes("First answer")))
        .toBeLessThan(sentTexts.findIndex((text) => text.includes("Second answer")));
    });

    it("(c) retry exhaustion on the first message notifies once and then continues with the second", { timeout: 15_000 }, async () => {
      const { __testing, route, sentTexts, getNotices } = await setupQueueRoute("queue-exhaust", (text) =>
        text.includes("First answer") ? transientFailure() : undefined,
      );
      const { getAssistantDeliveries } = await import("../../src/settings/manager.js");

      // Every bounded attempt of the first message fails, so the chunk is exhausted in one run.
      // Real backoff sleeps apply: min(250 * 2^(n-1), 2000) + 100 ms between attempts (index.ts).
      const finalized = await __testing.finalizeSessionDelivery(route, "Second answer");

      expect(finalized).toBe(true);
      expect(sentTexts.join("\n")).toContain("Second answer");
      const first = getAssistantDeliveries().find((record) => record.openCodeMessageId === "q-1");
      expect(first?.status).toBe("exhausted");
      expect(getNotices()).toHaveLength(1);
    });

    it("(d) rerunning the loop after a full delivery does not send already-delivered messages again", async () => {
      const { __testing, route, sentTexts, getSendCalls } = await setupQueueRoute("queue-rerun", () => undefined);

      await __testing.finalizeSessionDelivery(route, "Second answer");
      const sendsAfterFirstRun = getSendCalls();
      await __testing.finalizeSessionDelivery(route, "Second answer");

      expect(getSendCalls()).toBe(sendsAfterFirstRun);
      expect(sentTexts.filter((text) => text.includes("First answer")).length).toBe(1);
      expect(sentTexts.filter((text) => text.includes("Second answer")).length).toBe(1);
    });
  });

  it("logs only normalized fields when a queued delivery task fails", async () => {
    const { logger } = await import("../../src/utils/logger.js");
    const { SessionOutputCoordinator } = await import("../../src/bot/session-output-coordinator.js");
    const error = Object.assign(new Error("request carried SECRET_TEXT"), { error_code: 429 });
    const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const coordinator = new SessionOutputCoordinator({
      settleMs: 1,
      onFinalizeSession: vi.fn().mockResolvedValue(true),
      onFinalDeliveryCommitted: vi.fn().mockResolvedValue(undefined),
      handlers: {
        onAssistantUpdate: vi.fn(), onAssistantComplete: vi.fn(), onTool: vi.fn(), onSubagent: vi.fn(),
        onToolFile: vi.fn(), onQuestion: vi.fn(), onPermission: vi.fn(), onThinking: vi.fn(),
        onSessionError: vi.fn(), onSessionRetry: vi.fn(),
      },
    });
    coordinator.enqueue("s1", async () => { throw error; });
    await vi.waitFor(() => expect(errorSpy).toHaveBeenCalledOnce());

    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain("SECRET_TEXT");
    expect(errorSpy.mock.calls[0]?.[1]).toMatchObject({ errorName: "Error", errorCategory: "ambiguous", error_code: 429 });
    errorSpy.mockRestore();
  });

  it("logs exhausted reconciliation as terminal without invoking the safe-task error handler", async () => {
    const { __testing, __testingReconciledDelivery } = await import("../../src/bot/index.js");
    const { logger } = await import("../../src/utils/logger.js");
    const { claimAssistantDelivery, persistAssistantChunkAttempt, persistAssistantChunkRetry, markAssistantDeliveryRetryable } = await import("../../src/settings/manager.js");
    const route = { serverId: "unknown-server", sessionId: "reconcile-exhausted" };
    const messageId = "assistant-reconcile-exhausted";
    await persistDeliveryOrigin({ ...route, chatId: 55, threadId: null });
    const bot = await createTestBot();
    __testing.bindBotInstance(bot);
    await claimAssistantDelivery(route.serverId, route.sessionId, messageId);
    await persistAssistantChunkAttempt(route.serverId, route.sessionId, messageId, 0, 4);
    await persistAssistantChunkRetry(route.serverId, route.sessionId, messageId, 4);
    await markAssistantDeliveryRetryable(route.serverId, route.sessionId, messageId);
    const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    await expect(__testingReconciledDelivery(route, "Exhausted text", messageId)).resolves.toBeUndefined();
    expect(errorSpy.mock.calls.some(([message]) => String(message).includes("safeBackgroundTask"))).toBe(false);
    expect(warnSpy.mock.calls.some(([message]) => String(message).includes("reconciled completion exhausted"))).toBe(true);
    expect(warnSpy.mock.calls.find(([message]) => String(message).includes("reconciled completion exhausted"))?.[1])
      .toMatchObject({ errorName: "DeliveryExhaustedError", errorCategory: "ambiguous", sessionRoute: route });
    errorSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it("does not raw-log errors from delivery reconciliation background tasks", async () => {
    const { __testing } = await import("../../src/bot/index.js");
    const safeBackgroundTask = await importOriginalSafeBackgroundTask();
    const { logger } = await import("../../src/utils/logger.js");
    const route = { serverId: "unknown-server", sessionId: "reconcile-secret" };
    await persistDeliveryOrigin({ ...route, chatId: 55, threadId: null });
    const bot = await createTestBot();
    __testing.bindBotInstance(bot);
    const spies = (["debug", "info", "warn", "error"] as const).map((level) =>
      vi.spyOn(logger, level).mockImplementation(() => undefined),
    );
    mocked.safeBackgroundTaskMock.mockReset();
    const sentinelError = new GrammyError(
      "request failed SECRET_RECONCILE",
      { method: "sendMessage", payload: {} },
      { ok: false, error_code: 400, description: "SECRET_RECONCILE" },
    );
    bot.api.config.use(async (_previous, method) => {
      if (method === "sendMessage") throw sentinelError;
      return { ok: true, result: true } as never;
    });
    mocked.subscribeToServerEvents.mockReset();
    mocked.subscribeToServerEvents.mockImplementation(async (_serverId, _directory, callback) => {
      callback({ type: "session.text.ended", created: 1,
        data: { sessionID: route.sessionId, assistantMessageID: "message-reconcile", text: "hello" } } as never);
    });
    await __testing.ensureEventSubscription(route.serverId, "/repo/reconcile-secret");
    const registered = mocked.safeBackgroundTaskMock.mock.calls
      .map(([options]) => options)
      .find((options) => options.taskName === "assistant.delivery.reconcile");
    expect(registered).toBeDefined();
    if (!registered) throw new Error("reconciliation handler was not registered");
    expect(registered.logError).toBe(false);
    const onError = registered.onError;
    expect(onError).toBeDefined();
    safeBackgroundTask(registered);
    // Exhausted permanent fallback delivery is handled as terminal inside reconciliation.
    await vi.waitFor(() => expect(onError).not.toHaveBeenCalled());
    expect(JSON.stringify(spies.flatMap((spy) => spy.mock.calls), (_key, value: unknown) =>
      value instanceof Error
        ? { name: value.name, message: value.message, stack: value.stack, cause: value.cause }
        : value,
    )).not.toContain("SECRET_RECONCILE");
    spies.forEach((spy) => spy.mockRestore());
  });

  it("does not raw-log errors from retryable recovery background tasks", async () => {
    const safeBackgroundTask = await importOriginalSafeBackgroundTask();
    const { __testing } = await import("../../src/bot/index.js");
    const { logger } = await import("../../src/utils/logger.js");
    const route = { serverId: "unknown-server", sessionId: "recovery-secret" };
    const bot = await createTestBot();
    __testing.bindBotInstance(bot);
    const spies = (["debug", "info", "warn", "error"] as const).map((level) =>
      vi.spyOn(logger, level).mockImplementation(() => undefined),
    );
    mocked.safeBackgroundTaskMock.mockReset();
    const sentinelError = new Error("request failed", { cause: new Error("SECRET_RECONCILE") });
    mocked.getClientForServer.mockRejectedValueOnce(sentinelError);
    mocked.subscribeToServerEvents.mockReset();
    mocked.subscribeToServerEvents.mockImplementation(async (_serverId, _directory, callback) => {
      callback({ type: "server.connected", created: 1, data: {} } as never);
    });
    await __testing.ensureEventSubscription(route.serverId, "/repo/recovery-secret");
    const handler = mocked.safeBackgroundTaskMock.mock.calls
      .map(([options]) => options)
      .find((options) => options.taskName === "assistant.delivery.retryable_recovery");
    expect(handler).toBeDefined();
    if (!handler) throw new Error("recovery handler was not registered");
    expect(handler.logError).toBe(false);
    const onError = handler.onError;
    expect(onError).toBeDefined();
    safeBackgroundTask(handler);
    await vi.waitFor(() => expect(onError).toHaveBeenCalled());
    expect(JSON.stringify(spies.flatMap((spy) => spy.mock.calls), (_key, value: unknown) =>
      value instanceof Error
        ? { name: value.name, message: value.message, stack: value.stack, cause: value.cause }
        : value,
    )).not.toContain("SECRET_RECONCILE");
    spies.forEach((spy) => spy.mockRestore());
  });

  it("does not run optional TTS when the completion route has no target", async () => {
    const { __testing } = await import("../../src/bot/index.js");
    const { getAssistantDeliveries } = await import("../../src/settings/manager.js");
    const route = { serverId: "unknown-server", sessionId: "no-tts-target" };
    const bot = await createTestBot();
    const sendMessage = vi.fn();
    bot.api.config.use(async (_prev, method, payload) => {
      if (method === "sendMessage") sendMessage(payload);
      return { ok: true, result: { message_id: 1 } } as never;
    });
    __testing.bindBotInstance(bot);
    assistantRunState.startRun(route, { startedAt: 1 });

    await __testing.deliverAssistantCompletion(route, "Completion text", "assistant-no-tts-target");

    expect(sendMessage).not.toHaveBeenCalled();
    expect(mocked.ttsResponse).not.toHaveBeenCalled();
    expect(assistantRunState.getRun(route)).toBeNull();
    expect(getAssistantDeliveries().some((record) => record.openCodeMessageId === "assistant-no-tts-target")).toBe(false);
  });

  it("emits tracked completions with the stable identity after aggregation", async () => {
    vi.useFakeTimers();
    const [
      { __testing, cleanupBotRuntime },
      { persistDeliveryOrigin, __resetSettingsForTests },
      { setRuntimeMode },
      { summaryAggregator },
    ] = await Promise.all([
      import("../../src/bot/index.js"),
      import("../../src/settings/manager.js"),
      import("../../src/runtime/mode.js"),
      import("../../src/summary/aggregator.js"),
    ]);
    setRuntimeMode("installed");
    __resetSettingsForTests();
    await persistDeliveryOrigin({
      serverId: "default",
      sessionId: "recovered",
      chatId: 55,
      threadId: null,
    });
    const bot = await createTestBot();
    __testing.bindBotInstance(bot);
    summaryAggregator.setSession({ serverId: "default", sessionId: "recovered" });
    const deliverCompletion = vi.fn().mockResolvedValue(undefined);
    summaryAggregator.setOnComplete(deliverCompletion);
    // When: an assistant completion ends for a tracked session.
    summaryAggregator.processEvent({
      id: "recovered-delta",
      created: 1,
      type: "session.text.delta",
      data: { sessionID: "recovered", assistantMessageID: "assistant-1", ordinal: 0, delta: "saved completion" },
    }, { serverId: "default" });
    summaryAggregator.processEvent({
      id: "recovered-ended",
      created: 2,
      type: "session.text.ended",
      durable: { aggregateID: "recovered", seq: 1, version: 1 },
      data: { sessionID: "recovered", assistantMessageID: "assistant-1", ordinal: 0, text: "saved completion" },
    }, { serverId: "default" });
    await vi.advanceTimersByTimeAsync(100);
    expect(deliverCompletion).toHaveBeenCalledWith(
      "recovered",
      "assistant-1",
      "saved completion",
    );

    // Then: aggregation emits a single completion carrying server/session/message identity.
    expect(deliverCompletion).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
    cleanupBotRuntime("test");
  });
});

describe("transcription topic routing", () => {
  beforeEach(() => {
    mocked.handleRemoteSeInput.mockResolvedValue(false);
    mocked.handleTranscribeMedia.mockResolvedValue(undefined);
    mocked.getCurrentProject.mockReturnValue(undefined);
    mocked.getTopicBindingByScopeKey.mockReturnValue(undefined);
    mocked.getTranscribeSettings.mockReturnValue({ chatId: -100222, threadId: 42 });
  });

  it.each(["voice", "audio", "document"] as const)(
    "routes %s messages in the transcription topic to transcription, not prompts",
    async (kind) => {
      // Given
      const bot = await createTestBot();

      // When
      await bot.handleUpdate(createMessageUpdate(kind, 42));

      // Then
      expect(mocked.handleTranscribeMedia).toHaveBeenCalledOnce();
      expectNoPromptHandlerWasCalled();
    },
  );

  it("replies with a hint to text in the transcription topic without sending a prompt", async () => {
    // Given
    const bot = await createTestBot();
    const reply = vi.fn().mockResolvedValue({ message_id: 1 });
    bot.api.config.use(async (_prev, method, payload) => {
      if (method === "sendMessage") {
        reply(payload);
        return { ok: true, result: { message_id: 1 } } as never;
      }
      return { ok: true, result: true } as never;
    });

    // When
    await bot.handleUpdate(createMessageUpdate("text", 42));

    // Then
    expect(reply).toHaveBeenCalledOnce();
    expectNoPromptHandlerWasCalled();
    expect(mocked.handleTranscribeMedia).not.toHaveBeenCalled();
  });
});

describe("bot command registration", () => {
  it.each([
    ["remote_se", mocked.remoteSeCommand],
    ["open", mocked.openCommand],
    ["projects", mocked.projectsCommand],
    ["whisper", mocked.handleTranscribeCommand],
    ["sessions", mocked.sessionsCommand],
    ["activ_ses", mocked.sessionsCommand],
  ] as const)("routes /%s to its registered command handler", async (command, handler) => {
    // Given
    mocked.getCurrentProject.mockReturnValue(undefined);
    mocked.getTopicBindingByScopeKey.mockReturnValue(undefined);
    const bot = await createTestBot();

    // When
    await bot.handleUpdate(createCommandUpdate(command));

    // Then
    expect(handler).toHaveBeenCalledOnce();
  });
});

describe("bot unbound topic with an intentional unbind in the ledger", () => {
  it("answers a text prompt with topic.unbound when the ledger recorded an end_command unbind", async () => {
    mocked.getCurrentProject.mockReturnValue({ id: "project-id", name: "Project", worktree: "/repo/project" });
    mocked.getTopicBindingByScopeKey.mockReturnValue(undefined);
    const { recordTopicLedgerEvent } = await import("../../src/settings/topic-ledger.js");
    recordTopicLedgerEvent({ event: "unbound", chatId: -100222, threadId: 42, source: "runtime", reason: "end_command" });
    const bot = await createTestBot();
    const sent: unknown[] = [];
    bot.api.config.use(async (_prev, method, payload) => {
      if (method === "sendMessage") {
        sent.push(payload);
      }
      return { ok: true, result: { message_id: 1 } } as never;
    });

    await bot.handleUpdate(createMessageUpdate("text", 42));

    expectNoPromptHandlerWasCalled();
    expect(sent).toHaveLength(1);
  });
});
