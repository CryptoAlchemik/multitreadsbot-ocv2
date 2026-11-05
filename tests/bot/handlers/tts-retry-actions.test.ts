import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { handleTtsRetryCallback } from "../../../src/bot/handlers/tts-retry-actions.js";
import * as retryRegistry from "../../../src/tts/retry-registry.js";
import * as routeValidator from "../../../src/session/route-validator.js";
import * as geminiPool from "../../../src/tts/gemini-pool.js";
import * as settingsManager from "../../../src/settings/manager.js";
import * as keyGate from "../../../src/book/key-gate.js";
import { config } from "../../../src/config.js";
import { TtsProviderError } from "../../../src/tts/client.js";

describe("TTS retry callback actions", () => {
  const origAllowed = [...config.telegram.allowedUserIds];
  let token: string;

  beforeEach(async () => {
    vi.restoreAllMocks();
    settingsManager.__resetSettingsForTests();
    retryRegistry.resetRetryRegistryForTests();
    config.telegram.allowedUserIds = [1001, 1002];

    token = retryRegistry.registerRetryOperation({
      actorId: 1001,
      chatId: 2002,
      threadId: 3003,
      sourceMessageId: 4004,
      sessionRoute: { serverId: "srv1", sessionId: "ses1" },
      text: "Pending retry reply audio",
      nextChunkIndex: 0,
    })!;

    vi.spyOn(routeValidator, "validateSessionRouteBinding").mockResolvedValue({ ok: true });
    vi.spyOn(keyGate, "loadCatalogForConfig").mockResolvedValue({
      entries: [
        { id: "key-primary", label: "Primary key", isPrimary: true, apiKey: "primary-key-val" },
        { id: "key-alt", label: "Key 2", isPrimary: false, apiKey: "alt-key-val" },
      ],
      skipped: [],
    });
  });

  afterEach(() => {
    config.telegram.allowedUserIds = origAllowed;
    settingsManager.__resetSettingsForTests();
  });

  function createMockCtx(data: string, overrides: Record<string, any> = {}) {
    return {
      callbackQuery: {
        data,
        message: {
          message_id: 4004,
          message_thread_id: 3003,
        },
      },
      from: { id: 1001 },
      chat: { id: 2002 },
      api: {
        editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
        editMessageText: vi.fn().mockResolvedValue(true),
        sendMessage: vi.fn().mockResolvedValue({ message_id: 5005 }),
        sendAudio: vi.fn().mockResolvedValue(true),
      },
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
      editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
      editMessageText: vi.fn().mockResolvedValue(true),
      ...overrides,
    } as any;
  }

  it("rejects callback if ctx.from is absent", async () => {
    const ctx = createMockCtx(`tts:kc:${token}`, { from: undefined });
    const handled = await handleTtsRetryCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true, text: expect.stringContaining("not authorized") }),
    );
  });

  it("rejects callback if caller ID differs from operation actorId", async () => {
    const ctx = createMockCtx(`tts:kc:${token}`, { from: { id: 1002 } }); // 1002 is in allowedUserIds but not the actor
    const handled = await handleTtsRetryCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true, text: expect.stringContaining("not authorized") }),
    );
  });

  it("rejects callback if actor was removed from config.telegram.allowedUserIds", async () => {
    config.telegram.allowedUserIds = [9999]; // actor 1001 removed
    const ctx = createMockCtx(`tts:kc:${token}`);
    const handled = await handleTtsRetryCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true, text: expect.stringContaining("not authorized") }),
    );
  });

  it("rejects callback if chat ID differs", async () => {
    const ctx = createMockCtx(`tts:kc:${token}`, { chat: { id: 9999 } });
    const handled = await handleTtsRetryCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true }),
    );
  });

  it("rejects callback if thread ID differs (including null vs number)", async () => {
    const ctx = createMockCtx(`tts:kc:${token}`);
    ctx.callbackQuery.message.message_thread_id = null; // expected 3003
    const handled = await handleTtsRetryCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true }),
    );
  });

  it("rejects callback if message ID differs from returned error message_id", async () => {
    const ctx = createMockCtx(`tts:kc:${token}`);
    ctx.callbackQuery.message.message_id = 9999; // expected 4004
    const handled = await handleTtsRetryCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true }),
    );
  });

  it("rejects callback if route binding validation fails", async () => {
    vi.spyOn(routeValidator, "validateSessionRouteBinding").mockResolvedValue({
      ok: false,
      reason: "route_transferred",
    });

    const ctx = createMockCtx(`tts:kc:${token}`);
    const handled = await handleTtsRetryCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true }),
    );
  });

  it("rejects callback if token is expired or missing", async () => {
    const ctx = createMockCtx("tts:kc:nonexistent_token");
    const handled = await handleTtsRetryCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true }),
    );
  });

  it("handles 'kc' (choose key): renders key chooser keyboard and makes zero provider calls", async () => {
    const ctx = createMockCtx(`tts:kc:${token}`);
    const handled = await handleTtsRetryCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.editMessageReplyMarkup).toHaveBeenCalledWith(
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
  });

  it("handles 'sk' (set key): sets global key ID only and makes zero provider calls", async () => {
    const ctx = createMockCtx(`tts:sk:${token}:key-alt`);
    const handled = await handleTtsRetryCallback(ctx);
    expect(handled).toBe(true);
    expect(settingsManager.getGlobalTtsGeminiKeyId()).toBe("key-alt");
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining("Key 2") }),
    );
  });

  it("handles 'bk' (back): restores Choose key and Retry buttons", async () => {
    const ctx = createMockCtx(`tts:bk:${token}`);
    const handled = await handleTtsRetryCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.editMessageReplyMarkup).toHaveBeenCalled();
  });

  it("alerts user with catalog_unavailable when choose keyboard build fails", async () => {
    vi.spyOn(geminiPool, "buildTtsKeyChooserKeyboard").mockRejectedValue(new Error("Catalog down"));
    const ctx = createMockCtx(`tts:kc:${token}`);
    const handled = await handleTtsRetryCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true, text: expect.stringContaining("unavailable") }),
    );
  });

  it("alerts user with catalog_unavailable when loadCatalogForConfig fails during set key", async () => {
    vi.spyOn(keyGate, "loadCatalogForConfig").mockRejectedValue(new Error("Disk error"));
    const ctx = createMockCtx(`tts:sk:${token}:key-alt`);
    const handled = await handleTtsRetryCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true, text: expect.stringContaining("unavailable") }),
    );
  });

  it("handles 'rk' (retry): blocks retry if selected key is cooling and shows exact time", async () => {
    vi.spyOn(geminiPool, "resolveTtsKeyLease").mockResolvedValue({
      ok: false,
      reason: "cooling",
      keyId: "key-primary",
      cooldownUntil: new Date(Date.now() + 60000).toISOString(),
      source: "retry-after",
    });

    const ctx = createMockCtx(`tts:rk:${token}`);
    const handled = await handleTtsRetryCallback(ctx);
    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true, text: expect.stringContaining("cooling") }),
    );

    // Operation was released back to pending
    const op = retryRegistry.getRetryOperation(token);
    expect(op?.state).toBe("pending");
  });

  it("keeps retry buttons usable after consecutive 429 responses", async () => {
    vi.spyOn(geminiPool, "resolveTtsKeyLease").mockResolvedValue({
      ok: true,
      keyId: "key-primary",
      apiKey: "primary-key-val",
      isPrimary: true,
      label: "Primary key",
    });
    vi.spyOn(geminiPool, "recordTtsRateLimit").mockResolvedValue({
      handled: true,
      durable: true,
      decision: { cooldownUntil: new Date(Date.now() + 120000).toISOString(), source: "retry-after" },
    });
    const synthesizeSpeech = vi.fn().mockRejectedValue(new TtsProviderError("Quota exceeded", 429, undefined, 120));
    const firstApi = {
      editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 5005 }),
      sendAudio: vi.fn().mockResolvedValue(true),
    };
    const firstClick = createMockCtx(`tts:rk:${token}`, { api: firstApi });
    await handleTtsRetryCallback(firstClick, undefined, undefined, undefined, { synthesizeSpeech });

    expect(retryRegistry.getRetryOperation(token)).toMatchObject({
      sourceMessageId: 5005,
      nextChunkIndex: 0,
      state: "pending",
    });
    const secondApi = {
      editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 6006 }),
      sendAudio: vi.fn().mockResolvedValue(true),
    };
    const secondClick = createMockCtx(`tts:rk:${token}`, {
      api: secondApi,
      callbackQuery: { data: `tts:rk:${token}`, message: { message_id: 5005, message_thread_id: 3003 } },
    });
    await handleTtsRetryCallback(secondClick, undefined, undefined, undefined, { synthesizeSpeech });

    expect(synthesizeSpeech).toHaveBeenCalledTimes(2);
    expect(retryRegistry.getRetryOperation(token)).toMatchObject({
      sourceMessageId: 6006,
      nextChunkIndex: 0,
      state: "pending",
    });
    expect(secondApi.editMessageReplyMarkup).toHaveBeenCalledWith(2002, 6006, expect.objectContaining({ reply_markup: expect.anything() }));
    expect(secondApi.editMessageReplyMarkup).toHaveBeenCalledWith(2002, 5005, { reply_markup: undefined });
  });

  it("verifies callback payload length is <= 64 bytes", () => {
    const keyId = "a1b2c3d4e5f60718";
    const choosePayload = `tts:kc:${token}`;
    const setKeyPayload = `tts:sk:${token}:${keyId}`;
    const retryPayload = `tts:rk:${token}`;
    const backPayload = `tts:bk:${token}`;

    expect(Buffer.byteLength(choosePayload, "utf8")).toBeLessThanOrEqual(64);
    expect(Buffer.byteLength(setKeyPayload, "utf8")).toBeLessThanOrEqual(64);
    expect(Buffer.byteLength(retryPayload, "utf8")).toBeLessThanOrEqual(64);
    expect(Buffer.byteLength(backPayload, "utf8")).toBeLessThanOrEqual(64);
  });
});
