import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { handleTtsConfigCallback, ttsCommand } from "../../../src/bot/commands/tts.js";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  isTtsEnabledMock: vi.fn(),
  setTtsEnabledMock: vi.fn(),
  updateTtsSelectionMock: vi.fn(),
  getGlobalTtsGeminiKeyIdMock: vi.fn(),
  setGlobalTtsGeminiKeyIdMock: vi.fn(),
  isTtsConfiguredMock: vi.fn(),
  getEffectiveTtsProviderMock: vi.fn(),
  isProviderConfiguredMock: vi.fn(),
  listPiperVoicesMock: vi.fn(),
  loadCatalogForConfigMock: vi.fn(),
  keyStoreMock: vi.fn(),
}));

vi.mock("../../../src/settings/manager.js", () => ({
  TTS_PROVIDER_IDS: ["openai", "gemini", "gcloud", "piper"],
  isTtsEnabled: mocked.isTtsEnabledMock,
  setTtsEnabled: mocked.setTtsEnabledMock,
  updateTtsSelection: mocked.updateTtsSelectionMock,
  getGlobalTtsGeminiKeyId: mocked.getGlobalTtsGeminiKeyIdMock,
  setGlobalTtsGeminiKeyId: mocked.setGlobalTtsGeminiKeyIdMock,
}));

vi.mock("../../../src/tts/client.js", () => ({
  isTtsConfigured: mocked.isTtsConfiguredMock,
}));

vi.mock("../../../src/tts/selection.js", () => ({
  GEMINI_TTS_MODELS: ["gemini-3.8-flash-tts", "gemini-2.5-flash-preview-tts"],
  GEMINI_TTS_VOICES: ["Kore", "Puck"],
  getEffectiveGeminiModel: () => "gemini-3.8-flash-tts",
  getEffectiveGeminiVoice: () => "Kore",
  getEffectivePiperVoice: () => "ru_RU-irina-medium",
  getEffectiveTtsProvider: mocked.getEffectiveTtsProviderMock,
  isProviderConfigured: mocked.isProviderConfiguredMock,
  listPiperVoices: mocked.listPiperVoicesMock,
}));

vi.mock("../../../src/book/key-gate.js", () => ({
  loadCatalogForConfig: mocked.loadCatalogForConfigMock,
  keyStore: mocked.keyStoreMock,
}));

function commandContext() {
  const sendMessage = vi.fn().mockResolvedValue(undefined);
  const ctx = {
    chat: { id: -100, type: "supergroup" },
    message: { text: "/tts", message_thread_id: 22 },
    reply: vi.fn().mockResolvedValue(undefined),
    api: { sendMessage },
  } as unknown as Context;
  return { ctx, sendMessage };
}

function callbackContext(data: string) {
  const answerCallbackQuery = vi.fn().mockResolvedValue(undefined);
  const editMessageText = vi.fn().mockResolvedValue(undefined);
  const ctx = {
    chat: { id: -100, type: "supergroup" },
    callbackQuery: { data, message: { message_thread_id: 22 } },
    answerCallbackQuery,
    editMessageText,
  } as unknown as Context;
  return { ctx, answerCallbackQuery, editMessageText };
}

function buttonLabels(markup: unknown): string[] {
  const rows = (markup as { inline_keyboard: Array<Array<{ text: string }>> }).inline_keyboard;
  return rows.flat().map((button) => button.text);
}

function buttonData(markup: unknown): string[] {
  const rows = (markup as { inline_keyboard: Array<Array<{ callback_data: string }>> })
    .inline_keyboard;
  return rows.flat().map((button) => button.callback_data);
}

