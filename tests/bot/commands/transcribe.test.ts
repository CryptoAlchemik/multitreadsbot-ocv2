import type { CommandContext, Context } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRuntimeLocale, setRuntimeLocale } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  getScopeFromContext: vi.fn(),
  getTranscribeSettings: vi.fn(() => ({})),
  createTranscribeTopic: vi.fn(),
}));

vi.mock("../../../src/bot/scope.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/bot/scope.js")>();
  return { ...actual, getScopeFromContext: mocked.getScopeFromContext };
});

vi.mock("../../../src/transcribe/topic.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/transcribe/topic.js")>();
  return {
    ...actual,
    createTranscribeTopic: mocked.createTranscribeTopic,
    getTranscribeTopic: () => {
      const settings = mocked.getTranscribeSettings();
      return settings.chatId !== undefined && settings.threadId !== undefined
        ? { chatId: settings.chatId, threadId: settings.threadId }
        : null;
    },
  };
});

vi.mock("../../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { handleTranscribeCommand } from "../../../src/bot/commands/transcribe.js";
import { SCOPE_CONTEXT } from "../../../src/bot/scope.js";

function createCtx(chatType: string, isForum: boolean): CommandContext<Context> {
  return {
    chat: { id: -100123, type: chatType, is_forum: isForum },
    api: {},
    reply: vi.fn().mockResolvedValue({ message_id: 1 }),
  } as unknown as CommandContext<Context>;
}

describe("handleTranscribeCommand", () => {
  beforeEach(() => {
    setRuntimeLocale("en");
    mocked.createTranscribeTopic.mockReset();
    mocked.getTranscribeSettings.mockReturnValue({});
    mocked.getScopeFromContext.mockReturnValue({
      key: "-100123",
      chatId: -100123,
      threadId: null,
      context: SCOPE_CONTEXT.GROUP_GENERAL,
    });
  });

  afterEach(() => {
    resetRuntimeLocale();
  });

  it("creates the topic when run in the General topic of a forum group", async () => {
    mocked.createTranscribeTopic.mockResolvedValue({ chatId: -100123, threadId: 555 });
    const ctx = createCtx("supergroup", true);

    await handleTranscribeCommand(ctx);

    expect(mocked.createTranscribeTopic).toHaveBeenCalledWith(ctx.api, -100123);
  });

  it("rejects the command outside the General topic with a localized hint", async () => {
    mocked.getScopeFromContext.mockReturnValue({
      key: "-100123:42",
      chatId: -100123,
      threadId: 42,
      context: SCOPE_CONTEXT.GROUP_TOPIC,
    });
    const ctx = createCtx("supergroup", true);

    await handleTranscribeCommand(ctx);

    expect(mocked.createTranscribeTopic).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("/whisper"));
  });

  it("rejects the command in a non-forum group", async () => {
    const ctx = createCtx("group", false);

    await handleTranscribeCommand(ctx);

    expect(mocked.createTranscribeTopic).not.toHaveBeenCalled();
  });

  it("does not create a second topic when one already exists and replies with its link", async () => {
    mocked.getTranscribeSettings.mockReturnValue({ chatId: -100123, threadId: 555 });
    const ctx = createCtx("supergroup", true);

    await handleTranscribeCommand(ctx);

    expect(mocked.createTranscribeTopic).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(
      "📝 The transcriptions topic already exists: https://t.me/c/123/555",
    );
  });

  it("links the existing topic by username when the chat has one", async () => {
    mocked.getTranscribeSettings.mockReturnValue({ chatId: -100123, threadId: 555 });
    const ctx = createCtx("supergroup", true);
    (ctx.chat as { username?: string }).username = "mygroup";

    await handleTranscribeCommand(ctx);

    expect(ctx.reply).toHaveBeenCalledWith(
      "📝 The transcriptions topic already exists: https://t.me/mygroup/555",
    );
  });

  it("falls back to the plain notice when the existing topic cannot be linked", async () => {
    mocked.getTranscribeSettings.mockReturnValue({ chatId: 123, threadId: 555 });
    const ctx = createCtx("supergroup", true);
    ctx.chat.id = 123;

    await handleTranscribeCommand(ctx);

    expect(mocked.createTranscribeTopic).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith("📝 The transcriptions topic already exists.");
  });
});
