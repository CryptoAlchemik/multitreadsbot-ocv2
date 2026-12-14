import type { CommandContext, Context } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SCOPE_CONTEXT } from "../../../src/bot/scope.js";

const mocked = vi.hoisted(() => ({
  getScopeFromContext: vi.fn(),
  getClientForScope: vi.fn(),
  getCurrentProject: vi.fn(),
  handleAllBooksCommand: vi.fn(),
  sessionCreate: vi.fn(),
}));

vi.mock("../../../src/bot/scope.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/bot/scope.js")>();
  return { ...actual, getScopeFromContext: mocked.getScopeFromContext };
});

vi.mock("../../../src/server/client-scope.js", () => ({
  getClientForScope: mocked.getClientForScope,
}));

vi.mock("../../../src/settings/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/settings/manager.js")>();
  return { ...actual, getCurrentProject: mocked.getCurrentProject, setCurrentProject: vi.fn() };
});

vi.mock("../../../src/session/manager.js", () => ({ setCurrentSession: vi.fn() }));

vi.mock("../../../src/topic/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/topic/manager.js")>();
  return { ...actual, registerTopicSessionBinding: vi.fn() };
});

vi.mock("../../../src/keyboard/manager.js", () => ({ keyboardManager: { initialize: vi.fn() } }));

vi.mock("../../../src/bot/commands/all-books.js", () => ({
  handleAllBooksCommand: mocked.handleAllBooksCommand,
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { handleWhisperBookCommand } from "../../../src/bot/commands/whisper-book.js";
import { resetBookProgressState } from "../../../src/book/progress.js";

function createCtx(match: string): CommandContext<Context> {
  return {
    chat: { id: -100123, type: "supergroup", is_forum: true, username: "mygroup" },
    from: { id: 777 },
    match,
    api: {
      createForumTopic: vi.fn().mockResolvedValue({ message_thread_id: 888 }),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 1 }),
    },
    reply: vi.fn().mockResolvedValue({ message_id: 2 }),
  } as unknown as CommandContext<Context>;
}

describe("/whisper_book all", () => {
  beforeEach(() => {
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
      client: { session: { create: mocked.sessionCreate.mockResolvedValue({ id: "ses_1" }) } },
    });
    mocked.getCurrentProject.mockReturnValue({ id: "proj_1", worktree: "/var/opt/my-project" });
  });

  it.each(["all", "  ALL  ", "All"])("routes the argument %j to the listing without a session or topic", async (arg) => {
    const ctx = createCtx(arg);
    await handleWhisperBookCommand(ctx);

    expect(mocked.handleAllBooksCommand).toHaveBeenCalledTimes(1);
    expect(mocked.handleAllBooksCommand).toHaveBeenCalledWith(ctx);
    expect(mocked.sessionCreate).not.toHaveBeenCalled();
    expect(ctx.api.createForumTopic).not.toHaveBeenCalled();
  });

  it.each(["", "all books", "allx", "my book"])("keeps the old behaviour for the argument %j", async (arg) => {
    const ctx = createCtx(arg);
    await handleWhisperBookCommand(ctx);

    expect(mocked.handleAllBooksCommand).not.toHaveBeenCalled();
    expect(ctx.api.createForumTopic).toHaveBeenCalledTimes(1);
  });
});
