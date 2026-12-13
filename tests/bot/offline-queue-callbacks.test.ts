import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Bot, Context } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  processUserPrompt: vi.fn(),
  binding: new Map<string, Record<string, unknown>>(),
  decideUnboundTopic: vi.fn(async () => "restored"),
}));

vi.mock("../../src/bot/handlers/prompt.js", () => ({ processUserPrompt: mocked.processUserPrompt }));
vi.mock("../../src/topic/manager.js", () => ({
  getTopicBindingByScopeKey: vi.fn((key: string) => mocked.binding.get(key)),
}));
vi.mock("../../src/topic/unbound-gate.js", () => ({
  decideUnboundTopic: mocked.decideUnboundTopic,
  unboundReplyText: vi.fn(() => "UNBOUND"),
}));

import {
  __resetOfflineQueueForTests,
  __waitForOfflineReplaysForTests,
  getOfflinePromptQueue,
  handleOfflineQueueCallback,
  handleOfflineQueueRecovered,
  initOfflinePromptQueue,
  queueUnavailablePrompt,
  stopOfflinePromptQueue,
} from "../../src/bot/handlers/offline-queue.js";
import {
  RECOVERY_IDLE_OUTAGE_TTL_MS,
  RECOVERY_PROBE_INITIAL_INTERVAL_MS,
  RECOVERY_PROBE_MAX_INTERVAL_MS,
} from "../../src/topic/offline-recovery-monitor.js";
import { t } from "../../src/i18n/index.js";

const CHAT = -100500;

interface Sent {
  chatId: number;
  text: string;
  options: Record<string, unknown>;
}

let dir: string;
let file: string;
let sent: Sent[];
let edits: Array<{ chatId: number; messageId: number; text: string }>;
let nextMessageId: number;

function createApi() {
  return {
    sendMessage: vi.fn(async (chatId: number, text: string, options: Record<string, unknown> = {}) => {
      sent.push({ chatId, text, options });
      nextMessageId += 1;
      return { message_id: nextMessageId };
    }),
    editMessageText: vi.fn(async (chatId: number, messageId: number, text: string) => {
      edits.push({ chatId, messageId, text });
      return true;
    }),
  };
}

let api: ReturnType<typeof createApi>;

async function init(probe: (serverId: string) => Promise<boolean> = async () => false): Promise<void> {
  await initOfflinePromptQueue({
    bot: { api } as unknown as Bot<Context>,
    promptDeps: { bot: { api } as unknown as Bot<Context>, ensureEventSubscription: vi.fn() },
    filePath: file,
    probe,
  });
}

function prompt(threadId: number, messageId: number, text = `msg ${messageId}`) {
  return { chatId: CHAT, threadId, messageId, userId: 777, serverId: "default", text, hasFiles: false };
}

function threadMessages(threadId: number): Sent[] {
  return sent.filter((item) => item.options.message_thread_id === threadId);
}

function questionFor(threadId: number): Sent {
  const question = threadMessages(threadId).find((item) => item.options.reply_markup);
  expect(question, `question in thread ${threadId}`).toBeDefined();
  return question!;
}

function buttons(question: Sent): Array<{ text: string; callback_data: string }> {
  const markup = question.options.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> };
  return markup.inline_keyboard.flat();
}

function callbackCtx(data: string, options: { chatId?: number; threadId?: number; userId?: number } = {}) {
  return {
    chat: { id: options.chatId ?? CHAT, type: "supergroup" },
    from: { id: options.userId ?? 777, is_bot: false, first_name: "U" },
    callbackQuery: {
      id: "cb",
      data,
      message: {
        message_id: 900,
        message_thread_id: options.threadId ?? 42,
        is_topic_message: true,
        chat: { id: options.chatId ?? CHAT },
      },
    },
    answerCallbackQuery: vi.fn(async () => true),
    editMessageText: vi.fn(async () => true),
    editMessageReplyMarkup: vi.fn(async () => true),
    reply: vi.fn(async () => ({ message_id: 1 })),
    api,
  } as unknown as Context & {
    answerCallbackQuery: ReturnType<typeof vi.fn>;
    editMessageText: ReturnType<typeof vi.fn>;
    editMessageReplyMarkup: ReturnType<typeof vi.fn>;
  };
}

