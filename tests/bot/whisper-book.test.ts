import type { CommandContext, Context } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRuntimeLocale, setRuntimeLocale } from "../../src/i18n/index.js";
import { SCOPE_CONTEXT } from "../../src/bot/scope.js";
import { resetBookProgressState, getBookByThread } from "../../src/book/progress.js";

const mocked = vi.hoisted(() => ({
  getScopeFromContext: vi.fn(),
  getClientForScope: vi.fn(),
  getCurrentProject: vi.fn(),
  setCurrentProject: vi.fn(),
  setCurrentSession: vi.fn(),
  registerTopicSessionBinding: vi.fn(),
}));

vi.mock("../../src/bot/scope.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/bot/scope.js")>();
  return { ...actual, getScopeFromContext: mocked.getScopeFromContext };
});

vi.mock("../../src/server/client-scope.js", () => ({
  getClientForScope: mocked.getClientForScope,
}));

vi.mock("../../src/settings/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/manager.js")>();
  return {
    ...actual,
    getCurrentProject: mocked.getCurrentProject,
    setCurrentProject: mocked.setCurrentProject,
  };
});

vi.mock("../../src/session/manager.js", () => ({
  setCurrentSession: mocked.setCurrentSession,
}));

vi.mock("../../src/topic/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/topic/manager.js")>();
  return {
    ...actual,
    registerTopicSessionBinding: mocked.registerTopicSessionBinding,
  };
});

vi.mock("../../src/keyboard/manager.js", () => ({
  keyboardManager: { initialize: vi.fn() },
}));

vi.mock("../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { handleWhisperBookCommand } from "../../src/bot/commands/whisper-book.js";

function createCtx(chatType: string, isForum: boolean): CommandContext<Context> {
  return {
    chat: { id: -100123, type: chatType, is_forum: isForum, username: "mygroup" },
    from: { id: 777 },
    match: "",
    api: {
      createForumTopic: vi.fn().mockResolvedValue({ message_thread_id: 888 }),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 1 }),
    },
    reply: vi.fn().mockResolvedValue({ message_id: 2 }),
  } as unknown as CommandContext<Context>;
}

describe("handleWhisperBookCommand", () => {
  beforeEach(() => {
    setRuntimeLocale("en");
    resetBookProgressState();
    vi.clearAllMocks();

    mocked.getScopeFromContext.mockReturnValue({
      key: "-100123",
      chatId: -100123,
      threadId: null,
      context: SCOPE_CONTEXT.GROUP_GENERAL,
    });

    mocked.getClientForScope.mockResolvedValue({
      serverId: "default",
      client: {
        session: {
          create: vi.fn().mockResolvedValue({ id: "ses_123", title: "New Session" }),
        },
      },
    });

    mocked.getCurrentProject.mockReturnValue({
      id: "proj_1",
      worktree: "/var/opt/my-project",
    });
  });

  afterEach(() => {
    resetRuntimeLocale();
    resetBookProgressState();
  });

  it("rejects non-forum chat with localized hint", async () => {
    const ctx = createCtx("group", false);
    await handleWhisperBookCommand(ctx);
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("Run /whisper_book in the General topic"));
  });

  it("rejects when run in a sub-topic instead of General", async () => {
    mocked.getScopeFromContext.mockReturnValue({
      key: "-100123:55",
      chatId: -100123,
      threadId: 55,
      context: SCOPE_CONTEXT.GROUP_TOPIC,
    });

    const ctx = createCtx("supergroup", true);
    await handleWhisperBookCommand(ctx);
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("Run /whisper_book in the General topic"));
  });

  it("rejects when no project is selected", async () => {
    mocked.getCurrentProject.mockReturnValue(null);
    const ctx = createCtx("supergroup", true);
    await handleWhisperBookCommand(ctx);
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("No OpenCode project selected"));
  });

  it("creates a forum topic and awaiting_file book state without any OpenCode session", async () => {
    const sessionCreate = vi.fn();
    mocked.getClientForScope.mockResolvedValue({ serverId: "default", client: { session: { create: sessionCreate } } });
    const ctx = createCtx("supergroup", true);
    await handleWhisperBookCommand(ctx);

    expect(ctx.api.createForumTopic).toHaveBeenCalledWith(-100123, expect.any(String), expect.anything());
    expect(sessionCreate).not.toHaveBeenCalled();
    expect(mocked.setCurrentSession).not.toHaveBeenCalled();
    expect(mocked.registerTopicSessionBinding).not.toHaveBeenCalled();

    const book = getBookByThread(-100123, 888);
    expect(book).toBeDefined();
    expect(book?.userId).toBe(777);
    expect(book?.status).toBe("awaiting_file");
    expect(book?.sessionId).toBeUndefined();

    expect(ctx.api.sendMessage).toHaveBeenCalledWith(
      -100123,
      expect.stringContaining("Send your book file here"),
      expect.objectContaining({ message_thread_id: 888 }),
    );

    expect(ctx.reply).toHaveBeenCalledWith(
      expect.stringContaining("Created audiobook session:"),
    );
  });
});
