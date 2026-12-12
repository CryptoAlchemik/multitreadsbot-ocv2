import { GrammyError } from "grammy";
import type { UserFromGetMe } from "grammy/types";
import { describe, expect, it, vi } from "vitest";
import { assistantRunState } from "../../src/bot/assistant-run-state.js";
import { persistDeliveryOrigin } from "../../src/settings/manager.js";
import { logger } from "../../src/utils/logger.js";

const BOT_INFO: UserFromGetMe = {
  id: 999,
  is_bot: true,
  first_name: "Test Bot",
  username: "test_bot",
  can_join_groups: true,
  can_read_all_group_messages: true,
  supports_inline_queries: false,
};

// D11 real path: only the Telegram API is mocked. LiveStream, SessionOutputCoordinator and
// finalizeSessionDelivery run for real. The 400 comes from editMessageText inside
// cleanupAfterFinalDelivery, which is the call that failed in production.
function uneditableEditError(): GrammyError {
  return new GrammyError(
    "Call to 'editMessageText' failed! (400: Bad Request: message can't be edited)",
    { ok: false, error_code: 400, description: "Bad Request: message can't be edited" },
    "editMessageText",
    {},
  );
}

let nextThreadId = 0;

async function setupStreamRoute(sessionId: string) {
  const { __testing, createBot } = await import("../../src/bot/index.js");
  const { registerTopicSessionBinding } = await import("../../src/topic/manager.js");
  const route = { serverId: "unknown-server", sessionId };
  // Each test gets its own topic: a topic can be bound to only one session.
  const threadId = 1000 + nextThreadId++;
  await persistDeliveryOrigin({ ...route, chatId: 55, threadId });
  // A live stream preview is sent only for a route bound to a topic (getSessionRouteTarget).
  registerTopicSessionBinding({
    serverId: route.serverId,
    scopeKey: `55:${threadId}`,
    chatId: 55,
    threadId,
    sessionId,
    projectId: "project-d11",
  });
  const bot = createBot();
  bot.botInfo = BOT_INFO;
  const methods: string[] = [];
  let sentCount = 0;
  bot.api.config.use(async (_prev, method) => {
    methods.push(method);
    if (method === "sendMessage") {
      sentCount += 1;
      return { ok: true, result: { message_id: 300 + sentCount, date: 1, chat: { id: 55, type: "private" }, text: "x" } } as never;
    }
    if (method === "editMessageText") throw uneditableEditError();
    return { ok: true, result: true } as never;
  });
  __testing.bindBotInstance(bot);
  assistantRunState.startRun(route, { startedAt: 1 });
  // A thinking entry plus the assistant text keeps a remaining entry, so cleanup edits the message.
  __testing.sessionOutputCoordinator.dispatch({ kind: "thinking", sessionRoute: route, sessionId, visibleToUser: true });
  __testing.sessionOutputCoordinator.dispatch({ kind: "assistant_complete", sessionRoute: route, sessionId, messageId: "p-1", text: "Answer" });
  __testing.sessionOutputCoordinator.dispatch({ kind: "session_idle", sessionRoute: route, sessionId });
  return { __testing, route, methods };
}

describe("D11: prepareSessionForPrompt on the real live-stream path", () => {
  it("does not reject when cleanup of the previous stream message hits a 400 from editMessageText", async () => {
    const { __testing, route } = await setupStreamRoute("d11-real-path");

    await expect(__testing.prepareSessionForPrompt(route)).resolves.toBeUndefined();
  });

  it("logs the skipped preview edit at WARN with session and operation context", async () => {
    const warn = vi.spyOn(logger, "warn");
    const { __testing, route } = await setupStreamRoute("d11-warn");

    await __testing.prepareSessionForPrompt(route);

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("no longer editable"),
      expect.objectContaining({
        sessionRoute: route,
        operation: "cleanup_after_final_delivery",
      }),
    );
  });
});

