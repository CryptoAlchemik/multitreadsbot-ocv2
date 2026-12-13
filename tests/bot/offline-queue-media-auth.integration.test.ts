import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Bot } from "grammy";
import type { Context } from "grammy";
import type { Update } from "grammy/types";
import { authMiddleware } from "../../src/bot/middleware/auth.js";
import { config } from "../../src/config.js";
import { handleDocumentMessage } from "../../src/bot/handlers/document.js";
import { handleVoiceMessage } from "../../src/bot/handlers/voice.js";
import { getOfflinePromptQueue, initOfflinePromptQueue, queueUnavailablePrompt, stopOfflinePromptQueue } from "../../src/bot/handlers/offline-queue.js";
import { __resetOfflineQueueForTests, __waitForOfflineReplaysForTests, handleOfflineQueueCallback } from "../../src/bot/handlers/offline-queue.js";
import { t } from "../../src/i18n/index.js";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const mocked = vi.hoisted(() => ({
  processUserPrompt: vi.fn(),
  sendMessage: vi.fn(),
  answerCallbackQuery: vi.fn(),
  currentProject: undefined as { id: string; worktree: string; name: string; serverId: string } | undefined,
  downloadFile: vi.fn(),
  downloadVoice: vi.fn(),
  transcribe: vi.fn(),
}));

vi.mock("../../src/server/client-scope.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/server/client-scope.js")>();
  return { ...actual, getClientForScope: vi.fn(async () => ({ client: {} })) };
});

vi.mock("../../src/server/registry.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/server/registry.js")>();
  return {
    ...actual,
    loadServerRegistry: vi.fn(async () => ({ getServer: () => ({ id: "default", name: "Default", enabled: true, stage: "dev", policy: { requiresConfirmation: false }, api: { url: "http://localhost" }, management: { mode: "none" } }) })),
  };
});

vi.mock("../../src/model/capabilities.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/model/capabilities.js")>();
  return { ...actual, getModelCapabilities: vi.fn(async () => ({ input: ["pdf"] })) };
});

vi.mock("../../src/model/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/model/manager.js")>();
  return { ...actual, getStoredModel: vi.fn(() => ({ providerID: "provider", modelID: "model" })) };
});

vi.mock("../../src/bot/handlers/prompt.js", () => ({
  processUserPrompt: mocked.processUserPrompt,
  projectDirectoryExists: vi.fn(async () => true),
  dropQueuedPromptRequestsForRoute: vi.fn(() => 0),
  consumePromptResponseMode: vi.fn(() => null),
  getDefaultPromptResponseMode: vi.fn(() => "text_only"),
}));

vi.mock("../../src/bot/utils/file-download.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/bot/utils/file-download.js")>();
  return { ...actual, downloadTelegramFile: mocked.downloadFile };
});

vi.mock("../../src/topic/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/topic/manager.js")>();
  return { ...actual, getTopicBindingByScopeKey: vi.fn(() => ({ topicName: "Proof", sessionId: "s" })) };
});

vi.mock("../../src/settings/topic-ledger.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/topic-ledger.js")>();
  return { ...actual, getTopicLedgerLastEvent: vi.fn(() => undefined) };
});

vi.mock("../../src/settings/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/manager.js")>();
  return {
    ...actual,
    getTopicSessionBindings: vi.fn(() => ({})),
    getGroupAllowedUserIds: vi.fn(() => []),
  };
});

vi.mock("../../src/bot/utils/keyboard.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/bot/utils/keyboard.js")>();
  return { ...actual, createMainKeyboard: vi.fn(), getMainKeyboardOptionsForScope: vi.fn(() => undefined) };
});

vi.mock("../../src/bot/scope.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/bot/scope.js")>();
  return {
    ...actual,
    getScopeFromContext: (ctx: Context) => ({
      key: `${ctx.chat?.id ?? CHAT}:${THREAD}`,
      chatId: ctx.chat?.id ?? CHAT,
      context: "group-topic",
      threadId: THREAD,
    }),
  };
});

const USER_ALLOWED = 778;
const USER_DENIED = 777;
const CHAT = -100222;
const THREAD = 42;

function messageUpdate(kind: "document" | "voice", userId = USER_ALLOWED): Update {
  const message = {
    message_id: 501,
    date: 1,
    chat: { id: CHAT, type: "supergroup" as const, title: "Forum", is_forum: true },
    from: { id: userId, is_bot: false, first_name: "Tester" },
    message_thread_id: THREAD,
    is_topic_message: true,
    ...(kind === "document"
      ? { document: { file_id: "text-doc", file_unique_id: "text-doc", file_name: "notes.txt", mime_type: "text/plain", file_size: 20 }, caption: "document caption" }
      : { voice: { file_id: "voice-id", file_unique_id: "voice-id", duration: 2 } }),
  };
  return { update_id: 1, message } as Update;
}

