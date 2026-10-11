import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";

const mocks = vi.hoisted(() => ({
  isTtsConfigured: vi.fn(() => true),
  isTtsEnabled: vi.fn(() => false),
  speakTextForSession: vi.fn().mockResolvedValue(true),
}));

vi.mock("../../../src/tts/client.js", () => ({ isTtsConfigured: mocks.isTtsConfigured }));
vi.mock("../../../src/settings/manager.js", () => ({ isTtsEnabled: mocks.isTtsEnabled }));
vi.mock("../../../src/bot/utils/send-tts-response.js", () => ({
  speakTextForSession: mocks.speakTextForSession,
}));
vi.mock("../../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  createTtsReplyKeyboard,
  handleTtsCallback,
} from "../../../src/bot/handlers/tts-actions.js";
import { isSessionTtsEnabled, resetTtsSessionState } from "../../../src/tts/session-state.js";

const route = { serverId: "default", sessionId: "session-1" };

function buttons(keyboard: ReturnType<typeof createTtsReplyKeyboard>): string[] {
  return (keyboard?.inline_keyboard ?? []).flat().map((button) => String((button as any).callback_data));
}

function callbackContext(data: string) {
  return {
    callbackQuery: { data },
    api: {},
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    editMessageReplyMarkup: vi.fn().mockResolvedValue(undefined),
  } as unknown as Context & {
    answerCallbackQuery: ReturnType<typeof vi.fn>;
    editMessageReplyMarkup: ReturnType<typeof vi.fn>;
  };
}

describe("bot/handlers/tts-actions", () => {
  beforeEach(() => {
    resetTtsSessionState();
    mocks.isTtsConfigured.mockReturnValue(true);
    mocks.isTtsEnabled.mockReturnValue(false);
    mocks.speakTextForSession.mockClear();
  });

  it("builds two buttons for a reply", () => {
    const keyboard = createTtsReplyKeyboard({ route, chatId: 1, threadId: null, text: "hello" });

    expect(buttons(keyboard)).toHaveLength(2);
    expect(buttons(keyboard).every((data) => data.startsWith("tts:") && data.length <= 64)).toBe(true);
  });

  it("returns no keyboard when TTS is unavailable or globally enabled", () => {
    mocks.isTtsConfigured.mockReturnValue(false);
    expect(createTtsReplyKeyboard({ route, chatId: 1, threadId: null, text: "a" })).toBeNull();

    mocks.isTtsConfigured.mockReturnValue(true);
    mocks.isTtsEnabled.mockReturnValue(true);
    expect(createTtsReplyKeyboard({ route, chatId: 1, threadId: null, text: "a" })).toBeNull();
  });

  it("voices the stored reply text on the say button", async () => {
    const keyboard = createTtsReplyKeyboard({ route, chatId: 7, threadId: 9, text: "voice me" });
    const ctx = callbackContext(buttons(keyboard)[0]);

    expect(await handleTtsCallback(ctx)).toBe(true);

    expect(mocks.speakTextForSession).toHaveBeenCalledWith(
      expect.objectContaining({ sessionRoute: route, chatId: 7, threadId: 9, text: "voice me" }),
    );
  });

  it("toggles session-wide voicing on the always button", async () => {
    const keyboard = createTtsReplyKeyboard({ route, chatId: 1, threadId: null, text: "x" });
    const alwaysData = buttons(keyboard)[1];

    await handleTtsCallback(callbackContext(alwaysData));
    expect(isSessionTtsEnabled(route)).toBe(true);
    expect(isSessionTtsEnabled({ serverId: "default", sessionId: "other" })).toBe(false);

    await handleTtsCallback(callbackContext(alwaysData));
    expect(isSessionTtsEnabled(route)).toBe(false);
  });

  it("reports an expired reply and ignores unrelated callbacks", async () => {
    const expired = callbackContext("tts:say:unknown");
    expect(await handleTtsCallback(expired)).toBe(true);
    expect(expired.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true }),
    );
    expect(mocks.speakTextForSession).not.toHaveBeenCalled();

    expect(await handleTtsCallback(callbackContext("other:data"))).toBe(false);
  });
});
