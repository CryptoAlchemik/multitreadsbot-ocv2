import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { handleToolviewCallback, toolviewCommand } from "../../../src/bot/commands/toolview.js";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  getScopeToolOutputModeMock: vi.fn(),
  setToolOutputModeMock: vi.fn(),
  getCurrentProjectMock: vi.fn(),
  getProjectToolOutputModeMock: vi.fn(),
  setProjectToolOutputModeMock: vi.fn(),
}));

vi.mock("../../../src/settings/manager.js", () => ({
  DEFAULT_TOOL_OUTPUT_MODE: "full",
  TOOL_OUTPUT_MODES: ["full", "short", "off"],
  getScopeToolOutputMode: mocked.getScopeToolOutputModeMock,
  setToolOutputMode: mocked.setToolOutputModeMock,
  getCurrentProject: mocked.getCurrentProjectMock,
  getProjectToolOutputMode: mocked.getProjectToolOutputModeMock,
  setProjectToolOutputMode: mocked.setProjectToolOutputModeMock,
}));

function topicCommandContext(threadId: number) {
  const sendMessage = vi.fn().mockResolvedValue(undefined);
  const ctx = {
    chat: { id: -100, type: "supergroup" },
    message: { text: "/toolview", message_thread_id: threadId },
    reply: vi.fn(),
    api: { sendMessage },
  } as unknown as Context;
  return { ctx, sendMessage };
}

function callbackContext(data: string, threadId: number) {
  const answerCallbackQuery = vi.fn().mockResolvedValue(undefined);
  const editMessageText = vi.fn().mockResolvedValue(undefined);
  const ctx = {
    chat: { id: -100, type: "supergroup" },
    callbackQuery: { data, message: { message_thread_id: threadId } },
    answerCallbackQuery,
    editMessageText,
  } as unknown as Context;
  return { ctx, answerCallbackQuery, editMessageText };
}

describe("bot/commands/toolview", () => {
  beforeEach(() => {
    Object.values(mocked).forEach((mock) => mock.mockReset());
    mocked.setProjectToolOutputModeMock.mockResolvedValue(undefined);
  });

  it("shows the topic mode with mode buttons and a default button", async () => {
    mocked.getScopeToolOutputModeMock.mockReturnValue("short");
    const { ctx, sendMessage } = topicCommandContext(22);

    await toolviewCommand(ctx as never);

    const [chatId, text, options] = sendMessage.mock.calls[0];
    expect(chatId).toBe(-100);
    expect(text).toContain(t("toolview.mode.short"));
    expect(options.message_thread_id).toBe(22);
    const buttons = options.reply_markup.inline_keyboard.flat();
    expect(buttons.map((button: { callback_data: string }) => button.callback_data)).toEqual([
      "toolview:full",
      "toolview:short",
      "toolview:off",
      "toolview:inherit",
    ]);
    expect(buttons[1].text.startsWith("✅")).toBe(true);
    expect(buttons[3].text.startsWith("✅")).toBe(false);
  });

  it("marks the default button and shows the inherited project mode", async () => {
    mocked.getScopeToolOutputModeMock.mockReturnValue(undefined);
    mocked.getCurrentProjectMock.mockReturnValue({ serverId: "s1", worktree: "/repo", id: "p" });
    mocked.getProjectToolOutputModeMock.mockReturnValue("off");
    const { ctx, sendMessage } = topicCommandContext(22);

    await toolviewCommand(ctx as never);

    const [, text, options] = sendMessage.mock.calls[0];
    expect(text).toContain(t("toolview.current.inherited", { mode: t("toolview.mode.off") }));
    const buttons = options.reply_markup.inline_keyboard.flat();
    expect(buttons[3].text.startsWith("✅")).toBe(true);
  });

  it("stores the selected mode for the topic scope", async () => {
    mocked.getScopeToolOutputModeMock.mockReturnValue("off");
    const { ctx, answerCallbackQuery } = callbackContext("toolview:off", 22);

    const handled = await handleToolviewCallback(ctx);

    expect(handled).toBe(true);
    expect(mocked.setToolOutputModeMock).toHaveBeenCalledWith("off", expect.any(String));
    expect(mocked.setProjectToolOutputModeMock).not.toHaveBeenCalled();
    expect(answerCallbackQuery).toHaveBeenCalled();
  });

  it("clears the topic mode when default is chosen", async () => {
    const { ctx } = callbackContext("toolview:inherit", 22);

    await handleToolviewCallback(ctx);

    expect(mocked.setToolOutputModeMock).toHaveBeenCalledWith(undefined, expect.any(String));
  });

  it("applies the mode to the current project when used in General", async () => {
    mocked.getCurrentProjectMock.mockReturnValue({ serverId: "s1", worktree: "/repo", id: "p" });
    const { ctx } = callbackContext("toolview:short", 1);

    await handleToolviewCallback(ctx);

    expect(mocked.setProjectToolOutputModeMock).toHaveBeenCalledWith("s1", "/repo", "short");
    expect(mocked.setToolOutputModeMock).not.toHaveBeenCalled();
  });

  it("ignores unrelated and invalid callbacks", async () => {
    const other = { callbackQuery: { data: "tts:say:1" } } as unknown as Context;
    const invalid = { callbackQuery: { data: "toolview:nope" } } as unknown as Context;

    expect(await handleToolviewCallback(other)).toBe(false);
    expect(await handleToolviewCallback(invalid)).toBe(false);
    expect(mocked.setToolOutputModeMock).not.toHaveBeenCalled();
  });
});