// D13 real path: only the Telegram API is mocked. The flush before the prompt rejects because
// onFinalDeliveryCommitted throws (stopTypingIndicator) before it seals the stream. The prompt
// still goes out, so the next answer must not be drawn into the previous run's preview message.
describe("D13: prepareSessionForPrompt seals the stream when the pending flush fails", () => {
  async function setupFailingFlushRoute(sessionId: string) {
    const { __testing, createBot } = await import("../../src/bot/index.js");
    const { registerTopicSessionBinding } = await import("../../src/topic/manager.js");
    const route = { serverId: "unknown-server", sessionId };
    const threadId = 2000 + nextThreadId++;
    await persistDeliveryOrigin({ ...route, chatId: 55, threadId });
    registerTopicSessionBinding({
      serverId: route.serverId,
      scopeKey: `55:${threadId}`,
      chatId: 55,
      threadId,
      sessionId,
      projectId: "project-d13",
    });
    const bot = createBot();
    bot.botInfo = BOT_INFO;
    const calls: Array<{ method: string; text: string }> = [];
    let sentCount = 0;
    bot.api.config.use(async (_prev, method, payload) => {
      calls.push({ method, text: String((payload as { text?: unknown }).text ?? "") });
      if (method === "sendMessage") {
        sentCount += 1;
        return { ok: true, result: { message_id: 500 + sentCount, date: 1, chat: { id: 55, type: "private" }, text: "x" } } as never;
      }
      return { ok: true, result: true } as never;
    });
    __testing.bindBotInstance(bot);
    assistantRunState.startRun(route, { startedAt: 1 });
    __testing.sessionOutputCoordinator.dispatch({ kind: "thinking", sessionRoute: route, sessionId, visibleToUser: true });
    __testing.sessionOutputCoordinator.dispatch({ kind: "assistant_complete", sessionRoute: route, sessionId, messageId: "old-1", text: "Old answer" });
    __testing.sessionOutputCoordinator.dispatch({ kind: "session_idle", sessionRoute: route, sessionId });
    return { __testing, route, calls };
  }

  it("seals the previous run's stream so its service lines do not open the next answer's preview", async () => {
    const { summaryAggregator } = await import("../../src/summary/aggregator.js");
    const { __testing, route, calls } = await setupFailingFlushRoute("d13-seal");
    vi.spyOn(summaryAggregator, "stopTypingIndicator").mockImplementationOnce(() => {
      throw new Error("typing indicator stop failed");
    });

    await expect(__testing.prepareSessionForPrompt(route)).rejects.toThrow("typing indicator stop failed");

    // The next run streams its first answer into the same route.
    calls.length = 0;
    await __testing.getLiveStream().updateAssistant(route, "new-1", "New answer");
    await __testing.getLiveStream().flushSession(route);

    const previewCalls = calls.filter((call) => call.method === "sendMessage" || call.method === "editMessageText");
    expect(previewCalls.length).toBeGreaterThan(0);
    for (const call of previewCalls) {
      expect(call.text).not.toContain("Thinking");
    }
    expect(previewCalls[0]).toMatchObject({ method: "sendMessage", text: "New answer" });
  });

  it("neither loses nor repeats the old answer: it is delivered exactly once", async () => {
    const { summaryAggregator } = await import("../../src/summary/aggregator.js");
    const { __testing, route, calls } = await setupFailingFlushRoute("d13-once");
    vi.spyOn(summaryAggregator, "stopTypingIndicator").mockImplementationOnce(() => {
      throw new Error("typing indicator stop failed");
    });

    await expect(__testing.prepareSessionForPrompt(route)).rejects.toThrow();
    await __testing.sessionOutputCoordinator.flushPendingFinalDelivery(route);

    // The streamed preview carries the thinking line; the final delivery is the send without it.
    const oldAnswerSends = calls.filter(
      (call) => call.method === "sendMessage" && call.text.includes("Old answer") && !call.text.includes("Thinking"),
    );
    expect(oldAnswerSends).toHaveLength(1);
  });
});
