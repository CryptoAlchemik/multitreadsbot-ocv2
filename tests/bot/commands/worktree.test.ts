import type { Context } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  clearAllInteractionStateMock: vi.fn(),
  currentProject: { id: "project-1", worktree: "/repo", name: "Repo" } as {
    id: string;
    worktree: string;
    name?: string;
  } | null,
  ensureActiveInlineMenuMock: vi.fn().mockResolvedValue(true),
  getCurrentProjectMock: vi.fn(),
  getGitWorktreeContextMock: vi.fn(),
  getProjectByWorktreeMock: vi.fn(),
  getClientForScopeMock: vi.fn(),
  getScopeFromContextMock: vi.fn(),
  getScopeKeyFromContextMock: vi.fn(() => "chat-123:7"),
  getThreadSendOptionsMock: vi.fn(() => ({ message_thread_id: 7 })),
  replyWithInlineMenuMock: vi.fn(),
  switchToProjectMock: vi.fn().mockResolvedValue({ inline_keyboard: [] }),
  upsertSessionDirectoryMock: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../../src/settings/manager.js", () => ({
  getCurrentProject: mocked.getCurrentProjectMock,
}));

vi.mock("../../../src/git/worktree.js", () => ({
  getGitWorktreeContext: mocked.getGitWorktreeContextMock,
}));

vi.mock("../../../src/bot/handlers/inline-menu.js", () => ({
  appendInlineMenuCancelButton: vi.fn((keyboard: unknown) => keyboard),
  ensureActiveInlineMenu: mocked.ensureActiveInlineMenuMock,
  replyWithInlineMenu: mocked.replyWithInlineMenuMock,
}));

vi.mock("../../../src/session/cache-manager.js", () => ({
  __resetSessionDirectoryCacheForTests: vi.fn(),
  upsertSessionDirectory: mocked.upsertSessionDirectoryMock,
}));

vi.mock("../../../src/project/manager.js", () => ({
  getProjectByWorktree: mocked.getProjectByWorktreeMock,
}));

vi.mock("../../../src/server/client-scope.js", () => ({
  getClientForScope: mocked.getClientForScopeMock,
  formatServerLabel: (server: { name: string }) => `Routed to server: ${server.name}`,
}));

vi.mock("../../../src/bot/utils/switch-project.js", () => ({
  switchToProject: mocked.switchToProjectMock,
}));

vi.mock("../../../src/interaction/cleanup.js", () => ({
  clearAllInteractionState: mocked.clearAllInteractionStateMock,
}));

vi.mock("../../../src/bot/scope.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/bot/scope.js")>();
  return {
    ...actual,
    getScopeFromContext: mocked.getScopeFromContextMock,
    getScopeKeyFromContext: mocked.getScopeKeyFromContextMock,
    getThreadSendOptions: mocked.getThreadSendOptionsMock,
  };
});

