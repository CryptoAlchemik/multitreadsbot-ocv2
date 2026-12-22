import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ completion: vi.fn() }));

vi.mock("../../src/ask/llm.js", () => ({
  askCompletion: state.completion,
  listAskModels: vi.fn(async () => ["model-a", "model-b"]),
}));

import { config } from "../../src/config.js";
import { askMiddleware, resetAskRuntimeForTests } from "../../src/ask/handler.js";
import { getAskStore, resetAskStoreForTests } from "../../src/ask/store.js";
import { getAskModel, canUseAsk } from "../../src/ask/access.js";

const OWNER = config.telegram.allowedUserId;
const MEMBER = 777;
const CHAT = -1001;
let nextBotMessageId = 700;

function makeCtx(opts: { text: string; from?: number; replyTo?: Record<string, unknown> }) {
  const sent: { text: string }[] = [];
  const ctx = {
    from: { id: opts.from ?? MEMBER, first_name: "Ann", is_bot: false },
    me: { username: "testbot" },
    message: {
      message_id: 500,
      chat: { id: CHAT, type: "supergroup" },
      text: opts.text,
      reply_to_message: opts.replyTo,
    },
    reply: vi.fn(async (text: string) => {
      sent.push({ text });
      return { message_id: 600 };
    }),
    api: {
      sendChatAction: vi.fn(async () => true),
      sendMessage: vi.fn(async (_chat: number, text: string) => {
        sent.push({ text });
        nextBotMessageId += 1;
        return { message_id: nextBotMessageId };
      }),
    },
  };
  return { ctx: ctx as never, sent, raw: ctx };
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
}

describe("askMiddleware", () => {
  beforeEach(() => {
    resetAskStoreForTests();
    resetAskRuntimeForTests();
    nextBotMessageId = 700;
    process.env.OPENCODE_TELEGRAM_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ask-home-"));
    state.completion.mockReset().mockResolvedValue("the answer");
  });
  afterEach(() => resetAskStoreForTests());

  it("answers a plain member in open mode using the quoted message", async () => {
    const next = vi.fn();
    const { ctx, sent } = makeCtx({
      text: "/ask",
      replyTo: { message_id: 40, text: "claim", from: { id: 9, first_name: "Bob", is_bot: false } },
    });
    await askMiddleware(ctx, next);
    await settle();
    expect(next).not.toHaveBeenCalled();
    expect(sent.map((s) => s.text).join("")).toContain("the answer");
    const sentMessages = state.completion.mock.calls[0][1] as { role: string; content: string }[];
    expect(sentMessages.at(-1)?.content).toContain("claim");
  });

  it("continues the dialogue on a reply to the bot answer and branches on old ones", async () => {
    const first = makeCtx({ text: "/ask what is X?" });
    await askMiddleware(first.ctx, vi.fn());
    await settle();
    const botMsgId = 701;
    const reply1 = makeCtx({ text: "and Y?", replyTo: { message_id: botMsgId, text: "the answer" } });
    await askMiddleware(reply1.ctx, vi.fn());
    await settle();
    const reply2 = makeCtx({ text: "and Z?", replyTo: { message_id: botMsgId, text: "the answer" } });
    await askMiddleware(reply2.ctx, vi.fn());
    await settle();

    const historyOf = (call: number) =>
      (state.completion.mock.calls[call][1] as { content: string }[]).map((m) => m.content);
    expect(historyOf(1)).toContain("what is X?");
    expect(historyOf(2)).toContain("what is X?");
    expect(historyOf(2)).not.toContain("and Y?");
  });

  it("ignores plain messages that do not reply to the bot", async () => {
    const next = vi.fn();
    await askMiddleware(makeCtx({ text: "hello" }).ctx, next);
    expect(next).toHaveBeenCalledOnce();
    expect(state.completion).not.toHaveBeenCalled();
  });

  it("blocks non-allowed users in allowed mode and lets the owner switch it", async () => {
    getAskStore().setSetting("access_mode", "allowed");
    expect(canUseAsk(MEMBER, CHAT)).toBe(false);
    const denied = makeCtx({ text: "/ask hi" });
    await askMiddleware(denied.ctx, vi.fn());
    expect(denied.sent[0].text).toContain("not available");
    expect(state.completion).not.toHaveBeenCalled();

    getAskStore().addUser("ask_allowed_users", MEMBER, OWNER);
    expect(canUseAsk(MEMBER, CHAT)).toBe(true);
  });

  it("changes the model only for admins and validates the name", async () => {
    const member = makeCtx({ text: "/ask model model-b" });
    await askMiddleware(member.ctx, vi.fn());
    expect(member.sent[0].text).toContain("admins");
    expect(getAskModel()).toBe(config.ask.model);

    const owner = makeCtx({ text: "/ask model model-b", from: OWNER });
    await askMiddleware(owner.ctx, vi.fn());
    expect(getAskModel()).toBe("model-b");

    const bad = makeCtx({ text: "/ask model nope", from: OWNER });
    await askMiddleware(bad.ctx, vi.fn());
    expect(getAskModel()).toBe("model-b");
  });

  it("lets only the main admin add admins; added admins can change the model", async () => {
    const other = 888;
    const byMember = makeCtx({ text: `/ask admin add ${other}`, from: MEMBER });
    await askMiddleware(byMember.ctx, vi.fn());
    expect(getAskStore().hasUser("ask_admins", other)).toBe(false);

    await askMiddleware(makeCtx({ text: `/ask admin add ${other}`, from: OWNER }).ctx, vi.fn());
    expect(getAskStore().hasUser("ask_admins", other)).toBe(true);

    await askMiddleware(makeCtx({ text: "/ask model model-a", from: other }).ctx, vi.fn());
    expect(getAskModel()).toBe("model-a");
  });
});
