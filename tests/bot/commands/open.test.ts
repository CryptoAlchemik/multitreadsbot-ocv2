import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  scanDirectoryMock: vi.fn(),
  pathToDisplayPathMock: vi.fn((value: string) => value.replace("/home/user", "~")),
  buildEntryLabelMock: vi.fn((entry: { name: string }) => `📁 ${entry.name}`),
  buildTreeHeaderMock: vi.fn((display: string) => `📂 ${display}`),
  isScanErrorMock: vi.fn(
    (result: unknown) => typeof result === "object" && result !== null && "error" in result,
  ),
  getBrowserRootsMock: vi.fn(() => ["/home/user"]),
  isWithinAllowedRootMock: vi.fn(() => true),
  isAllowedRootMock: vi.fn(() => false),
  ensureActiveInlineMenuMock: vi.fn().mockResolvedValue(true),
  replyWithInlineMenuMock: vi.fn().mockResolvedValue(42),
  appendInlineMenuCancelButtonMock: vi.fn((keyboard: unknown) => keyboard),
  upsertSessionDirectoryMock: vi.fn().mockResolvedValue(undefined),
  getProjectByWorktreeMock: vi.fn().mockResolvedValue({
    id: "proj-1",
    worktree: "/home/user/my-project",
    name: "my-project",
  }),
  switchToProjectMock: vi.fn().mockResolvedValue({ keyboard: [[{ text: "mock" }]] }),
  getProjectLockStateMock: vi.fn(() => ({ locked: false })),
  getClientForScopeMock: vi.fn(),
  mkdirMock: vi.fn().mockResolvedValue(undefined),
  retagProjectTopicsMock: vi.fn().mockResolvedValue({ updated: 2, failed: 0 }),
}));

vi.mock("node:fs/promises", () => ({
  mkdir: mocked.mkdirMock,
  writeFile: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../../src/topic/title-sync.js", () => ({
  retagProjectTopics: mocked.retagProjectTopicsMock,
}));

vi.mock("../../../src/bot/utils/file-tree.js", () => ({
  pathToDisplayPath: mocked.pathToDisplayPathMock,
  scanDirectory: mocked.scanDirectoryMock,
  buildEntryLabel: mocked.buildEntryLabelMock,
  buildTreeHeader: mocked.buildTreeHeaderMock,
  isScanError: mocked.isScanErrorMock,
  MAX_ENTRIES_PER_PAGE: 8,
}));

vi.mock("../../../src/bot/utils/browser-roots.js", () => ({
  getBrowserRoots: mocked.getBrowserRootsMock,
  isWithinAllowedRoot: mocked.isWithinAllowedRootMock,
  isAllowedRoot: mocked.isAllowedRootMock,
}));

vi.mock("../../../src/bot/handlers/inline-menu.js", () => ({
  activateInlineMenu: vi.fn(),
  appendInlineMenuCancelButton: mocked.appendInlineMenuCancelButtonMock,
  ensureActiveInlineMenu: mocked.ensureActiveInlineMenuMock,
  replyWithInlineMenu: mocked.replyWithInlineMenuMock,
}));

vi.mock("../../../src/session/cache-manager.js", () => ({
  upsertSessionDirectory: mocked.upsertSessionDirectoryMock,
  __resetSessionDirectoryCacheForTests: vi.fn(),
}));

vi.mock("../../../src/project/manager.js", () => ({
  getProjectByWorktree: mocked.getProjectByWorktreeMock,
}));

vi.mock("../../../src/server/client-scope.js", () => ({
  getClientForScope: mocked.getClientForScopeMock,
}));

vi.mock("../../../src/bot/utils/switch-project.js", () => ({
  switchToProject: mocked.switchToProjectMock,
}));

vi.mock("../../../src/bot/commands/projects.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/bot/commands/projects.js")>();
  return {
    ...actual,
    getProjectLockState: mocked.getProjectLockStateMock,
  };
});

vi.mock("../../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  clearOpenPathIndex,
  handleOpenCallback,
  handleOpenTextInput,
  openCommand,
} from "../../../src/bot/commands/open.js";
import { interactionManager } from "../../../src/interaction/manager.js";
import {
  __resetSettingsForTests,
  getProjectTag,
  setCurrentProject,
  setProjectTag,
} from "../../../src/settings/manager.js";

function createTextContext(text: string): Context {
  return {
    chat: { id: 123, type: "supergroup" },
    message: { text, message_thread_id: 7 },
    reply: vi.fn().mockResolvedValue({ message_id: 50 }),
    api: {
      editMessageText: vi.fn().mockResolvedValue(undefined),
    },
  } as unknown as Context;
}

