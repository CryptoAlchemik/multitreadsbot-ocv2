import type { Context } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { interactionManager } from "../../../src/interaction/manager.js";

const mocked = vi.hoisted(() => ({
  getClientForScope: vi.fn(),
  sessionCreate: vi.fn(),
  editMessageText: vi.fn(),
  answerCallbackQuery: vi.fn(),
  ensureEventSubscription: vi.fn(),
}));

vi.mock("../../../src/server/client-scope.js", () => ({
  getClientForScope: mocked.getClientForScope,
}));

describe("remote_se session creation errors", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    interactionManager.clear("test_setup", "chat:111");
    mocked.getClientForScope.mockResolvedValue({
      serverId: "staging",
      client: { session: { create: mocked.sessionCreate } },
    });
  });

  it("keeps retry controls when session creation fetch fails", async () => {
    interactionManager.start(
      {
        kind: "custom",
        expectedInput: "callback",
        metadata: {
          stage: "remote_se:approval_mode",
          projectId: "p1",
          projectWorktree: "/repo",
          targetChatId: 222,
          allowedUserIds: [123],
          originChatId: 111,
        },
      },
      "chat:111",
    );
    mocked.sessionCreate.mockRejectedValue(new TypeError("fetch failed"));
    const ctx = {
      chat: { id: 111, type: "supergroup" },
      callbackQuery: { data: "remote_se:mode:local" },
      answerCallbackQuery: mocked.answerCallbackQuery,
      editMessageText: mocked.editMessageText,
      api: {
        createForumTopic: vi.fn(),
        sendMessage: vi.fn(),
      },
    } as unknown as Context;
    const { handleRemoteSeCallback } = await import(
      "../../../src/bot/commands/remote_se.js"
    );

    const handled = await handleRemoteSeCallback(ctx, {
      ensureEventSubscription: mocked.ensureEventSubscription,
    });

    expect(handled).toBe(true);
    expect(mocked.editMessageText).toHaveBeenNthCalledWith(
      1,
      "🔄 Creating the remote session and forum topic...",
    );
    expect(mocked.editMessageText).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("fetch failed"),
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: "🔄 Retry", callback_data: "remote_se:mode:local" }],
            [{ text: "❌ Cancel", callback_data: "remote_se:action:cancel" }],
          ],
        },
      },
    );
    const state = interactionManager.getSnapshot("chat:111");
    expect(state?.expectedInput).toBe("callback");
    expect(state?.metadata.stage).toBe("remote_se:approval_mode");
  });
});