describe("bot/commands/tts", () => {
  beforeEach(() => {
    Object.values(mocked).forEach((mock) => mock.mockReset());
    mocked.isTtsConfiguredMock.mockReturnValue(true);
    mocked.getEffectiveTtsProviderMock.mockReturnValue("piper");
    mocked.isProviderConfiguredMock.mockImplementation(
      (id: string) => id === "piper" || id === "gemini",
    );
    mocked.listPiperVoicesMock.mockResolvedValue(["ru_RU-irina-medium", "ru_RU-denis-medium"]);
    mocked.loadCatalogForConfigMock.mockResolvedValue({
      entries: [
        { id: "key-prim", label: "Primary key", isPrimary: true },
        { id: "key-alt", label: "Key 2", isPrimary: false },
      ],
    });
    mocked.keyStoreMock.mockReturnValue({
      getAvailability: vi.fn().mockResolvedValue({ available: true }),
    });
  });

  it("shows a card with status, service, voice and selection buttons", async () => {
    mocked.isTtsEnabledMock.mockReturnValue(false);
    const { ctx, sendMessage } = commandContext();

    await ttsCommand(ctx as never);

    const [chatId, text, options] = sendMessage.mock.calls[0];
    expect(chatId).toBe(-100);
    expect(text).toContain(t("tts.card.status", { status: t("tts.card.off") }));
    expect(text).toContain(t("tts.card.provider", { provider: t("tts.provider.piper") }));
    expect(text).toContain(t("tts.card.voice", { voice: "ru_RU-irina-medium" }));
    expect(options.message_thread_id).toBe(22);

    const labels = buttonLabels(options.reply_markup);
    expect(labels).toContain(t("tts.card.button.turn_on"));
    expect(labels).toContain(`✅ ${t("tts.provider.piper")}`);
    expect(labels).toContain(t("tts.provider.gemini"));
    expect(labels).toContain("✅ ru_RU-irina-medium");
    expect(labels).toContain("ru_RU-denis-medium");
    expect(labels).not.toContain("gemini-3.8-flash-tts");
  });

  it("lists Gemini models and voices when Gemini is the active service", async () => {
    mocked.isTtsEnabledMock.mockReturnValue(true);
    mocked.getEffectiveTtsProviderMock.mockReturnValue("gemini");
    const { ctx, sendMessage } = commandContext();

    await ttsCommand(ctx as never);

    const options = sendMessage.mock.calls[0][2];
    const labels = buttonLabels(options.reply_markup);
    expect(labels).toContain(t("tts.card.button.turn_off"));
    expect(labels).toContain("✅ gemini-3.8-flash-tts");
    expect(labels).toContain("gemini-2.5-flash-preview-tts");
    expect(labels).toContain("✅ Kore");
    expect(labels).toContain("Puck");
  });

  it("warns on the card when the active service is not configured", async () => {
    mocked.isTtsEnabledMock.mockReturnValue(false);
    mocked.isTtsConfiguredMock.mockReturnValue(false);
    const { ctx, sendMessage } = commandContext();

    await ttsCommand(ctx as never);

    expect(sendMessage.mock.calls[0][1]).toContain(t("tts.not_configured"));
  });

  it("enables audio replies from the card", async () => {
    mocked.isTtsEnabledMock.mockReturnValue(false);
    const { ctx, answerCallbackQuery, editMessageText } = callbackContext("ttscfg:toggle");

    const handled = await handleTtsConfigCallback(ctx);

    expect(handled).toBe(true);
    expect(mocked.setTtsEnabledMock).toHaveBeenCalledWith(true);
    expect(answerCallbackQuery).toHaveBeenCalledWith({ text: t("tts.enabled") });
    expect(editMessageText).toHaveBeenCalledTimes(1);
  });

  it("does not enable audio replies when TTS is not configured", async () => {
    mocked.isTtsEnabledMock.mockReturnValue(false);
    mocked.isTtsConfiguredMock.mockReturnValue(false);
    const { ctx, answerCallbackQuery } = callbackContext("ttscfg:toggle");

    await handleTtsConfigCallback(ctx);

    expect(mocked.setTtsEnabledMock).not.toHaveBeenCalled();
    expect(answerCallbackQuery).toHaveBeenCalledWith({ text: t("tts.not_configured") });
  });

  it("disables audio replies from the card", async () => {
    mocked.isTtsEnabledMock.mockReturnValue(true);
    const { ctx, answerCallbackQuery } = callbackContext("ttscfg:toggle");

    await handleTtsConfigCallback(ctx);

    expect(mocked.setTtsEnabledMock).toHaveBeenCalledWith(false);
    expect(answerCallbackQuery).toHaveBeenCalledWith({ text: t("tts.disabled") });
  });

  it("stores the chosen service", async () => {
    mocked.isTtsEnabledMock.mockReturnValue(false);
    const { ctx } = callbackContext("ttscfg:p:gemini");

    await handleTtsConfigCallback(ctx);

    expect(mocked.updateTtsSelectionMock).toHaveBeenCalledWith({ provider: "gemini" });
  });

  it("rejects a service that is not configured", async () => {
    mocked.isTtsEnabledMock.mockReturnValue(false);
    const { ctx, answerCallbackQuery, editMessageText } = callbackContext("ttscfg:p:gcloud");

    await handleTtsConfigCallback(ctx);

    expect(mocked.updateTtsSelectionMock).not.toHaveBeenCalled();
    expect(answerCallbackQuery).toHaveBeenCalledWith({ text: t("tts.card.unknown_action") });
    expect(editMessageText).not.toHaveBeenCalled();
  });

  it("stores the chosen Piper voice by index", async () => {
    mocked.isTtsEnabledMock.mockReturnValue(false);
    const { ctx } = callbackContext("ttscfg:v:1");

    await handleTtsConfigCallback(ctx);

    expect(mocked.updateTtsSelectionMock).toHaveBeenCalledWith({
      piperVoice: "ru_RU-denis-medium",
    });
  });

  it("stores the chosen Gemini model and voice", async () => {
    mocked.isTtsEnabledMock.mockReturnValue(false);
    mocked.getEffectiveTtsProviderMock.mockReturnValue("gemini");

    await handleTtsConfigCallback(callbackContext("ttscfg:m:1").ctx);
    await handleTtsConfigCallback(callbackContext("ttscfg:v:1").ctx);

    expect(mocked.updateTtsSelectionMock).toHaveBeenNthCalledWith(1, {
      geminiModel: "gemini-2.5-flash-preview-tts",
    });
    expect(mocked.updateTtsSelectionMock).toHaveBeenNthCalledWith(2, { geminiVoice: "Puck" });
  });

  it("ignores callbacks with other prefixes", async () => {
    const { ctx, answerCallbackQuery } = callbackContext("toolview:full");

    expect(await handleTtsConfigCallback(ctx)).toBe(false);
    expect(answerCallbackQuery).not.toHaveBeenCalled();
  });

  it("keeps callback data within the Telegram limit", async () => {
    mocked.isTtsEnabledMock.mockReturnValue(false);
    mocked.getEffectiveTtsProviderMock.mockReturnValue("gemini");
    const { ctx, sendMessage } = commandContext();

    await ttsCommand(ctx as never);

    for (const data of buttonData(sendMessage.mock.calls[0][2].reply_markup)) {
      expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
    }
  });

  it("opens the Gemini key menu and updates key selection", async () => {
    mocked.isTtsEnabledMock.mockReturnValue(true);
    mocked.getEffectiveTtsProviderMock.mockReturnValue("gemini");
    const { ctx, editMessageText } = callbackContext("ttscfg:gk:menu");

    await handleTtsConfigCallback(ctx);

    expect(editMessageText).toHaveBeenCalledWith(
      t("book.key.menu_header"),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );

    // Select alternative key
    const selectCtx = callbackContext("ttscfg:gk:set:key-alt");
    await handleTtsConfigCallback(selectCtx.ctx);

    expect(mocked.setGlobalTtsGeminiKeyIdMock).toHaveBeenCalledWith("key-alt");
    expect(selectCtx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining("Key 2") }),
    );
  });

  it("returns to main card when clicking back from key menu", async () => {
    mocked.isTtsEnabledMock.mockReturnValue(true);
    mocked.getEffectiveTtsProviderMock.mockReturnValue("gemini");
    const { ctx, editMessageText } = callbackContext("ttscfg:gk:back");

    await handleTtsConfigCallback(ctx);

    expect(editMessageText).toHaveBeenCalledWith(
      expect.stringContaining(t("tts.card.title")),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
  });
});