function callbackUpdate(action: "s" | "d", userId: number, askId: string): Update {
  return {
    update_id: 2,
    callback_query: {
      id: `callback-${userId}-${action}`,
      from: { id: userId, is_bot: false, first_name: "Tester" },
      chat_instance: "offline-queue-test",
      data: `oq:${action}:${askId}`,
      message: {
        message_id: 900,
        date: 1,
        chat: { id: CHAT, type: "supergroup" as const, title: "Forum", is_forum: true },
        message_thread_id: THREAD,
        is_topic_message: true,
        text: "question",
      },
    },
  } as Update;
}

function configuredBot(): Bot<Context> {
  const bot = new Bot("123456:test-token");
  bot.botInfo = { id: 999, is_bot: true, first_name: "Test", username: "test_bot", can_join_groups: true, can_read_all_group_messages: true, supports_inline_queries: false };
  bot.use(authMiddleware);
  bot.api.config.use(async (_previous, method, payload) => {
    if (method === "sendMessage") {
      mocked.sendMessage(payload);
      const messageId = mocked.sendMessage.mock.calls.length;
      return { ok: true, result: { message_id: messageId, date: 1, chat: { id: CHAT, type: "supergroup", title: "Forum" }, text: "test" } } as never;
    }
    if (method === "answerCallbackQuery") {
      mocked.answerCallbackQuery(payload);
    }
    return { ok: true, result: true } as never;
  });
  return bot;
}

async function updateWithHandler(bot: Bot<Context>, update: Update, handler: (ctx: Context) => Promise<void>): Promise<void> {
  bot.on(update.message && "document" in update.message ? "message:document" : "message:voice", handler);
  await bot.handleUpdate(update);
}

async function callbackThroughAuth(bot: Bot<Context>, update: Update): Promise<Context> {
  const callback = update.callback_query;
  if (!callback || !("message" in callback)) throw new Error("callback fixture must include message");
  const message = callback.message;
  const ctx = {
    api: bot.api,
    chat: message.chat,
    from: callback.from,
    callbackQuery: callback,
    answerCallbackQuery: vi.fn(async () => true),
    editMessageText: vi.fn(async () => true),
    editMessageReplyMarkup: vi.fn(async () => true),
  } as unknown as Context;
  await authMiddleware(ctx, async () => {
    await handleOfflineQueueCallback(ctx);
  });
  return ctx;
}

