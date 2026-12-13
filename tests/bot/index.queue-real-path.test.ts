import { GrammyError } from "grammy";
import type { UserFromGetMe } from "grammy/types";
import { describe, expect, it } from "vitest";
import { assistantRunState } from "../../src/bot/assistant-run-state.js";
import { formatAssistantRunFooter } from "../../src/bot/utils/assistant-run-footer.js";
import { persistDeliveryOrigin } from "../../src/settings/manager.js";

const BOT_INFO: UserFromGetMe = {
  id: 999,
  is_bot: true,
  first_name: "Test Bot",
  username: "test_bot",
  can_join_groups: true,
  can_read_all_group_messages: true,
  supports_inline_queries: false,
};

type ApiCall = { method: string; text: string; messageId: number | null; assignedId?: number };

let nextThreadId = 0;

// Real LiveStream, real SessionOutputCoordinator, real finalizeSessionDelivery.
// Only the Telegram API is scripted (D6, D7, D9 of the completion-queue review).
async function setupRoute(
  sessionId: string,
  onApiCall?: (call: ApiCall) => void,
  failEdit?: (call: ApiCall) => boolean,
) {
  const { __testing, createBot } = await import("../../src/bot/index.js");
  const { registerTopicSessionBinding } = await import("../../src/topic/manager.js");
  const route = { serverId: "unknown-server", sessionId };
  const threadId = 3000 + nextThreadId++;
  await persistDeliveryOrigin({ ...route, chatId: 55, threadId });
  registerTopicSessionBinding({
    serverId: route.serverId,
    scopeKey: `55:${threadId}`,
    chatId: 55,
    threadId,
    sessionId,
    projectId: "project-queue",
  });
  const bot = createBot();
  bot.botInfo = BOT_INFO;
  const calls: ApiCall[] = [];
  let sentCount = 0;
  bot.api.config.use(async (_prev, method, payload) => {
    const body = payload as { text?: unknown; message_id?: unknown };
    const call: ApiCall = {
      method,
      text: String(body.text ?? ""),
      messageId: typeof body.message_id === "number" ? body.message_id : null,
    };
    calls.push(call);
    onApiCall?.(call);
    if (failEdit?.(call)) {
      throw new GrammyError(
        "Bad Request: message can't be edited",
        { ok: false, error_code: 400, description: "Bad Request: message can't be edited" },
        method,
        payload,
      );
    }
    if (method === "sendMessage") {
      sentCount += 1;
      call.assignedId = 700 + sentCount;
      return { ok: true, result: { message_id: 700 + sentCount, date: 1, chat: { id: 55, type: "private" }, text: call.text } } as never;
    }
    return { ok: true, result: true } as never;
  });
  __testing.bindBotInstance(bot);
  assistantRunState.startRun(route, { startedAt: 1, configuredAgent: "build" });
  return { __testing, route, calls };
}

/** Replays send, edit and delete calls: the texts that are still in the chat, in send order. */
function chatAfter(calls: ApiCall[]): string[] {
  const chat = new Map<number, string>();
  for (const call of calls) {
    if (call.method === "sendMessage" && call.assignedId !== undefined) chat.set(call.assignedId, call.text);
    else if (call.method === "editMessageText" && call.messageId !== null) chat.set(call.messageId, call.text);
    else if (call.method === "deleteMessage" && call.messageId !== null) chat.delete(call.messageId);
  }
  return [...chat.entries()].sort((a, b) => a[0] - b[0]).map(([, text]) => text);
}

function complete(
  testing: Awaited<ReturnType<typeof setupRoute>>["__testing"],
  route: { serverId: string; sessionId: string },
  messageId: string,
  text: string,
): void {
  testing.sessionOutputCoordinator.dispatch({
    kind: "assistant_complete",
    sessionRoute: route,
    sessionId: route.sessionId,
    messageId,
    text,
  });
}

// The run footer starts with this marker (formatAssistantRunFooter), see assistant-run-footer.ts.
const FOOTER_MARKER = "🛠";

