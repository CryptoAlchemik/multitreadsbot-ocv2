import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { t } from "../../../src/i18n/index.js";
import { handleProjectSelect } from "../../../src/bot/commands/projects.js";

const mocked = vi.hoisted(() => ({
  getProjectsMock: vi.fn(),
  ensureActiveInlineMenuMock: vi.fn(),
  clearAllInteractionStateMock: vi.fn(),
  switchToProjectMock: vi.fn(),
}));

vi.mock("../../../src/bot/utils/switch-project.js", () => ({
  switchToProject: mocked.switchToProjectMock,
}));

vi.mock("../../../src/server/client-scope.js", () => ({
  getClientForScope: async () => ({ client: {}, serverId: "local", server: {} }),
}));

vi.mock("../../../src/server/labels.js", () => ({
  formatServerLabel: () => "server: local",
}));

vi.mock("../../../src/project/manager.js", () => ({
  getProjects: mocked.getProjectsMock,
}));

vi.mock("../../../src/bot/handlers/inline-menu.js", () => ({
  appendInlineMenuCancelButton: vi.fn(),
  ensureActiveInlineMenu: mocked.ensureActiveInlineMenuMock,
  replyWithInlineMenu: vi.fn(),
}));

vi.mock("../../../src/interaction/cleanup.js", () => ({
  clearAllInteractionState: mocked.clearAllInteractionStateMock,
}));

function createCallbackContext(data: string, threadId?: number): Context {
  return {
    chat: threadId ? ({ id: 123, type: "supergroup" } as Context["chat"]) : undefined,
    callbackQuery: {
      data,
      ...(threadId
        ? {
            message: {
              message_thread_id: threadId,
            },
          }
        : {}),
    } as Context["callbackQuery"],
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    editMessageText: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue(undefined),
  } as unknown as Context;
}

describe("bot/commands/projects handleProjectSelect", () => {
  beforeEach(() => {
    mocked.getProjectsMock.mockReset();
    mocked.ensureActiveInlineMenuMock.mockReset();
    mocked.clearAllInteractionStateMock.mockReset();
    mocked.ensureActiveInlineMenuMock.mockResolvedValue(true);
    mocked.switchToProjectMock.mockReset();
    mocked.switchToProjectMock.mockResolvedValue({ keyboard: [] });
  });

  function createGeneralSelectContext(data: string) {
    const pinChatMessage = vi.fn().mockResolvedValue(true);
    const ctx = {
      chat: { id: -100123, type: "supergroup" },
      callbackQuery: { data, message: { message_id: 10 } },
      answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
      reply: vi.fn().mockResolvedValue({ message_id: 42 }),
      deleteMessage: vi.fn().mockResolvedValue(true),
      api: { pinChatMessage },
    } as unknown as Context;
    return { ctx, pinChatMessage };
  }

  it("shows project name then worktree path and pins the message in General", async () => {
    const { ctx, pinChatMessage } = createGeneralSelectContext("project:p1");
    mocked.getProjectsMock.mockResolvedValue([
      { id: "p1", name: "My project", worktree: "/srv/my-project" },
    ]);

    const handled = await handleProjectSelect(ctx);

    expect(handled).toBe(true);
    const text = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    const lines = text.split("\n");
    expect(lines[0]).toBe("📁 My project");
    expect(lines[1]).toBe("📂 /srv/my-project");
    expect(pinChatMessage).toHaveBeenCalledWith(-100123, 42, { disable_notification: true });
  });

  it("extracts the repo name when project name is a full path", async () => {
    const { ctx } = createGeneralSelectContext("project:p1");
    mocked.getProjectsMock.mockResolvedValue([
      { id: "p1", name: "/var/opt/multitreadsbot-ocv2", worktree: "/var/opt/multitreadsbot-ocv2" },
    ]);

    const handled = await handleProjectSelect(ctx);

    expect(handled).toBe(true);
    const text = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    const lines = text.split("\n");
    expect(lines[0]).toBe("📁 multitreadsbot-ocv2");
    expect(lines[1]).toBe("📂 /var/opt/multitreadsbot-ocv2");
  });

  it("still completes selection when pinning fails", async () => {
    const { ctx, pinChatMessage } = createGeneralSelectContext("project:p1");
    pinChatMessage.mockRejectedValue(new Error("not enough rights"));
    mocked.getProjectsMock.mockResolvedValue([{ id: "p1", worktree: "/srv/app" }]);

    const handled = await handleProjectSelect(ctx);

    expect(handled).toBe(true);
    expect(ctx.deleteMessage).toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledTimes(1);
  });

  it("uses callback feedback and does not send chat reply on projects:page:* load error", async () => {
    const ctx = createCallbackContext("projects:page:1");
    const pageLoadError = new Error("failed to load page");
    mocked.getProjectsMock.mockRejectedValue(pageLoadError);

    const handled = await handleProjectSelect(ctx);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("projects.page_load_error"),
    });
    expect(ctx.reply).not.toHaveBeenCalled();
    expect(mocked.clearAllInteractionStateMock).not.toHaveBeenCalled();
  });

  it("keeps project:* selection error behavior with state cleanup and chat error reply", async () => {
    const ctx = createCallbackContext("project:abc");
    mocked.getProjectsMock.mockResolvedValue([
      {
        id: "different-id",
        name: "Other project",
        worktree: "/tmp/other",
      },
    ]);

    const handled = await handleProjectSelect(ctx);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith();
    expect(ctx.reply).toHaveBeenCalledWith(t("projects.select_error"), {});
  });

  it("ignores non-project callback data", async () => {
    const ctx = createCallbackContext("variant:default");

    const handled = await handleProjectSelect(ctx);

    expect(handled).toBe(false);
    expect(ctx.answerCallbackQuery).not.toHaveBeenCalled();
    expect(ctx.reply).not.toHaveBeenCalled();
  });
});