function createCommandContext(): Context {
  return {
    chat: { id: 123, type: "supergroup" },
    reply: vi.fn().mockResolvedValue({ message_id: 42 }),
  } as unknown as Context;
}

function createCallbackContext(data: string, messageId: number = 42): Context {
  return {
    chat: { id: 123, type: "supergroup" },
    callbackQuery: {
      data,
      message: { message_id: messageId, message_thread_id: 7 },
    } as Context["callbackQuery"],
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    editMessageText: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue(undefined),
    api: {},
  } as unknown as Context;
}

function makeScanResult(
  entries: Array<{ name: string; fullPath: string }>,
  currentPath: string,
  hasParent: boolean = true,
  page: number = 0,
) {
  return {
    entries,
    totalCount: entries.length,
    page,
    currentPath,
    displayPath: currentPath.replace("/home/user", "~"),
    hasParent,
    parentPath: hasParent ? currentPath.replace(/\/[^/]+$/, "") || "/" : null,
  };
}

describe("bot/commands/open", () => {
  beforeEach(() => {
    clearOpenPathIndex();
    interactionManager.clear("test", "123:7");
    __resetSettingsForTests();
    mocked.mkdirMock.mockReset().mockResolvedValue(undefined);
    mocked.retagProjectTopicsMock.mockReset().mockResolvedValue({ updated: 2, failed: 0 });
    mocked.scanDirectoryMock.mockReset();
    mocked.getBrowserRootsMock.mockReset().mockReturnValue(["/home/user"]);
    mocked.isWithinAllowedRootMock.mockReset().mockReturnValue(true);
    mocked.isAllowedRootMock.mockReset().mockReturnValue(false);
    mocked.ensureActiveInlineMenuMock.mockReset().mockResolvedValue(true);
    mocked.replyWithInlineMenuMock.mockReset().mockResolvedValue(42);
    mocked.upsertSessionDirectoryMock.mockReset().mockResolvedValue(undefined);
    mocked.getProjectByWorktreeMock.mockReset().mockResolvedValue({
      id: "proj-1",
      worktree: "/home/user/my-project",
      name: "my-project",
    });
    mocked.getClientForScopeMock.mockReset().mockResolvedValue({
      client: { project: { list: vi.fn() } },
      serverId: "staging",
      server: { name: "Staging Server" },
    });
    mocked.switchToProjectMock.mockReset().mockResolvedValue({ keyboard: [[{ text: "mock" }]] });
    mocked.getProjectLockStateMock.mockReset().mockReturnValue({ locked: false });
  });

  it("shows a directory browser when a single root is configured", async () => {
    mocked.scanDirectoryMock.mockResolvedValue(
      makeScanResult([{ name: "projects", fullPath: "/home/user/projects" }], "/home/user"),
    );

    const ctx = createCommandContext();
    await openCommand(ctx as never);

    expect(mocked.scanDirectoryMock).toHaveBeenCalledWith("/home/user", 0);
    expect(mocked.replyWithInlineMenuMock).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ menuKind: "open" }),
    );
  });

  it("opens the directory browser through the selected scope server", async () => {
    mocked.scanDirectoryMock.mockResolvedValue(makeScanResult([], "/home/user"));

    await openCommand(createCommandContext() as never);

    expect(mocked.getClientForScopeMock).toHaveBeenCalledWith("chat:123");
  });

  it("shows the selected server in the directory browser", async () => {
    mocked.scanDirectoryMock.mockResolvedValue(makeScanResult([], "/home/user"));

    await openCommand(createCommandContext() as never);

    expect(mocked.replyWithInlineMenuMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ text: expect.stringContaining("Staging Server") }),
    );
  });

  it("opens the first configured root when multiple roots are configured", async () => {
    mocked.getBrowserRootsMock.mockReturnValue(["/home/user", "/opt/repos"]);
    mocked.scanDirectoryMock.mockResolvedValue(
      makeScanResult([{ name: "projects", fullPath: "/home/user/projects" }], "/home/user"),
    );

    const ctx = createCommandContext();
    await openCommand(ctx as never);

    expect(mocked.scanDirectoryMock).toHaveBeenCalledWith("/home/user", 0);
    expect(mocked.replyWithInlineMenuMock).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ menuKind: "open" }),
    );
  });

  it("prefixes project folders with their assigned tag in the browser", async () => {
    await setProjectTag("staging", "/home/user/tagged", "❤️");
    await setProjectTag("other", "/home/user/foreign", "🔥");
    mocked.scanDirectoryMock.mockResolvedValue(
      makeScanResult(
        [
          { name: "tagged", fullPath: "/home/user/tagged" },
          { name: "plain", fullPath: "/home/user/plain" },
          { name: "foreign", fullPath: "/home/user/foreign" },
        ],
        "/home/user",
      ),
    );

    await openCommand(createCommandContext() as never);

    const { keyboard } = mocked.replyWithInlineMenuMock.mock.calls[0][1] as {
      keyboard: { inline_keyboard: Array<Array<{ text: string }>> };
    };
    const labels = keyboard.inline_keyboard.map((row) => row[0].text);
    expect(labels).toContain("❤️ 📁 tagged");
    expect(labels).toContain("📁 plain");
    expect(labels).toContain("📁 foreign");
  });

  it("blocks in locked project scopes", async () => {
    mocked.getProjectLockStateMock.mockReturnValue({
      locked: true,
      messageKey: "projects.locked.topic_scope",
    });

    const ctx = createCommandContext();
    await openCommand(ctx as never);

    expect(ctx.reply).toHaveBeenCalledWith(t("projects.locked.topic_scope"), {});
  });

  it("returns false for non-open callback data", async () => {
    await expect(handleOpenCallback(createCallbackContext("project:abc"))).resolves.toBe(false);
  });

  it("shows root selection on open:roots callback", async () => {
    mocked.getBrowserRootsMock.mockReturnValue(["/home/user", "/opt/repos"]);
    const ctx = createCallbackContext("open:roots");

    await expect(handleOpenCallback(ctx)).resolves.toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith();
    expect(ctx.editMessageText).toHaveBeenCalled();
  });

  it("denies navigation outside allowed roots", async () => {
    mocked.isWithinAllowedRootMock.mockReturnValue(false);
    const ctx = createCallbackContext("open:nav:/etc");

    await expect(handleOpenCallback(ctx)).resolves.toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("open.access_denied") });
  });

  it("navigates into a directory", async () => {
    mocked.scanDirectoryMock.mockResolvedValue(
      makeScanResult(
        [{ name: "my-app", fullPath: "/home/user/projects/my-app" }],
        "/home/user/projects",
      ),
    );
    const ctx = createCallbackContext("open:nav:/home/user/projects");

    await expect(handleOpenCallback(ctx)).resolves.toBe(true);
    expect(mocked.scanDirectoryMock).toHaveBeenCalledWith("/home/user/projects", 0);
    expect(ctx.editMessageText).toHaveBeenCalled();
  });

  it("handles pagination callbacks", async () => {
    mocked.scanDirectoryMock.mockResolvedValue(
      makeScanResult([{ name: "z-dir", fullPath: "/home/user/z-dir" }], "/home/user"),
    );
    const ctx = createCallbackContext("open:pg:/home/user|1");

    await expect(handleOpenCallback(ctx)).resolves.toBe(true);
    expect(mocked.scanDirectoryMock).toHaveBeenCalledWith("/home/user", 1);
  });

  it("selects a directory as a project", async () => {
    const ctx = createCallbackContext("open:sel:/home/user/my-project");

    await expect(handleOpenCallback(ctx)).resolves.toBe(true);
    expect(mocked.upsertSessionDirectoryMock).toHaveBeenCalledWith(
      "/home/user/my-project",
      expect.any(Number),
    );
    expect(mocked.switchToProjectMock).toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(
      expect.stringContaining("~"),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
    expect(ctx.deleteMessage).toHaveBeenCalled();
  });

  it("formats pinned project message and pins it when selecting directory in General scope", async () => {
    const pinChatMessage = vi.fn().mockResolvedValue(true);
    const ctx = {
      chat: { id: -100123, type: "supergroup" },
      callbackQuery: {
        data: "open:sel:/var/opt/aweb-explorer",
        message: { message_id: 10 },
      },
      answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
      reply: vi.fn().mockResolvedValue({ message_id: 42 }),
      deleteMessage: vi.fn().mockResolvedValue(true),
      api: { pinChatMessage },
    } as unknown as Context;

    await expect(handleOpenCallback(ctx)).resolves.toBe(true);
    const text = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    const lines = text.split("\n");
    expect(lines[0]).toBe("📁 aweb-explorer");
    expect(lines[1]).toBe("📂 /var/opt/aweb-explorer");
    expect(pinChatMessage).toHaveBeenCalledWith(-100123, 42, { disable_notification: true });
  });

  it("uses the callback scope client when selecting a directory", async () => {
    const ctx = createCallbackContext("open:sel:/home/user/my-project");
    const alternateClient = { project: { list: vi.fn() } };
    mocked.getClientForScopeMock.mockResolvedValue({
      client: alternateClient,
      serverId: "staging",
    });

    await expect(handleOpenCallback(ctx)).resolves.toBe(true);

    expect(mocked.getClientForScopeMock).toHaveBeenCalledWith("123:7");
    expect(mocked.getProjectByWorktreeMock).toHaveBeenCalledWith(
      "/home/user/my-project",
      alternateClient,
      "staging",
    );
  });

  it("shows an error when selecting a directory fails", async () => {
    mocked.getProjectByWorktreeMock.mockRejectedValue(new Error("not found"));
    const ctx = createCallbackContext("open:sel:/home/user/bad-dir");

    await expect(handleOpenCallback(ctx)).resolves.toBe(true);
    expect(ctx.reply).toHaveBeenCalledWith(t("open.select_error"), { message_thread_id: 7 });
  });

  it("answers the select callback before the slow project lookup", async () => {
    const order: string[] = [];
    const ctx = createCallbackContext("open:sel:/home/user/my-project");
    vi.mocked(ctx.answerCallbackQuery).mockImplementation(async () => {
      order.push("answer");
      return true;
    });
    mocked.getProjectByWorktreeMock.mockImplementation(async () => {
      order.push("lookup");
      return { id: "p1", worktree: "/home/user/my-project" };
    });

    await expect(handleOpenCallback(ctx)).resolves.toBe(true);

    expect(order.slice(0, 2)).toEqual(["answer", "lookup"]);
  });

  it("still selects the project and offers the tag when the callback query expired", async () => {
    const ctx = createCallbackContext("open:sel:/home/user/my-project");
    vi.mocked(ctx.answerCallbackQuery).mockRejectedValue(
      new Error("400: Bad Request: query is too old and response timeout expired"),
    );

    await expect(handleOpenCallback(ctx)).resolves.toBe(true);

    expect(mocked.switchToProjectMock).toHaveBeenCalled();
    expect(ctx.reply).not.toHaveBeenCalledWith(t("open.select_error"), expect.anything());
    expect(ctx.reply).toHaveBeenLastCalledWith(
      t("open.tag_offer", { current: t("open.tag_none") }),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
  });

  describe("create folder", () => {
    async function startFolderPrompt(): Promise<Context> {
      const ctx = createCallbackContext("open:new:/home/user/projects");
      await expect(handleOpenCallback(ctx)).resolves.toBe(true);
      return ctx;
    }

    it("asks for a folder name instead of creating one immediately", async () => {
      const ctx = await startFolderPrompt();

      expect(mocked.mkdirMock).not.toHaveBeenCalled();
      expect(ctx.editMessageText).toHaveBeenCalledWith(
        t("open.folder_name_prompt", { parent: "/home/user/projects".replace("/home/user", "~") }),
        expect.anything(),
      );
      expect(interactionManager.getSnapshot("123:7")?.metadata.stage).toBe("open:folder_name");
    });

    it("creates the folder with the typed name and restores the browser", async () => {
      mocked.scanDirectoryMock.mockResolvedValue(makeScanResult([], "/home/user/projects"));
      await startFolderPrompt();

      const textCtx = createTextContext("my-app");
      await expect(handleOpenTextInput(textCtx)).resolves.toBe(true);

      expect(mocked.mkdirMock).toHaveBeenCalledWith("/home/user/projects/my-app", {
        recursive: false,
      });
      expect(textCtx.api.editMessageText).toHaveBeenCalledWith(
        123,
        42,
        expect.any(String),
        expect.anything(),
      );
      expect(interactionManager.getSnapshot("123:7")).toBeNull();
    });

    it("rejects invalid folder names and keeps waiting", async () => {
      await startFolderPrompt();

      const textCtx = createTextContext("../evil");
      await expect(handleOpenTextInput(textCtx)).resolves.toBe(true);

      expect(mocked.mkdirMock).not.toHaveBeenCalled();
      expect(textCtx.reply).toHaveBeenCalledWith(t("open.folder_name_invalid"), expect.anything());
      expect(interactionManager.getSnapshot("123:7")?.metadata.stage).toBe("open:folder_name");
    });

    it("reports an existing folder and keeps waiting", async () => {
      await startFolderPrompt();
      mocked.mkdirMock.mockRejectedValue(Object.assign(new Error("exists"), { code: "EEXIST" }));

      const textCtx = createTextContext("dup");
      await expect(handleOpenTextInput(textCtx)).resolves.toBe(true);

      expect(textCtx.reply).toHaveBeenCalledWith(
        t("open.folder_exists", { name: "dup" }),
        expect.anything(),
      );
      expect(interactionManager.getSnapshot("123:7")?.metadata.stage).toBe("open:folder_name");
    });

    it("ignores text when no open input is pending", async () => {
      await expect(handleOpenTextInput(createTextContext("hello"))).resolves.toBe(false);
    });
  });

  describe("project tag", () => {
    const project = { id: "proj-1", worktree: "/home/user/my-project", serverId: "staging" };

    async function startTagPrompt(): Promise<void> {
      setCurrentProject(project, "123:7");
      await expect(handleOpenCallback(createCallbackContext("open:tag"))).resolves.toBe(true);
    }

    it("offers a tag button after the project is selected", async () => {
      const ctx = createCallbackContext("open:sel:/home/user/my-project");
      mocked.getProjectByWorktreeMock.mockResolvedValue({ ...project, name: "my-project" });

      await handleOpenCallback(ctx);

      expect(ctx.reply).toHaveBeenLastCalledWith(
        t("open.tag_offer", { current: t("open.tag_none") }),
        expect.objectContaining({ reply_markup: expect.anything() }),
      );
    });

    it("saves the tag for new sessions only without renaming topics", async () => {
      await startTagPrompt();

      const textCtx = createTextContext("❤️");
      await expect(handleOpenTextInput(textCtx)).resolves.toBe(true);
      expect(interactionManager.getSnapshot("123:7")?.metadata.stage).toBe("open:tag_scope");

      const scopeCtx = createCallbackContext("open:tag_new");
      await expect(handleOpenCallback(scopeCtx)).resolves.toBe(true);

      expect(getProjectTag("staging", project.worktree)).toBe("❤️");
      expect(mocked.retagProjectTopicsMock).not.toHaveBeenCalled();
    });

    it("renames existing topics when applied to new and existing sessions", async () => {
      await startTagPrompt();
      await handleOpenTextInput(createTextContext("🔥"));

      const scopeCtx = createCallbackContext("open:tag_all");
      const editMessageText = vi.fn().mockResolvedValue(undefined);
      (scopeCtx as unknown as { api: unknown }).api = { editMessageText };
      await handleOpenCallback(scopeCtx);

      expect(getProjectTag("staging", project.worktree)).toBe("🔥");
      expect(scopeCtx.editMessageText).toHaveBeenCalledWith(
        t("open.tag_progress", { project: "~/my-project" }),
      );
      await vi.waitFor(() => {
        expect(mocked.retagProjectTopicsMock).toHaveBeenCalledWith(
          scopeCtx.api,
          "staging",
          project.worktree,
          undefined,
          "🔥",
        );
        expect(editMessageText).toHaveBeenCalledWith(
          123,
          42,
          t("open.tag_saved_all", { project: "~/my-project", tag: "🔥", updated: 2, failed: 0 }),
        );
      });
    });

    it("does not block the callback while existing topics are renamed", async () => {
      await startTagPrompt();
      await handleOpenTextInput(createTextContext("🔥"));
      mocked.retagProjectTopicsMock.mockReturnValue(new Promise(() => {}));

      const scopeCtx = createCallbackContext("open:tag_all");
      (scopeCtx as unknown as { api: unknown }).api = { editMessageText: vi.fn() };

      await expect(handleOpenCallback(scopeCtx)).resolves.toBe(true);
    });

    it("rejects multi-line tags", async () => {
      await startTagPrompt();

      const textCtx = createTextContext("a\nb");
      await handleOpenTextInput(textCtx);

      expect(textCtx.reply).toHaveBeenCalledWith(t("open.tag_invalid"), expect.anything());
      expect(interactionManager.getSnapshot("123:7")?.metadata.stage).toBe("open:tag");
    });
  });

  it("invalidates indexed paths after reset", async () => {
    const longPath = `/home/user/${"a".repeat(60)}`;
    mocked.scanDirectoryMock.mockResolvedValue(
      makeScanResult([{ name: "a".repeat(60), fullPath: longPath }], "/home/user"),
    );

    const ctx = createCommandContext();
    await openCommand(ctx as never);

    const [, options] = mocked.replyWithInlineMenuMock.mock.calls[0];
    const callbackData = options.keyboard.inline_keyboard[0][0].callback_data as string;

    expect(callbackData).toMatch(/open:nav:#\d+/);

    clearOpenPathIndex();
    await expect(handleOpenCallback(createCallbackContext(callbackData))).resolves.toBe(false);
  });
});
