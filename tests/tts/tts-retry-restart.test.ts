import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { Context } from "grammy";
import {
  registerRetryOperation,
  getRetryOperation,
  claimRetryOperation,
  resetRetryRegistryForTests,
} from "../../src/tts/retry-registry.js";
import { handleTtsRetryCallback } from "../../src/bot/handlers/tts-retry-actions.js";
import { config } from "../../src/config.js";

describe("TTS retry registry restart lifecycle", () => {
  const origAllowed = [...config.telegram.allowedUserIds];

  beforeEach(() => {
    config.telegram.allowedUserIds = [777];
    resetRetryRegistryForTests();
  });

  afterEach(() => {
    config.telegram.allowedUserIds = origAllowed;
    resetRetryRegistryForTests();
  });

  it("handles process restart: volatile retry token is dropped and cannot be claimed", async () => {
    const token = registerRetryOperation({
      actorId: 777,
      chatId: 100,
      threadId: null,
      sourceMessageId: 8888,
      sessionRoute: { serverId: "srv1", sessionId: "ses1" },
      text: "Retry text",
      nextChunkIndex: 0,
    })!;

    expect(getRetryOperation(token)).toBeDefined();

    // Simulate process restart: volatile memory resets
    resetRetryRegistryForTests();

    expect(getRetryOperation(token)).toBeUndefined();
    expect(claimRetryOperation(token)).toBeNull();

    const ctx = {
      callbackQuery: { data: `tts:rk:${token}`, message: { message_id: 8888, message_thread_id: null } },
      from: { id: 777 },
      chat: { id: 100 },
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
    } as unknown as Context;

    const handled = await handleTtsRetryCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true, text: expect.stringContaining("expired") }),
    );
  });
});
