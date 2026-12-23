import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ transcribe: vi.fn() }));

vi.mock("../../src/transcribe/handler.js", () => ({ handleTranscribeMedia: state.transcribe }));

import { config } from "../../src/config.js";
import { transMiddleware, resetTransRuntimeForTests } from "../../src/trans/handler.js";
import { getAskStore, resetAskStoreForTests } from "../../src/ask/store.js";

const OWNER = config.telegram.allowedUserId;
const MEMBER = 777;
const CHAT = -1001;

function makeCtx(opts: { text?: string; caption?: string; voice?: boolean; replyTo?: Record<string, unknown>; from?: number }) {
  const sent: string[] = [];
  const next = vi.fn(async () => {});
  const ctx = {
    from: { id: opts.from ?? MEMBER, is_bot: false },
    me: { username: "testbot" },
    message: {
      message_id: 500,
      chat: { id: CHAT, type: "supergroup" },
      text: opts.text,
      caption: opts.caption,
      voice: opts.voice ? { file_id: "v1", file_size: 100, duration: 3 } : undefined,
      reply_to_message: opts.replyTo,
    },
    reply: vi.fn(async (text: string) => {
      sent.push(text);
      return { message_id: 600 };
    }),
  };
  return { ctx: ctx as never, sent, next };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
const sttOk = { isSttConfigured: () => true };

describe("transMiddleware", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "trans-"));
    resetAskStoreForTests(path.join(dir, "ask.sqlite"));
    resetTransRuntimeForTests();
    state.transcribe.mockReset().mockResolvedValue(undefined);
    config.trans.enabled = true;
    config.trans.accessMode = "open";
    config.trans.allowedChatIds = [];
    config.trans.userRatePerHour = 10;
    config.trans.maxConcurrent = 2;
  });
  afterEach(() => {
    resetAskStoreForTests();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("transcribes media attached to the command (caption)", async () => {
    const { ctx, next } = makeCtx({ caption: "/trans", voice: true });
    await transMiddleware(ctx, next, sttOk);
    await settle();
    expect(state.transcribe).toHaveBeenCalledTimes(1);
    expect(state.transcribe.mock.calls[0]![1].sourceMessage.voice.file_id).toBe("v1");
    expect(next).not.toHaveBeenCalled();
  });

  it("transcribes the replied-to media", async () => {
    const replied = { message_id: 400, chat: { id: CHAT }, voice: { file_id: "v2", file_size: 5, duration: 2 } };
    const { ctx } = makeCtx({ text: "/trans@testbot", replyTo: replied });
    await transMiddleware(ctx, vi.fn(), sttOk);
    await settle();
    expect(state.transcribe.mock.calls[0]![1].sourceMessage.message_id).toBe(400);
  });

  it("shows usage when there is no media", async () => {
    const { ctx, sent } = makeCtx({ text: "/trans" });
    await transMiddleware(ctx, vi.fn(), sttOk);
    expect(sent[0]).toContain("/trans");
    expect(state.transcribe).not.toHaveBeenCalled();
  });

  it("ignores other commands and commands for other bots", async () => {
    for (const text of ["/transfer", "/trans@otherbot", "hello"]) {
      const { ctx, next } = makeCtx({ text, voice: true });
      await transMiddleware(ctx, next, sttOk);
      expect(next).toHaveBeenCalled();
    }
    expect(state.transcribe).not.toHaveBeenCalled();
  });

  it("denies non-allowed members in allowed mode but not admins", async () => {
    config.trans.accessMode = "allowed";
    const denied = makeCtx({ caption: "/trans", voice: true });
    await transMiddleware(denied.ctx, vi.fn(), sttOk);
    expect(state.transcribe).not.toHaveBeenCalled();
    expect(denied.sent).toHaveLength(1);
    const owner = makeCtx({ caption: "/trans", voice: true, from: OWNER });
    await transMiddleware(owner.ctx, vi.fn(), sttOk);
    await settle();
    expect(state.transcribe).toHaveBeenCalledTimes(1);
  });

  it("rate-limits members but not ask admins", async () => {
    config.trans.userRatePerHour = 1;
    getAskStore();
    for (let i = 0; i < 2; i += 1) {
      const m = makeCtx({ caption: "/trans", voice: true });
      await transMiddleware(m.ctx, vi.fn(), sttOk);
      await settle();
    }
    expect(state.transcribe).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 2; i += 1) {
      const o = makeCtx({ caption: "/trans", voice: true, from: OWNER });
      await transMiddleware(o.ctx, vi.fn(), sttOk);
      await settle();
    }
    expect(state.transcribe).toHaveBeenCalledTimes(3);
  });
});
