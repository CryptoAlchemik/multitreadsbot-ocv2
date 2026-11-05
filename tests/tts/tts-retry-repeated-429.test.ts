import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { Context } from "grammy";
import { handleTtsRetryCallback } from "../../src/bot/handlers/tts-retry-actions.js";
import { orchestrateGeminiTts } from "../../src/bot/utils/tts-gemini-orchestrator.js";
import * as retryRegistry from "../../src/tts/retry-registry.js";
import * as routeValidator from "../../src/session/route-validator.js";
import * as geminiPool from "../../src/tts/gemini-pool.js";
import { TtsProviderError } from "../../src/tts/client.js";
import { config } from "../../src/config.js";

describe("TTS repeated 429 retries", () => {
  const origAllowed = [...config.telegram.allowedUserIds];
  const sessionRoute = { serverId: "srv1", sessionId: "ses1" };

  beforeEach(() => {
    vi.restoreAllMocks();
    retryRegistry.resetRetryRegistryForTests();
    config.telegram.allowedUserIds = [1001];
    vi.spyOn(routeValidator, "validateSessionRouteBinding").mockResolvedValue({ ok: true });
  });

  afterEach(() => {
    config.telegram.allowedUserIds = origAllowed;
    retryRegistry.resetRetryRegistryForTests();
  });

  it("orchestrator: renews retry operation, updates sourceMessageId, and clears old buttons on second 429", async () => {
    vi.spyOn(geminiPool, "resolveTtsKeyLease").mockResolvedValue({
      ok: true,
      keyId: "key-1",
      apiKey: "secret-key",
      isPrimary: true,
      label: "Key 1",
    });
    vi.spyOn(geminiPool, "recordTtsRateLimit").mockResolvedValue({
      handled: true,
      durable: true,
      decision: { cooldownUntil: new Date(Date.now() + 60000).toISOString(), source: "retry-after" },
    });

    const token = retryRegistry.registerRetryOperation({
      actorId: 1001,
      chatId: 2002,
      threadId: null,
      sourceMessageId: 1111,
      sessionRoute,
      text: "Text for retry",
      nextChunkIndex: 0,
    });
    expect(token).not.toBeNull();
    retryRegistry.claimRetryOperation(token!);

    const fakeApi = {
      sendMessage: vi.fn().mockResolvedValue({ message_id: 2222 }),
      editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
      sendAudio: vi.fn().mockResolvedValue(true),
    };

    const result = await orchestrateGeminiTts({
      api: fakeApi,
      sessionRoute,
      chatId: 2002,
      threadId: null,
      actorId: 1001,
      chunks: ["Text for retry"],
      retryToken: token!,
      synthesizeSpeech: vi.fn().mockRejectedValue(new TtsProviderError("Rate limited", 429, undefined, 60)),
    });

    expect(result.outcome).toBe("rate_limited");
    expect(retryRegistry.getRetryOperation(token!)).toMatchObject({
      sourceMessageId: 2222,
      nextChunkIndex: 0,
      state: "pending",
    });
    // Old message markup cleared
    expect(fakeApi.editMessageReplyMarkup).toHaveBeenCalledWith(2002, 1111, { reply_markup: undefined });
    // New message buttons attached
    expect(fakeApi.editMessageReplyMarkup).toHaveBeenCalledWith(
      2002,
      2222,
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
  });

  it("e2e retry flow: first 429 -> [Retry] clicked -> second 429 -> new message buttons work, sourceMessageId is updated, state is pending", async () => {
    vi.spyOn(geminiPool, "resolveTtsKeyLease").mockResolvedValue({
      ok: true,
      keyId: "key-1",
      apiKey: "secret-key",
      isPrimary: true,
      label: "Key 1",
    });
    vi.spyOn(geminiPool, "recordTtsRateLimit").mockResolvedValue({
      handled: true,
      durable: true,
      decision: { cooldownUntil: new Date(Date.now() + 60000).toISOString(), source: "retry-after" },
    });

    const token = retryRegistry.registerRetryOperation({
      actorId: 1001,
      chatId: 2002,
      threadId: null,
      sourceMessageId: 100,
      sessionRoute,
      text: "Important speech text",
      nextChunkIndex: 0,
    })!;

    const synthSpeech = vi.fn().mockRejectedValue(new TtsProviderError("Rate limited", 429, undefined, 60));

    // First retry click on message 100
    const firstApi = {
      sendMessage: vi.fn().mockResolvedValue({ message_id: 200 }),
      editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
      sendAudio: vi.fn().mockResolvedValue(true),
    };

    const firstClickCtx = {
      callbackQuery: { data: `tts:rk:${token}`, message: { message_id: 100, message_thread_id: null } },
      from: { id: 1001 },
      chat: { id: 2002 },
      api: firstApi,
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
      editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
    } as unknown as Context;

    const firstHandled = await handleTtsRetryCallback(
      firstClickCtx,
      undefined,
      undefined,
      undefined,
      { synthesizeSpeech: synthSpeech },
    );
    expect(firstHandled).toBe(true);

    // After first retry fails with 429:
    // sourceMessageId updated to 200, state reset to "pending"
    const opAfterFirstRetry = retryRegistry.getRetryOperation(token);
    expect(opAfterFirstRetry).toMatchObject({
      sourceMessageId: 200,
      nextChunkIndex: 0,
      state: "pending",
    });
    // Old message 100 cleared, new message 200 gets buttons
    expect(firstApi.editMessageReplyMarkup).toHaveBeenCalledWith(2002, 100, { reply_markup: undefined });
    expect(firstApi.editMessageReplyMarkup).toHaveBeenCalledWith(
      2002,
      200,
      expect.objectContaining({ reply_markup: expect.anything() }),
    );

    // Clicking the old message 100 now should fail because sourceMessageId was updated to 200
    const staleClickCtx = {
      callbackQuery: { data: `tts:rk:${token}`, message: { message_id: 100, message_thread_id: null } },
      from: { id: 1001 },
      chat: { id: 2002 },
      api: firstApi,
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
    } as unknown as Context;
    const staleHandled = await handleTtsRetryCallback(staleClickCtx);
    expect(staleHandled).toBe(true);
    expect(staleClickCtx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true, text: expect.stringContaining("expired") }),
    );

    // Second retry click on the NEW message 200 succeeds in claiming and running
    const secondApi = {
      sendMessage: vi.fn().mockResolvedValue({ message_id: 300 }),
      editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
      sendAudio: vi.fn().mockResolvedValue(true),
    };

    const secondClickCtx = {
      callbackQuery: { data: `tts:rk:${token}`, message: { message_id: 200, message_thread_id: null } },
      from: { id: 1001 },
      chat: { id: 2002 },
      api: secondApi,
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
      editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
    } as unknown as Context;

    const secondHandled = await handleTtsRetryCallback(
      secondClickCtx,
      undefined,
      undefined,
      undefined,
      { synthesizeSpeech: synthSpeech },
    );
    expect(secondHandled).toBe(true);

    // After second retry encounters 429: sourceMessageId is 300, state is pending
    const opAfterSecondRetry = retryRegistry.getRetryOperation(token);
    expect(opAfterSecondRetry).toMatchObject({
      sourceMessageId: 300,
      nextChunkIndex: 0,
      state: "pending",
    });
    expect(secondApi.editMessageReplyMarkup).toHaveBeenCalledWith(2002, 200, { reply_markup: undefined });
    expect(secondApi.editMessageReplyMarkup).toHaveBeenCalledWith(
      2002,
      300,
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
  });

  it("invalidates a claimed retry token after a terminal provider failure", async () => {
    vi.spyOn(geminiPool, "resolveTtsKeyLease").mockResolvedValue({
      ok: true,
      keyId: "key-1",
      apiKey: "secret-gemini-key",
      isPrimary: true,
      label: "Primary key",
    });
    const token = retryRegistry.registerRetryOperation({
      actorId: 42,
      chatId: 100,
      threadId: null,
      sourceMessageId: 222,
      sessionRoute,
      text: "Fail permanently",
      nextChunkIndex: 0,
    })!;
    retryRegistry.claimRetryOperation(token);

    const fakeApi = {
      sendMessage: vi.fn().mockResolvedValue({ message_id: 222 }),
      editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
      sendAudio: vi.fn().mockResolvedValue(true),
    };

    await orchestrateGeminiTts({
      api: fakeApi,
      sessionRoute,
      chatId: 100,
      threadId: null,
      chunks: ["Fail permanently"],
      retryToken: token,
      synthesizeSpeech: vi.fn().mockRejectedValue(new TtsProviderError("Bad request", 400)),
    });

    expect(retryRegistry.getRetryOperation(token)).toBeUndefined();
  });
});
