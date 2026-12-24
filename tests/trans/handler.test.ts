import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ transcribe: vi.fn(), send: vi.fn() }));

const cb = vi.hoisted(() => ({ handle: vi.fn() }));

vi.mock("../../src/transcribe/handler.js", () => ({
  handleTranscribeMedia: state.transcribe,
  sendTranscriptReply: state.send,
  TRANSCRIBE_CALLBACK_PREFIX: "tr:",
}));
vi.mock("../../src/transcribe/audio-transcription.js", () => ({
  transcribeDownloadedMedia: async (_p: string, _n: string, _o: unknown, deps: { transcribeAudio: (b: Buffer, n: string) => Promise<{ text: string }> }) =>
    deps.transcribeAudio(Buffer.from("a"), "a.ogg"),
}));
vi.mock("../../src/transcribe/callback-handler.js", () => ({ handleTranscribeCallback: cb.handle }));

import { config } from "../../src/config.js";
import { transMiddleware, transCallbackMiddleware, resetTransRuntimeForTests } from "../../src/trans/handler.js";
import { getAskStore, resetAskStoreForTests } from "../../src/ask/store.js";
import { t } from "../../src/i18n/index.js";
import { YoutubeDownloadError } from "../../src/trans/youtube-error.js";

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
      return { message_id: 600, chat: { id: CHAT } };
    }),
    api: {
      editMessageText: vi.fn(async (_c: number, _m: number, text: string) => {
        sent.push(text);
      }),
      deleteMessage: vi.fn(async () => {}),
    },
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

  it("transcribes a YouTube link from the command text", async () => {
    const audio = { path: "/x/audio.webm", title: "Zoo", durationSeconds: 19, cleanup: vi.fn(async () => {}) };
    const downloadYoutube = vi.fn(async () => audio);
    const transcribeAudio = vi.fn(async () => ({ text: " hello " }));
    const { ctx } = makeCtx({ text: "/trans https://youtu.be/jNQXAC9IVRw?t=3" });
    await transMiddleware(ctx, vi.fn(), { ...sttOk, downloadYoutube, transcribeAudio } as never);
    await settle();
    expect(downloadYoutube).toHaveBeenCalledWith("https://www.youtube.com/watch?v=jNQXAC9IVRw");
    expect(state.transcribe).not.toHaveBeenCalled();
    expect(audio.cleanup).toHaveBeenCalled();
    expect(state.send).toHaveBeenCalledWith(expect.anything(), "hello", "Zoo");
  });

  it("takes the YouTube link from the replied message", async () => {
    const downloadYoutube = vi.fn(async () => {
      throw new Error("boom");
    });
    const replied = { message_id: 400, chat: { id: CHAT }, text: "see https://www.youtube.com/shorts/jNQXAC9IVRw" };
    const { ctx, sent } = makeCtx({ text: "/trans", replyTo: replied });
    await transMiddleware(ctx, vi.fn(), { ...sttOk, downloadYoutube } as never);
    await settle();
    expect(downloadYoutube).toHaveBeenCalledWith("https://www.youtube.com/watch?v=jNQXAC9IVRw");
    expect(sent.at(-1)).toContain("YouTube");
  });

  it("shows the localized bot-check message for a classified yt-dlp failure", async () => {
    const downloadYoutube = vi.fn(async () => {
      throw new YoutubeDownloadError("botCheck", "ERROR: Sign in to confirm you're not a bot.");
    });
    const { ctx, sent } = makeCtx({ text: "/trans https://youtu.be/jNQXAC9IVRw" });
    await transMiddleware(ctx, vi.fn(), { ...sttOk, downloadYoutube } as never);
    await settle();
    expect(sent.at(-1)).toBe(t("trans.youtube.error.botCheck"));
  });

  it("shows the generic message for an unclassified YouTube failure", async () => {
    const downloadYoutube = vi.fn(async () => {
      throw new YoutubeDownloadError("other", "ERROR: something unexpected");
    });
    const { ctx, sent } = makeCtx({ text: "/trans https://youtu.be/jNQXAC9IVRw" });
    await transMiddleware(ctx, vi.fn(), { ...sttOk, downloadYoutube } as never);
    await settle();
    expect(sent.at(-1)).toBe(t("trans.youtube.failed"));
  });

  it("ignores YouTube links when the feature is disabled", async () => {
    config.trans.youtube.enabled = false;
    const { ctx, sent } = makeCtx({ text: "/trans https://youtu.be/jNQXAC9IVRw" });
    await transMiddleware(ctx, vi.fn(), sttOk);
    expect(sent[0]).toContain("/trans");
    config.trans.youtube.enabled = true;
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

  describe("transCallbackMiddleware", () => {
    function cbCtx(data: string, from = MEMBER, chatId = CHAT) {
      const answer = vi.fn(async () => {});
      const next = vi.fn(async () => {});
      return { ctx: { from: { id: from }, callbackQuery: { data, message: { chat: { id: chatId } } }, answerCallbackQuery: answer } as never, answer, next };
    }

    it("handles tr: buttons from a group member without owner auth", async () => {
      cb.handle.mockReset().mockResolvedValue(true);
      const { ctx, next } = cbCtx("tr:fix:abc");
      await transCallbackMiddleware(ctx, next);
      expect(cb.handle).toHaveBeenCalledTimes(1);
      expect(next).not.toHaveBeenCalled();
    });

    it("passes other callbacks and private chats through", async () => {
      cb.handle.mockReset();
      const a = cbCtx("tl:x");
      await transCallbackMiddleware(a.ctx, a.next);
      const b = cbCtx("tr:fix:abc", MEMBER, 55);
      await transCallbackMiddleware(b.ctx, b.next);
      expect(a.next).toHaveBeenCalled();
      expect(b.next).toHaveBeenCalled();
      expect(cb.handle).not.toHaveBeenCalled();
    });

    it("denies members when access is restricted", async () => {
      cb.handle.mockReset();
      config.trans.accessMode = "allowed";
      const { ctx, answer, next } = cbCtx("tr:sum:abc");
      await transCallbackMiddleware(ctx, next);
      expect(answer).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
      expect(cb.handle).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    });
  });
});
