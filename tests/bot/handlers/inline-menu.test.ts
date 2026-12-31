import { beforeEach, describe, expect, it, vi } from "vitest";
import { Context, InlineKeyboard } from "grammy";
import { interactionManager } from "../../../src/interaction/manager.js";
import {
  appendInlineMenuCancelButton,
  ensureActiveInlineMenu,
  handleInlineMenuCancel,
  replyWithInlineMenu,
} from "../../../src/bot/handlers/inline-menu.js";
import { t } from "../../../src/i18n/index.js";
import { buildModelSelectionMenu } from "../../../src/bot/handlers/model.js";

function createReplyContext(messageId: number = 1, threadId?: number): Context {
  return {
    chat: { id: 100, type: "supergroup" },
    message:
      typeof threadId === "number"
        ? ({ message_thread_id: threadId } as Context["message"])
        : undefined,
    reply: vi.fn().mockResolvedValue({ message_id: messageId }),
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
  } as unknown as Context;
}

function createCallbackContext(data: string, messageId: number): Context {
  return {
    callbackQuery: {
      data,
      message: {
        message_id: messageId,
      },
    } as Context["callbackQuery"],
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue(undefined),
  } as unknown as Context;
}

function getCallbackData(button: unknown): string | undefined {
  if (!button || typeof button !== "object") {
    return undefined;
  }

  const maybeButton = button as { callback_data?: string };
  return maybeButton.callback_data;
}