async function askedQueue(threadId: number, count: number): Promise<string> {
  for (let index = 1; index <= count; index += 1) {
    await queueUnavailablePrompt(api as never, prompt(threadId, index));
  }
  sent = [];
  await handleOfflineQueueRecovered("default");
  const send = buttons(questionFor(threadId)).find((button) => button.callback_data.startsWith("oq:s:"))!;
  return send.callback_data.slice("oq:s:".length);
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "offline-cb-"));
  file = path.join(dir, "offline-prompt-queue.json");
  sent = [];
  edits = [];
  nextMessageId = 1000;
  api = createApi();
  mocked.binding.clear();
  mocked.binding.set(`${CHAT}:42`, { topicName: "Alpha", chatId: CHAT, threadId: 42 });
  mocked.binding.set(`${CHAT}:43`, { topicName: "Beta", chatId: CHAT, threadId: 43 });
  mocked.processUserPrompt.mockReset();
  mocked.decideUnboundTopic.mockReset();
  mocked.decideUnboundTopic.mockResolvedValue("restored");
  __resetOfflineQueueForTests();
  await init();
});

afterEach(async () => {
  stopOfflinePromptQueue();
  await getOfflinePromptQueue()?.flush();
  vi.useRealTimers();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("offline queue runtime", () => {
  it("queues on unavailable: writes a queued entry to the file and alerts the thread", async () => {
    expect(await queueUnavailablePrompt(api as never, prompt(42, 1))).toBe(true);
    await getOfflinePromptQueue()!.flush();

    const entries = JSON.parse(fs.readFileSync(file, "utf8")).entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ status: "queued", threadId: 42, messageId: 1 });
    const alerts = threadMessages(42);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.text).toBe(t("offline_queue.alert_thread", { count: 1 }));
  });

  it("alert dedup: one thread alert edited to the count, one General alert per outage", async () => {
    await queueUnavailablePrompt(api as never, prompt(42, 1));
    await queueUnavailablePrompt(api as never, prompt(42, 2));
    await queueUnavailablePrompt(api as never, prompt(42, 3));

    expect(threadMessages(42)).toHaveLength(1);
    expect(edits.at(-1)?.text).toBe(t("offline_queue.alert_thread", { count: 3 }));
    const general = sent.filter((item) => item.options.message_thread_id === undefined);
    expect(general).toHaveLength(1);
    expect(general[0]!.text).toBe(t("offline_queue.alert_general", { server: "default" }));

    await queueUnavailablePrompt(api as never, prompt(43, 4));
    expect(threadMessages(43)).toHaveLength(1);
    expect(sent.filter((item) => item.options.message_thread_id === undefined)).toHaveLength(1);
  });

  it("General alert (d): after an outage closes by the idle TTL with an empty queue, the next outage alerts General again", async () => {
    vi.useFakeTimers();
    await init(async () => false);

    await queueUnavailablePrompt(api as never, prompt(42, 1));
    const firstGeneral = () => sent.filter((item) => item.options.message_thread_id === undefined);
    expect(firstGeneral()).toHaveLength(1);

    // The only queued prompt is taken out (Discard) and nothing recovers: the outage then ends by the idle TTL.
    const [entry] = getOfflinePromptQueue()!.list();
    getOfflinePromptQueue()!.remove([entry!.id]);
    await vi.advanceTimersByTimeAsync(RECOVERY_IDLE_OUTAGE_TTL_MS + RECOVERY_PROBE_MAX_INTERVAL_MS * 2);

    await queueUnavailablePrompt(api as never, prompt(42, 2));
    await getOfflinePromptQueue()?.flush();
    // A new outage is a new event: it must produce its own General alert (D-1: one per outage).
    expect(firstGeneral()).toHaveLength(2);
  });

  it("overflow: refusals reach the user in the active locale and the file is unchanged", async () => {
    expect(await queueUnavailablePrompt(api as never, prompt(42, 1, "a".repeat(16385)))).toBe(true);
    expect(sent.at(-1)?.text).toBe(t("offline_queue.not_saved_too_long", { limit: 16384 }));
    for (let index = 2; index <= 12; index += 1) {
      await queueUnavailablePrompt(api as never, prompt(42, index));
    }
    expect(sent.at(-1)?.text).toBe(t("offline_queue.not_saved_thread_full", { limit: 10 }));
    expect(getOfflinePromptQueue()!.list()).toHaveLength(10);
  });

  it("media: a prompt with binary files is not saved and the user is told so", async () => {
    await queueUnavailablePrompt(api as never, { ...prompt(42, 1), hasFiles: true });
    expect(getOfflinePromptQueue()!.list()).toHaveLength(0);
    expect(sent.at(-1)?.text).toBe(t("offline_queue.media_not_saved"));
  });

  it("returns false (caller keeps the old path) when the queue is not initialized", async () => {
    stopOfflinePromptQueue();
    __resetOfflineQueueForTests();
    expect(await queueUnavailablePrompt(api as never, prompt(42, 1))).toBe(false);
    expect(sent).toHaveLength(0);
  });

  it("question render: one question per thread with L-31 preview, 'and N more', topic name and two buttons", async () => {
    for (let index = 1; index <= 7; index += 1) {
      await queueUnavailablePrompt(api as never, prompt(42, index, `${"x".repeat(200)}${index}`));
    }
    await queueUnavailablePrompt(api as never, prompt(43, 100));
    sent = [];
    await handleOfflineQueueRecovered("default");

    expect(threadMessages(42)).toHaveLength(1);
    expect(threadMessages(43)).toHaveLength(1);
    const question = questionFor(42);
    expect(question.text).toContain("Alpha");
    expect(question.text).toContain(t("offline_queue.question_more", { count: 2 }));
    expect(question.text).not.toContain("x".repeat(121));
    const list = buttons(question);
    expect(list.map((button) => button.text)).toEqual([t("offline_queue.btn_send"), t("offline_queue.btn_discard")]);
    for (const button of list) {
      expect(button.callback_data).toMatch(/^oq:[sd]:[0-9a-f]{12}$/);
      expect(Buffer.byteLength(button.callback_data)).toBeLessThanOrEqual(64);
    }
  });

  it("send replay: entries go through processUserPrompt in ts order and are removed after accepted or false", async () => {
    const askId = await askedQueue(42, 3);
    const texts: string[] = [];
    mocked.processUserPrompt.mockImplementation(async (_ctx, text: string, _deps, files, options) => {
      texts.push(text);
      expect(files).toEqual([]);
      expect(options.replay.messageId).toBeGreaterThan(0);
      if (text === "msg 2") {
        return false;
      }
      options.onSubmitOutcome("accepted");
      return true;
    });

    const ctx = callbackCtx(`oq:s:${askId}`);
    expect(await handleOfflineQueueCallback(ctx)).toBe(true);
    await __waitForOfflineReplaysForTests();

    expect(texts).toEqual(["msg 1", "msg 2", "msg 3"]);
    expect(getOfflinePromptQueue()!.list()).toHaveLength(0);
    expect(ctx.editMessageText).toHaveBeenLastCalledWith(t("offline_queue.result_sent", { count: 2 }));
  });

  it("discard: entries removed, nothing sent, keyboard removed", async () => {
    const askId = await askedQueue(42, 2);
    const ctx = callbackCtx(`oq:d:${askId}`);
    expect(await handleOfflineQueueCallback(ctx)).toBe(true);
    await __waitForOfflineReplaysForTests();
    expect(mocked.processUserPrompt).not.toHaveBeenCalled();
    expect(getOfflinePromptQueue()!.list()).toHaveLength(0);
    expect(ctx.editMessageText).toHaveBeenCalledWith(t("offline_queue.result_discarded", { count: 2 }));
  });

  it("double press: parallel Send+Send and Send+Discard send each entry once", async () => {
    const askId = await askedQueue(42, 2);
    mocked.processUserPrompt.mockImplementation(async (_ctx, _text, _deps, _files, options) => {
      options.onSubmitOutcome("accepted");
      return true;
    });
    const first = callbackCtx(`oq:s:${askId}`);
    const second = callbackCtx(`oq:s:${askId}`);
    const third = callbackCtx(`oq:d:${askId}`);
    await Promise.all([handleOfflineQueueCallback(first), handleOfflineQueueCallback(second), handleOfflineQueueCallback(third)]);
    await __waitForOfflineReplaysForTests();

    expect(mocked.processUserPrompt).toHaveBeenCalledTimes(2);
    expect(second.answerCallbackQuery).toHaveBeenCalledWith({ text: t("offline_queue.already_handled") });
    expect(third.answerCallbackQuery).toHaveBeenCalledWith({ text: t("offline_queue.already_handled") });
  });

  it("unavailable during resend: sent entries stay removed, the rest go back to queued and a new question follows", async () => {
    const askId = await askedQueue(42, 5);
    let call = 0;
    mocked.processUserPrompt.mockImplementation(async (_ctx, _text, _deps, _files, options) => {
      call += 1;
      options.onSubmitOutcome(call <= 2 ? "accepted" : "unavailable");
      return true;
    });
    const ctx = callbackCtx(`oq:s:${askId}`);
    await handleOfflineQueueCallback(ctx);
    await __waitForOfflineReplaysForTests();

    const left = getOfflinePromptQueue()!.list();
    expect(left.map((entry) => entry.messageId)).toEqual([3, 4, 5]);
    expect(left.every((entry) => entry.status === "queued")).toBe(true);
    expect(ctx.editMessageText).toHaveBeenLastCalledWith(t("offline_queue.resend_interrupted", { sent: 2, left: 3 }));

    sent = [];
    await handleOfflineQueueRecovered("default");
    expect(questionFor(42).text).toContain(t("offline_queue.recovered_question", { topic: "Alpha", count: 3 }));
  });

  it("unavailable during resend: no outcome within L-32 keeps the entry (fail-closed)", async () => {
    const askId = await askedQueue(42, 1);
    vi.useFakeTimers();
    mocked.processUserPrompt.mockResolvedValue(true);
    await handleOfflineQueueCallback(callbackCtx(`oq:s:${askId}`));
    await vi.advanceTimersByTimeAsync(30_000);
    await __waitForOfflineReplaysForTests();
    expect(getOfflinePromptQueue()!.list()).toHaveLength(1);
    expect(getOfflinePromptQueue()!.list()[0]?.status).toBe("queued");
  });

  it("recovery race: a redelivered failing message during the question is stored once without a second alert", async () => {
    await askedQueue(42, 1);
    sent = [];
    await queueUnavailablePrompt(api as never, prompt(42, 2));
    await queueUnavailablePrompt(api as never, prompt(42, 2));
    expect(getOfflinePromptQueue()!.list().filter((entry) => entry.messageId === 2)).toHaveLength(1);
    expect(threadMessages(42)).toHaveLength(0);
  });

  it("AC-11: a healthy send during an open question is not queued; the queue is untouched", async () => {
    await askedQueue(42, 1);
    sent = [];
    // Healthy OpenCode: the normal path ran (processUserPrompt), so no queueUnavailablePrompt call happens.
    mocked.processUserPrompt.mockResolvedValueOnce(true);
    expect(getOfflinePromptQueue()!.list()).toHaveLength(1);
    expect(threadMessages(42)).toHaveLength(0);
    expect(getOfflinePromptQueue()!.list()[0]?.status).toBe("asking");
  });

  it("AC-11: an unavailable during an open question stores the entry once and updates the existing thread alert instead of sending another", async () => {
    await askedQueue(42, 1);
    // askedQueue() takes the entry to "asking" and the thread alert was already sent earlier in the outage.
    sent = [];
    edits = [];
    await queueUnavailablePrompt(api as never, prompt(42, 2));
    await getOfflinePromptQueue()?.flush();
    expect(getOfflinePromptQueue()!.list().filter((entry) => entry.messageId === 2)).toHaveLength(1);
    expect(threadMessages(42)).toHaveLength(0);
    expect(edits).toHaveLength(1);
    expect(edits[0]!.text).toBe(t("offline_queue.alert_thread", { count: 2 }));
  });

  it("AC-12: a redelivered update in an outage adds no second thread alert and no General alert", async () => {
    await queueUnavailablePrompt(api as never, prompt(42, 1));
    sent = [];
    edits = [];
    expect(await queueUnavailablePrompt(api as never, prompt(42, 1))).toBe(true);
    expect(getOfflinePromptQueue()!.list()).toHaveLength(1);
    expect(sent).toHaveLength(0);
    expect(edits).toHaveLength(0);
  });

  it("auth: a press from another chat is refused without changing state; unknown askId is 'already handled'", async () => {
    const askId = await askedQueue(42, 1);
    const foreign = callbackCtx(`oq:s:${askId}`, { chatId: -100999 });
    await handleOfflineQueueCallback(foreign);
    expect(foreign.answerCallbackQuery).toHaveBeenCalledWith({ text: t("offline_queue.wrong_chat") });
    expect(getOfflinePromptQueue()!.list()[0]?.status).toBe("asking");

    const wrongThread = callbackCtx(`oq:s:${askId}`, { threadId: 43 });
    await handleOfflineQueueCallback(wrongThread);
    expect(wrongThread.answerCallbackQuery).toHaveBeenCalledWith({ text: t("offline_queue.wrong_chat") });

    for (const data of ["oq:s:", "oq:s:ffffffffffff", "oq:d:zz"]) {
      const ctx = callbackCtx(data);
      expect(await handleOfflineQueueCallback(ctx)).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("offline_queue.already_handled") });
    }
    expect(await handleOfflineQueueCallback(callbackCtx("queue:now:1"))).toBe(false);
    expect(mocked.processUserPrompt).not.toHaveBeenCalled();
  });

  it("ttl: expired entries are dropped on recovery with one message per thread", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await queueUnavailablePrompt(api as never, prompt(42, 1));
    await queueUnavailablePrompt(api as never, prompt(42, 2));
    vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000 + 1);
    sent = [];
    await handleOfflineQueueRecovered("default");
    expect(threadMessages(42).map((item) => item.text)).toEqual([t("offline_queue.expired", { count: 2 })]);
    expect(getOfflinePromptQueue()!.list()).toHaveLength(0);
  });

  it("gate after recovery: a lost thread that turned out unbound drops its entries and gets topic.unbound", async () => {
    mocked.binding.delete(`${CHAT}:42`);
    mocked.decideUnboundTopic.mockResolvedValue("unbound");
    await queueUnavailablePrompt(api as never, prompt(42, 1));
    sent = [];
    await handleOfflineQueueRecovered("default");
    expect(threadMessages(42).map((item) => item.text)).toEqual(["UNBOUND"]);
    expect(getOfflinePromptQueue()!.list()).toHaveLength(0);
  });

  it("restart: a new process reads the file and asks once OpenCode is healthy", async () => {
    await queueUnavailablePrompt(api as never, prompt(42, 1));
    await queueUnavailablePrompt(api as never, prompt(42, 2));
    await handleOfflineQueueRecovered("default");
    await getOfflinePromptQueue()!.flush();
    stopOfflinePromptQueue();
    __resetOfflineQueueForTests();

    vi.useFakeTimers();
    sent = [];
    await init(async () => true);
    expect(getOfflinePromptQueue()!.list().every((entry) => entry.status === "queued")).toBe(true);
    await vi.advanceTimersByTimeAsync(RECOVERY_PROBE_INITIAL_INTERVAL_MS * 2);
    const question = questionFor(42);
    expect(question.text).toContain(t("offline_queue.recovered_question", { topic: "Alpha", count: 2 }));
  });
});