vi.mock("../../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { handleWorktreeCallback, worktreeCommand } from "../../../src/bot/commands/worktree.js";

function createCommandContext(): Context {
  return {
    chat: { id: 123, type: "supergroup" },
    message: { message_id: 12, message_thread_id: 7 },
    reply: vi.fn().mockResolvedValue({ message_id: 42 }),
  } as unknown as Context;
}

function createCallbackContext(data: string, messageId: number = 42): Context {
  return {
    api: {},
    callbackQuery: {
      data,
      message: { message_id: messageId, message_thread_id: 7 },
    } as Context["callbackQuery"],
    chat: { id: 123, type: "supergroup" },
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    editMessageText: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue(undefined),
  } as unknown as Context;
}

describe("bot/commands/worktree", () => {
  beforeEach(() => {
    mocked.currentProject = { id: "project-1", worktree: "/repo", name: "Repo" };
    mocked.clearAllInteractionStateMock.mockReset();
    mocked.ensureActiveInlineMenuMock.mockReset().mockResolvedValue(true);
    mocked.getCurrentProjectMock.mockReset().mockImplementation((scopeKey?: string) => {
      return scopeKey === "chat-123:7" ? mocked.currentProject : null;
    });
    mocked.getGitWorktreeContextMock.mockReset();
    mocked.getProjectByWorktreeMock.mockReset().mockResolvedValue({
      id: "project-2",
      name: "/repo-feature",
      worktree: "/repo-feature",
    });
    mocked.getClientForScopeMock.mockReset().mockResolvedValue({
      client: { project: { list: vi.fn() } },
      server: { name: "Staging" },
      serverId: "staging",
    });
    mocked.getScopeFromContextMock.mockReset().mockReturnValue({
      chatId: 123,
      context: "group_topic",
      key: "chat-123:7",
      threadId: 7,
    });
    mocked.getScopeKeyFromContextMock.mockReset().mockReturnValue("chat-123:7");
    mocked.getThreadSendOptionsMock.mockReset().mockReturnValue({ message_thread_id: 7 });
    mocked.replyWithInlineMenuMock.mockReset();
    mocked.switchToProjectMock.mockReset().mockResolvedValue({ inline_keyboard: [] });
    mocked.upsertSessionDirectoryMock.mockReset().mockResolvedValue(undefined);
  });

  it("asks to select a project first in the current topic when no scoped project is active", async () => {
    mocked.currentProject = null;

    const ctx = createCommandContext();
    await worktreeCommand(ctx as never);

    expect(mocked.getCurrentProjectMock).toHaveBeenCalledWith("chat-123:7");
    expect(ctx.reply).toHaveBeenCalledWith(t("worktree.project_not_selected"), {
      message_thread_id: 7,
    });
    expect(mocked.replyWithInlineMenuMock).not.toHaveBeenCalled();
  });

  it("shows an inline worktree menu for the scoped current repository", async () => {
    mocked.getGitWorktreeContextMock.mockResolvedValue({
      activeWorktreePath: "/repo",
      branch: "main",
      isLinkedWorktree: false,
      mainProjectPath: "/repo",
      worktrees: [
        { path: "/repo", branch: "main", isCurrent: true, isMain: true },
        { path: "/repo-feature", branch: "feature/chat", isCurrent: false, isMain: false },
      ],
    });

    const ctx = createCommandContext();
    await worktreeCommand(ctx as never);

    expect(mocked.getCurrentProjectMock).toHaveBeenCalledWith("chat-123:7");
    expect(mocked.getGitWorktreeContextMock).toHaveBeenCalledWith("/repo");
    expect(mocked.replyWithInlineMenuMock).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({
        menuKind: "worktree",
        text: expect.stringContaining("Staging"),
      }),
    );

    const keyboard = mocked.replyWithInlineMenuMock.mock.calls[0]?.[1]?.keyboard as {
      inline_keyboard: Array<Array<{ text: string }>>;
    };
    expect(keyboard.inline_keyboard[0]?.[0]?.text).toContain("1. repo [/repo]");
    expect(keyboard.inline_keyboard[1]?.[0]?.text).toContain("2. repo-feature [/repo-feature]");
  });

  it("switches to a selected linked worktree in the callback scope", async () => {
    mocked.getGitWorktreeContextMock.mockResolvedValue({
      activeWorktreePath: "/repo",
      branch: "main",
      isLinkedWorktree: false,
      mainProjectPath: "/repo",
      worktrees: [
        { path: "/repo", branch: "main", isCurrent: true, isMain: true },
        { path: "/repo-feature", branch: "feature/chat", isCurrent: false, isMain: false },
      ],
    });

    const ctx = createCallbackContext("worktree:1");
    const handled = await handleWorktreeCallback(ctx);

    expect(handled).toBe(true);
    expect(mocked.getCurrentProjectMock).toHaveBeenCalledWith("chat-123:7");
    expect(mocked.upsertSessionDirectoryMock).toHaveBeenCalledWith(
      "/repo-feature",
      expect.any(Number),
    );
    expect(mocked.getProjectByWorktreeMock).toHaveBeenCalledWith(
      "/repo-feature",
      expect.anything(),
      "staging",
    );
    expect(mocked.getClientForScopeMock).toHaveBeenCalledWith("chat-123:7");
    expect(mocked.switchToProjectMock).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ worktree: "/repo-feature" }),
      "worktree_switched",
    );
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("Staging"), {
      message_thread_id: 7,
      reply_markup: { inline_keyboard: [] },
    });
    expect(ctx.deleteMessage).toHaveBeenCalled();
  });

  it("formats pinned project message and pins it when selecting worktree in General scope", async () => {
    mocked.getScopeFromContextMock.mockReturnValue({
      chatId: -100123,
      context: "group-general",
      key: "chat:-100123",
      threadId: null,
    });
    mocked.getScopeKeyFromContextMock.mockReturnValue("chat:-100123");
    mocked.getCurrentProjectMock.mockReturnValue(mocked.currentProject);
    mocked.getThreadSendOptionsMock.mockReturnValue({});
    mocked.getGitWorktreeContextMock.mockResolvedValue({
      activeWorktreePath: "/repo",
      branch: "main",
      isLinkedWorktree: false,
      mainProjectPath: "/repo",
      worktrees: [
        { path: "/repo", branch: "main", isCurrent: true, isMain: true },
        { path: "/repo-feature", branch: "feature/chat", isCurrent: false, isMain: false },
      ],
    });

    const pinChatMessage = vi.fn().mockResolvedValue(true);
    const ctx = {
      api: { pinChatMessage },
      callbackQuery: {
        data: "worktree:1",
        message: { message_id: 10 },
      },
      chat: { id: -100123, type: "supergroup" },
      answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
      deleteMessage: vi.fn().mockResolvedValue(undefined),
      editMessageText: vi.fn().mockResolvedValue(undefined),
      reply: vi.fn().mockResolvedValue({ message_id: 42 }),
    } as unknown as Context;

    const handled = await handleWorktreeCallback(ctx);

    expect(handled).toBe(true);
    const text = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    const lines = text.split("\n");
    expect(lines[0]).toBe("📁 repo-feature");
    expect(lines[1]).toBe("📂 /repo-feature");
    expect(pinChatMessage).toHaveBeenCalledWith(-100123, 42, { disable_notification: true });
  });

  it("clears interaction state in the callback scope when the scoped project is missing", async () => {
    mocked.currentProject = null;

    const ctx = createCallbackContext("worktree:0");
    const handled = await handleWorktreeCallback(ctx);

    expect(handled).toBe(true);
    expect(mocked.clearAllInteractionStateMock).toHaveBeenCalledWith(
      "worktree_project_missing",
      "chat-123:7",
    );
    expect(ctx.reply).toHaveBeenCalledWith(t("worktree.project_not_selected"), {
      message_thread_id: 7,
    });
  });

  it("acknowledges when the selected worktree is already active", async () => {
    mocked.getGitWorktreeContextMock.mockResolvedValue({
      activeWorktreePath: "/repo",
      branch: "main",
      isLinkedWorktree: false,
      mainProjectPath: "/repo",
      worktrees: [
        { path: "/repo", branch: "main", isCurrent: true, isMain: true },
        { path: "/repo-feature", branch: "feature/chat", isCurrent: false, isMain: false },
      ],
    });

    const ctx = createCallbackContext("worktree:0");
    const handled = await handleWorktreeCallback(ctx);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("worktree.already_selected_callback"),
    });
    expect(mocked.switchToProjectMock).not.toHaveBeenCalled();
  });
});