describe("bot/handlers/inline-menu", () => {
  beforeEach(() => {
    interactionManager.clear("test_setup");
  });

  it("adds unified cancel button to inline keyboard", () => {
    const keyboard = new InlineKeyboard().text("Project A", "project:1");

    appendInlineMenuCancelButton(keyboard, "project");

    const rows = keyboard.inline_keyboard;
    const lastRow = rows[rows.length - 1];

    expect(lastRow[0]?.text).toBe(t("inline.button.cancel"));
    expect(getCallbackData(lastRow[0])).toBe("inline:cancel:project");
  });

  it("does not create empty rows when keyboard already has trailing row separator", () => {
    const keyboard = new InlineKeyboard().text("Project A", "project:1").row();

    appendInlineMenuCancelButton(keyboard, "project");

    expect(keyboard.inline_keyboard.some((row) => row.length === 0)).toBe(false);
    expect(getCallbackData(keyboard.inline_keyboard[1]?.[0])).toBe("inline:cancel:project");
  });

  it("does not add duplicate cancel button when keyboard already has one", () => {
    const keyboard = new InlineKeyboard().text("Project A", "project:1");

    appendInlineMenuCancelButton(keyboard, "project");
    appendInlineMenuCancelButton(keyboard, "project");

    const cancelButtons = keyboard.inline_keyboard
      .flat()
      .filter((btn) => getCallbackData(btn) === "inline:cancel:project");
    expect(cancelButtons).toHaveLength(1);
  });

  it("replyWithInlineMenu does not add duplicate cancel button if keyboard already has one", async () => {
    const ctx = createReplyContext(42, 99);
    const keyboard = new InlineKeyboard().text("Model A", "model:openai:gpt-4o");
    appendInlineMenuCancelButton(keyboard, "model");

    await replyWithInlineMenu(ctx, {
      menuKind: "model",
      text: "Select model",
      keyboard,
    });

    const [, options] = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls[0];
    const replyMarkup = options.reply_markup as InlineKeyboard;
    const cancelButtons = replyMarkup.inline_keyboard
      .flat()
      .filter((btn) => getCallbackData(btn) === "inline:cancel:model");
    expect(cancelButtons).toHaveLength(1);
  });

  it("keeps the final keyboard within the button limit when adding Cancel", async () => {
    const ctx = createReplyContext();
    const keyboard = await buildModelSelectionMenu(
      undefined,
      {
        favorites: [],
        recent: [],
        available: Array.from({ length: 100 }, (_, index) => ({
          providerID: "provider",
          modelID: `menu-${index}`,
        })),
      },
      { withCancel: true, withSearch: false },
    );

    await replyWithInlineMenu(ctx, {
      menuKind: "model",
      text: "Select model",
      keyboard,
    });

    const [, options] = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls[0];
    const replyMarkup = options.reply_markup as InlineKeyboard;
    expect(replyMarkup.inline_keyboard.flat()).toHaveLength(100);
    expect(replyMarkup.inline_keyboard.flat().at(-1)?.callback_data).toBe("inline:cancel:model");
  });

  it("replies with inline menu and registers active interaction state", async () => {
    const ctx = createReplyContext(42, 99);
    const keyboard = new InlineKeyboard().text("Model A", "model:openai:gpt-4o");

    await replyWithInlineMenu(ctx, {
      menuKind: "model",
      text: "Select model",
      keyboard,
    });

    expect(ctx.reply).toHaveBeenCalledTimes(1);

    const [, options] = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(options.message_thread_id).toBe(99);
    const replyMarkup = options.reply_markup as InlineKeyboard;
    const lastRow = replyMarkup.inline_keyboard[replyMarkup.inline_keyboard.length - 1];

    expect(getCallbackData(lastRow[0])).toBe("inline:cancel:model");

    const state = interactionManager.getSnapshot("100:99");
    expect(state?.kind).toBe("inline");
    expect(state?.expectedInput).toBe("callback");
    expect(state?.metadata.menuKind).toBe("model");
    expect(state?.metadata.messageId).toBe(42);
  });

  it("accepts callback from active inline menu", async () => {
    interactionManager.start({
      kind: "inline",
      expectedInput: "callback",
      metadata: {
        menuKind: "session",
        messageId: 99,
      },
    });

    const ctx = createCallbackContext("session:abc", 99);

    const result = await ensureActiveInlineMenu(ctx, "session");

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).not.toHaveBeenCalled();
  });

  it("rejects stale callback when menu kind does not match", async () => {
    interactionManager.start({
      kind: "inline",
      expectedInput: "callback",
      metadata: {
        menuKind: "project",
        messageId: 10,
      },
    });

    const ctx = createCallbackContext("session:abc", 10);

    const result = await ensureActiveInlineMenu(ctx, "session");

    expect(result).toBe(false);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("inline.inactive_callback"),
      show_alert: true,
    });
  });

  it("handles unified inline cancel callback and clears state", async () => {
    interactionManager.start({
      kind: "inline",
      expectedInput: "callback",
      metadata: {
        menuKind: "variant",
        messageId: 777,
      },
    });

    const ctx = createCallbackContext("inline:cancel:variant", 777);

    const handled = await handleInlineMenuCancel(ctx);

    expect(handled).toBe(true);
    expect(interactionManager.getSnapshot()).toBeNull();
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("inline.cancelled_callback") });
    expect(ctx.deleteMessage).toHaveBeenCalledTimes(1);
  });

  it("supports legacy compact cancel callback", async () => {
    interactionManager.start({
      kind: "inline",
      expectedInput: "callback",
      metadata: {
        menuKind: "context",
        messageId: 555,
      },
    });

    const ctx = createCallbackContext("compact:cancel", 555);

    const handled = await handleInlineMenuCancel(ctx);

    expect(handled).toBe(true);
    expect(interactionManager.getSnapshot()).toBeNull();
  });

  it("restores task prompt interaction after closing an inline menu opened during task setup", async () => {
    interactionManager.start({
      kind: "task",
      expectedInput: "mixed",
      metadata: { stage: "prompt" },
      allowedCommands: ["/abort", "/help"],
    });

    const replyCtx = createReplyContext(88, 77);
    await replyWithInlineMenu(replyCtx, {
      menuKind: "agent",
      text: "Select agent",
      keyboard: new InlineKeyboard().text("Build", "agent:build"),
    });

    const cancelCtx = createCallbackContext("inline:cancel:agent", 88);
    const handled = await handleInlineMenuCancel(cancelCtx);

    expect(handled).toBe(true);
    expect(interactionManager.getSnapshot()).toEqual(
      expect.objectContaining({
        kind: "task",
        expectedInput: "mixed",
        metadata: { stage: "prompt" },
      }),
    );
  });
});
