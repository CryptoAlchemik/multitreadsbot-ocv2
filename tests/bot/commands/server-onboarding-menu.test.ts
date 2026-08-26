import { describe, expect, test, vi } from "vitest";
import { handleRestoreSelectionCallback } from "../../../src/bot/commands/server-onboarding-menu.js";
import { interactionManager } from "../../../src/interaction/manager.js";
import type { Context } from "grammy";

describe("server-onboarding-menu", () => {
  test("toggles a selection and updates keyboard", async () => {
    interactionManager.start(
      {
        kind: "custom",
        expectedInput: "callback",
        metadata: {
          flow: "server_onboarding",
          stage: "restore_selection",
          components: ["repo1", "repo2"],
          selected: ["repo1", "repo2"]
        }
      },
      "chat:101"
    );

    const ctx = {
      callbackQuery: { data: "restore:toggle:repo1" },
      chat: { id: 101, type: "supergroup" },
      editMessageReplyMarkup: vi.fn().mockResolvedValue(undefined),
      answerCallbackQuery: vi.fn().mockResolvedValue(undefined)
    } as unknown as Context;

    const handled = await handleRestoreSelectionCallback(ctx, vi.fn());
    expect(handled).toBe(true);

    const state = interactionManager.getSnapshot("chat:101");
    expect(state?.metadata.selected).toEqual(["repo2"]);
    expect(ctx.editMessageReplyMarkup).toHaveBeenCalled();
  });

  test("runs onboarding with generated selection file when confirmed", async () => {
    interactionManager.start(
      {
        kind: "custom",
        expectedInput: "callback",
        metadata: {
          flow: "server_onboarding",
          stage: "restore_selection",
          components: ["repo1", "repo2"],
          selected: ["repo1"],
          alias: "my-alias"
        }
      },
      "chat:101"
    );

    const ctx = {
      callbackQuery: { data: "restore:confirm" },
      chat: { id: 101, type: "supergroup" },
      editMessageReplyMarkup: vi.fn().mockResolvedValue(undefined),
      editMessageText: vi.fn().mockResolvedValue(undefined),
      reply: vi.fn().mockResolvedValue(undefined),
      answerCallbackQuery: vi.fn().mockResolvedValue(undefined)
    } as unknown as Context;

    const runOnboarding = vi.fn().mockResolvedValue(undefined);
    const handled = await handleRestoreSelectionCallback(ctx, runOnboarding);
    expect(handled).toBe(true);

    const state = interactionManager.getSnapshot("chat:101");
    expect(state?.metadata.stage).toBe("remote_bot_mode");
    expect(ctx.reply).toHaveBeenCalled();
  });
});