describe("completion queue on the real stream path", () => {
  it("D9: a later queued message's preview is not rewritten with an earlier message's text", async () => {
    const { __testing, route, calls } = await setupRoute("queue-d9");
    complete(__testing, route, "q-1", "First answer");
    complete(__testing, route, "q-2", "Second answer");
    __testing.sessionOutputCoordinator.dispatch({ kind: "session_idle", sessionRoute: route, sessionId: route.sessionId });

    await __testing.sessionOutputCoordinator.flushPendingFinalDelivery(route);

    const secondPreviewId = calls.find((call) => call.method === "sendMessage" && call.text === "Second answer")?.assignedId;
    expect(secondPreviewId).toBeDefined();
    const overwritten = calls.filter(
      (call) => call.method === "editMessageText" && call.messageId === secondPreviewId && call.text.includes("First answer"),
    );
    expect(overwritten).toEqual([]);
    const chat = chatAfter(calls);
    // Neither answer is lost, and the later one is in the chat exactly once with its own text.
    // (The earlier answer's already sealed preview stays in the chat next to its final send: that
    // pre-existing duplicate is out of D9 and is listed in the report.)
    expect(chat.some((text) => text.startsWith("First answer"))).toBe(true);
    expect(chat.filter((text) => text.startsWith("Second answer"))).toHaveLength(1);
  });

  it("D6: the run footer goes to the last delivered message of the run, not the first", async () => {
    const { __testing, route, calls } = await setupRoute("queue-d6");
    complete(__testing, route, "q-1", "First answer");
    complete(__testing, route, "q-2", "Second answer");
    __testing.sessionOutputCoordinator.dispatch({ kind: "session_idle", sessionRoute: route, sessionId: route.sessionId });

    await __testing.sessionOutputCoordinator.flushPendingFinalDelivery(route);

    const withFooter = chatAfter(calls).filter((text) => text.includes("🛠"));
    expect(withFooter).toHaveLength(1);
    expect(withFooter[0]).toContain("Second answer");
  });

  it("D7: a queued message updated while an earlier one is being delivered ends up in the chat with its latest text", async () => {
    let firstAnswerSends = 0;
    let updated = false;
    const ctx: { testing?: Awaited<ReturnType<typeof setupRoute>>["__testing"]; route?: { serverId: string; sessionId: string } } = {};
    const { __testing, route, calls } = await setupRoute("queue-d7", (call) => {
      // The first send is the stream preview; the next call with q-1's text is its final delivery
      // (an in-place edit of the sealed preview, or a fresh send).
      if (call.text === "First answer" && ++firstAnswerSends === 2) {
        updated = true;
        complete(ctx.testing!, ctx.route!, "q-2", "Second answer v2");
      }
    });
    ctx.testing = __testing;
    ctx.route = route;
    complete(__testing, route, "q-1", "First answer");
    complete(__testing, route, "q-2", "Second answer v1");
    __testing.sessionOutputCoordinator.dispatch({ kind: "session_idle", sessionRoute: route, sessionId: route.sessionId });

    await __testing.sessionOutputCoordinator.flushPendingFinalDelivery(route);
    await __testing.sessionOutputCoordinator.flushPendingFinalDelivery(route);

    expect(updated).toBe(true);
    const chat = chatAfter(calls);
    expect(chat.some((text) => text.includes("Second answer v2"))).toBe(true);
    expect(chat.some((text) => text.includes("Second answer v1"))).toBe(false);
  });

  it("D9 remainder: the sealed preview of an earlier answer becomes its final message, not a duplicate", async () => {
    const { __testing, route, calls } = await setupRoute("queue-d9-dup");
    complete(__testing, route, "q-1", "First answer");
    complete(__testing, route, "q-2", "Second answer");
    __testing.sessionOutputCoordinator.dispatch({ kind: "session_idle", sessionRoute: route, sessionId: route.sessionId });

    await __testing.sessionOutputCoordinator.flushPendingFinalDelivery(route);

    const chat = chatAfter(calls);
    expect(chat.filter((text) => text.includes("First answer"))).toHaveLength(1);
    expect(chat.filter((text) => text.includes("Second answer"))).toHaveLength(1);
    // Order is kept: the first answer stays above the second one.
    expect(chat.findIndex((text) => text.includes("First answer"))).toBeLessThan(
      chat.findIndex((text) => text.includes("Second answer")),
    );
    // The footer stays on the last answer only (D6).
    expect(chat.filter((text) => text.includes(FOOTER_MARKER))).toHaveLength(1);
    expect(chat.find((text) => text.includes(FOOTER_MARKER))).toContain("Second answer");
  });

  it("D9 remainder: a sealed preview that also carries the thinking line is finalized without it", async () => {
    const { __testing, route, calls } = await setupRoute("queue-d9-thinking");
    __testing.sessionOutputCoordinator.dispatch({ kind: "thinking", sessionRoute: route, sessionId: route.sessionId, visibleToUser: true });
    complete(__testing, route, "q-1", "First answer");
    complete(__testing, route, "q-2", "Second answer");
    __testing.sessionOutputCoordinator.dispatch({ kind: "session_idle", sessionRoute: route, sessionId: route.sessionId });

    await __testing.sessionOutputCoordinator.flushPendingFinalDelivery(route);

    const chat = chatAfter(calls);
    expect(chat.filter((text) => text.includes("First answer"))).toHaveLength(1);
    expect(chat.filter((text) => text.includes("Second answer"))).toHaveLength(1);
    expect(chat.some((text) => text.includes("Thinking") && text.includes("answer"))).toBe(false);
  });

  it("D9 remainder: when the sealed preview cannot be edited, the answer is still sent in full", async () => {
    const { __testing, route, calls } = await setupRoute(
      "queue-d9-edit-fails",
      undefined,
      (call) => call.method === "editMessageText" && call.messageId === 701,
    );
    complete(__testing, route, "q-1", "First answer");
    complete(__testing, route, "q-2", "Second answer");
    __testing.sessionOutputCoordinator.dispatch({ kind: "session_idle", sessionRoute: route, sessionId: route.sessionId });

    await __testing.sessionOutputCoordinator.flushPendingFinalDelivery(route);

    // No loss: a fresh send carries the first answer. The stale preview stays (it is what
    // Telegram refused to touch), and the second answer is in the chat once.
    expect(calls.some((call) => call.method === "sendMessage" && call.assignedId !== 701 && call.text === "First answer")).toBe(true);
    expect(chatAfter(calls).filter((text) => text.includes("Second answer"))).toHaveLength(1);
  });
});