describe("offline queue real handler and auth paths", () => {
let allowed: number[];

  beforeEach(() => {
    allowed = [...config.telegram.allowedUserIds];
    config.telegram.allowedUserIds = [USER_ALLOWED];
    mocked.processUserPrompt.mockReset();
    mocked.processUserPrompt.mockImplementation(async (_ctx, _text, _deps, _files, options) => {
      options?.onSubmitOutcome?.("accepted");
      return true;
    });
    mocked.sendMessage.mockReset();
    mocked.answerCallbackQuery.mockReset();
    mocked.currentProject = { id: "p", worktree: "/repo", name: "Project", serverId: "default" };
    mocked.downloadFile.mockReset();
    mocked.downloadFile.mockResolvedValue({ buffer: Buffer.from("document body"), filePath: "notes.txt" });
    mocked.downloadVoice.mockReset();
    mocked.downloadVoice.mockResolvedValue({ buffer: Buffer.from("audio bytes"), filename: "voice.oga" });
    mocked.transcribe.mockReset();
    mocked.transcribe.mockResolvedValue({ text: "transcribed body" });
  });

  afterEach(async () => {
    stopOfflinePromptQueue();
    await getOfflinePromptQueue()?.flush();
    config.telegram.allowedUserIds = allowed;
  });

  async function queueApi() {
    const bot = configuredBot();
    const dir = await mkdtemp(path.join(os.tmpdir(), "offline-media-auth-"));
    const filePath = `${dir}/offline-prompt-queue.json`;
    __resetOfflineQueueForTests();
    await initOfflinePromptQueue({ bot, promptDeps: { bot, ensureEventSubscription: vi.fn(async () => undefined) }, filePath, probe: vi.fn(async () => false) });
    return { bot, filePath, dir };
  }

  it("queues the extracted text content and caption from a text document on the real handler path", async () => {
    const { bot, dir } = await queueApi();
    await updateWithHandler(bot, messageUpdate("document"), (ctx) => handleDocumentMessage(ctx, {
      bot,
      ensureEventSubscription: vi.fn(async () => undefined),
      downloadFile: mocked.downloadFile,
      processPrompt: async (ctx, text) => queueUnavailablePrompt(ctx.api, { chatId: CHAT, threadId: THREAD, messageId: 501, userId: USER_ALLOWED, serverId: "default", text, hasFiles: false }),
    }));
    await getOfflinePromptQueue()?.flush();
    const entry = getOfflinePromptQueue()?.list()[0];
    expect(entry?.text).toContain("document body");
    expect(entry?.text).toContain("document caption");
    expect(entry?.status).toBe("queued");
    await rm(dir, { recursive: true, force: true });
  });

  it("queues the recognized STT text on the real voice handler path", async () => {
    const { bot, dir } = await queueApi();
    await updateWithHandler(bot, messageUpdate("voice"), (ctx) => handleVoiceMessage(ctx, {
      bot,
      ensureEventSubscription: vi.fn(async () => undefined),
      isSttConfigured: () => true,
      downloadTelegramFile: mocked.downloadVoice,
      transcribeAudio: mocked.transcribe,
      processPrompt: async (ctx, text) => queueUnavailablePrompt(ctx.api, { chatId: CHAT, threadId: THREAD, messageId: 501, userId: USER_ALLOWED, serverId: "default", text, hasFiles: false }),
    }));
    await getOfflinePromptQueue()?.flush();
    expect(getOfflinePromptQueue()?.list()).toMatchObject([{ text: "transcribed body", status: "queued" }]);
    await rm(dir, { recursive: true, force: true });
  });

  for (const action of ["s", "d"] as const) {
    it(`real authMiddleware denies unauthorized ${action === "s" ? "Send" : "Discard"} without state or OpenCode mutation`, async () => {
      const { bot, dir } = await queueApi();
      await queueUnavailablePrompt(bot.api, { chatId: CHAT, threadId: THREAD, messageId: 701, userId: USER_ALLOWED, serverId: "default", text: "queued", hasFiles: false });
      await (await getOfflinePromptQueue())?.flush();
      const { handleOfflineQueueRecovered } = await import("../../src/bot/handlers/offline-queue.js");
      await handleOfflineQueueRecovered("default");
      const entry = getOfflinePromptQueue()?.list()[0];
      expect(entry?.status).toBe("asking");
      const before = JSON.stringify(entry);
      const ctx = await callbackThroughAuth(bot, callbackUpdate(action, USER_DENIED, entry?.askId ?? ""));
      expect(JSON.stringify(getOfflinePromptQueue()?.list()[0])).toBe(before);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("remote_se.callback_not_allowed") });
      expect(mocked.processUserPrompt).not.toHaveBeenCalled();
      await getOfflinePromptQueue()?.flush();
      const { readFile } = await import("node:fs/promises");
      const saved = await readFile(`${dir}/offline-prompt-queue.json`, "utf8");
      expect(saved).toContain('"status": "asking"');
      stopOfflinePromptQueue();
      await rm(dir, { recursive: true, force: true });
    });
  }

  it("real authMiddleware permits the configured user to Discard and does not invoke OpenCode", async () => {
    const { bot, dir } = await queueApi();
    await queueUnavailablePrompt(bot.api, { chatId: CHAT, threadId: THREAD, messageId: 702, userId: USER_ALLOWED, serverId: "default", text: "queued", hasFiles: false });
    const { handleOfflineQueueRecovered } = await import("../../src/bot/handlers/offline-queue.js");
    await handleOfflineQueueRecovered("default");
    const askId = getOfflinePromptQueue()?.list()[0]?.askId;
    expect(askId).toBeDefined();
    const ctx = await callbackThroughAuth(bot, callbackUpdate("d", USER_ALLOWED, askId ?? ""));
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith();
    expect(ctx.editMessageText).toHaveBeenCalledWith(t("offline_queue.result_discarded", { count: 1 }));
    expect(getOfflinePromptQueue()?.list()).toHaveLength(0);
    expect(mocked.processUserPrompt).not.toHaveBeenCalled();
    stopOfflinePromptQueue();
    await getOfflinePromptQueue()?.flush();
    await rm(dir, { recursive: true, force: true });
  });

  it("real authMiddleware permits the configured user to Send the queued prompt", async () => {
    const { bot, dir } = await queueApi();
    const { handleOfflineQueueRecovered } = await import("../../src/bot/handlers/offline-queue.js");
    await queueUnavailablePrompt(bot.api, { chatId: CHAT, threadId: THREAD, messageId: 704, userId: USER_ALLOWED, serverId: "default", text: "queued", hasFiles: false });
    await getOfflinePromptQueue()?.flush();
    await handleOfflineQueueRecovered("default");
    const askId = getOfflinePromptQueue()?.list()[0]?.askId;
    expect(askId).toBeDefined();
    const first = callbackUpdate("s", USER_ALLOWED, askId ?? "");
    const ctx = await callbackThroughAuth(bot, first);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith();
    expect(ctx.editMessageReplyMarkup).toHaveBeenCalledWith();
    await __waitForOfflineReplaysForTests();
    // Exactly one replay with the saved text; the entry is removed only after "accepted".
    expect(mocked.processUserPrompt).toHaveBeenCalledTimes(1);
    expect(mocked.processUserPrompt.mock.calls[0]?.[1]).toBe("queued");
    expect(getOfflinePromptQueue()?.list()).toHaveLength(0);
    // A repeated callback for the same ask must not replay again and must get a safe answer.
    const repeat = await callbackThroughAuth(bot, first);
    expect(mocked.processUserPrompt).toHaveBeenCalledTimes(1);
    expect(repeat.answerCallbackQuery).toHaveBeenCalledWith({ text: t("offline_queue.already_handled") });
    stopOfflinePromptQueue();
    await getOfflinePromptQueue()?.flush();
    await rm(dir, { recursive: true, force: true });
  });

});
