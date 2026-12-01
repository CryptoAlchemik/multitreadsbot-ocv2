import { describe, it, expect, beforeEach, vi } from "vitest";
import { orchestrateGeminiTts } from "../../../src/bot/utils/tts-gemini-orchestrator.js";
import * as geminiPool from "../../../src/tts/gemini-pool.js";
import * as retryRegistry from "../../../src/tts/retry-registry.js";
import { TtsProviderError, type TtsResult } from "../../../src/tts/client.js";
import { t } from "../../../src/i18n/index.js";
import { logger } from "../../../src/utils/logger.js";

describe("TTS Gemini orchestrator", () => {
  const sessionRoute = { serverId: "srv1", sessionId: "ses1" };
  let fakeApi: any;

  const sampleSpeechResult: TtsResult = {
    buffer: Buffer.from("RIFF1234WAVE"),
    filename: "assistant-reply.wav",
    mimeType: "audio/wav",
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    retryRegistry.resetRetryRegistryForTests();

    fakeApi = {
      sendAudio: vi.fn().mockResolvedValue({ message_id: 111 }),
      sendVoice: vi.fn().mockResolvedValue({ message_id: 111 }),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 222 }),
      editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
    };
  });

  it("happy path: synthesizes speech using the leased Gemini key and delivers audio", async () => {
    vi.spyOn(geminiPool, "resolveTtsKeyLease").mockResolvedValue({
      ok: true,
      keyId: "key-1",
      apiKey: "secret-gemini-key",
      isPrimary: true,
      label: "Primary key",
    });

    const synthSpy = vi.fn().mockResolvedValue(sampleSpeechResult);

    const result = await orchestrateGeminiTts({
      api: fakeApi as any,
      sessionRoute,
      chatId: 100,
      threadId: null,
      actorId: 42,
      chunks: ["Hello world"],
      synthesizeSpeech: synthSpy,
      convertAudio: ((speech: any) => speech) as any,
    });

    expect(result.outcome).toBe("success");
    expect(synthSpy).toHaveBeenCalledWith("Hello world", { apiKeyOverride: "secret-gemini-key" });
    expect(fakeApi.sendAudio).toHaveBeenCalled();
  });

  it("handles selected_key_missing: makes zero synthesis calls and sends recovery advice", async () => {
    vi.spyOn(geminiPool, "resolveTtsKeyLease").mockResolvedValue({
      ok: false,
      reason: "selected_key_missing",
      keyId: "old-deleted-key",
    });

    const synthSpy = vi.fn();

    const result = await orchestrateGeminiTts({
      api: fakeApi as any,
      sessionRoute,
      chatId: 100,
      threadId: null,
      actorId: 42,
      chunks: ["Hello world"],
      synthesizeSpeech: synthSpy,
    });

    expect(result.outcome).toBe("selected_key_missing");
    expect(synthSpy).not.toHaveBeenCalled();
    expect(fakeApi.sendMessage).toHaveBeenCalledWith(
      100,
      expect.stringContaining("Selected Gemini key is no longer available"),
      expect.any(Object),
    );
  });

  it("invalidates the retry operation and notifies the user when delivery yields no message ID", async () => {
    vi.spyOn(geminiPool, "resolveTtsKeyLease").mockResolvedValue({
      ok: true,
      keyId: "key-1",
      apiKey: "secret-gemini-key",
      isPrimary: true,
      label: "Primary key",
    });
    const invalidateSpy = vi.spyOn(retryRegistry, "invalidateRetryOperation");
    fakeApi.sendAudio = vi.fn().mockResolvedValue({});

    const result = await orchestrateGeminiTts({
      api: fakeApi as any,
      sessionRoute,
      chatId: 100,
      threadId: null,
      actorId: 42,
      chunks: ["Hello world"],
      retryToken: "retry-token-null",
      synthesizeSpeech: vi.fn().mockResolvedValue(sampleSpeechResult),
      convertAudio: ((speech: any) => speech) as any,
    });

    expect(result.outcome).toBe("provider_failure");
    expect(invalidateSpy).toHaveBeenCalledWith("retry-token-null");
    expect(fakeApi.sendMessage).toHaveBeenCalledWith(100, t("tts.failed"), expect.any(Object));
  });

  it("logs provider failures without raw error details", async () => {
    vi.spyOn(geminiPool, "resolveTtsKeyLease").mockResolvedValue({
      ok: true, keyId: "key-1", apiKey: "secret-gemini-key", isPrimary: true, label: "Primary key",
    });
    const error = new TtsProviderError("provider leaked SECRET_TEXT", 503, "SECRET_TEXT");
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => undefined);

    const result = await orchestrateGeminiTts({
      api: fakeApi as any, sessionRoute, chatId: 100, threadId: null, chunks: ["Hello"],
      synthesizeSpeech: vi.fn().mockRejectedValue(error),
    });

    expect(result.outcome).toBe("provider_failure");
    expect(JSON.stringify(warnSpy.mock.calls)).not.toContain("SECRET_TEXT");
    expect(warnSpy.mock.calls[0]?.[1]).toMatchObject({ errorName: "TtsProviderError", errorCategory: "provider", error_code: 503 });
    warnSpy.mockRestore();
  });

  it("handles cooling key at preflight: makes zero synthesis calls and displays availability", async () => {
    const until = new Date(Date.now() + 60000).toISOString();
    vi.spyOn(geminiPool, "resolveTtsKeyLease").mockResolvedValue({
      ok: false,
      reason: "cooling",
      keyId: "key-1",
      cooldownUntil: until,
      source: "retry-after",
    });

    const synthSpy = vi.fn();

    const result = await orchestrateGeminiTts({
      api: fakeApi as any,
      sessionRoute,
      chatId: 100,
      threadId: null,
      actorId: 42,
      chunks: ["Hello world"],
      synthesizeSpeech: synthSpy,
    });

    expect(result.outcome).toBe("rate_limited");
    expect(synthSpy).not.toHaveBeenCalled();
    expect(fakeApi.sendMessage).toHaveBeenCalledWith(
      100,
      expect.stringContaining("cooling"),
      expect.any(Object),
    );
  });

  it("handles 429 quota: persists cooldown, registers bounded retry operation, and attaches controls", async () => {
    vi.spyOn(geminiPool, "resolveTtsKeyLease").mockResolvedValue({
      ok: true,
      keyId: "key-1",
      apiKey: "secret-gemini-key",
      isPrimary: true,
      label: "Primary key",
    });

    const error429 = new TtsProviderError("Quota exceeded", 429, undefined, 120);
    const synthSpy = vi.fn().mockRejectedValue(error429);
    vi.spyOn(geminiPool, "recordTtsRateLimit").mockResolvedValue({
      handled: true,
      durable: true,
      decision: { cooldownUntil: new Date(Date.now() + 120000).toISOString(), source: "retry-after" },
    });

    const result = await orchestrateGeminiTts({
      api: fakeApi as any,
      sessionRoute,
      chatId: 100,
      threadId: null,
      actorId: 42,
      chunks: ["Hello world chunk 1"],
      synthesizeSpeech: synthSpy,
    });

    expect(result.outcome).toBe("rate_limited");
    expect(result).toHaveProperty("retryToken");
    expect(fakeApi.sendMessage).toHaveBeenCalled();
    expect(fakeApi.editMessageReplyMarkup).toHaveBeenCalledWith(
      100,
      222,
      expect.objectContaining({ reply_markup: expect.anything() }),
    );

    // Verify registered operation in volatile registry
    const token = (result as any).retryToken;
    const op = retryRegistry.getRetryOperation(token);
    expect(op).toBeDefined();
    expect(op?.sourceMessageId).toBe(222);
    expect(op?.actorId).toBe(42);
  });

  it("records a 429 cooldown in the durable store instead of only rethrowing", async () => {
    vi.spyOn(geminiPool, "resolveTtsKeyLease").mockResolvedValue({
      ok: true,
      keyId: "key-1",
      apiKey: "secret-gemini-key",
      isPrimary: true,
      label: "Primary key",
    });
    const error429 = new TtsProviderError("Quota exceeded", 429, undefined, 120);
    const recordSpy = vi.spyOn(geminiPool, "recordTtsRateLimit").mockResolvedValue({
      handled: true,
      durable: true,
      decision: { cooldownUntil: new Date(Date.now() + 120000).toISOString(), source: "retry-after" },
    });

    const result = await orchestrateGeminiTts({
      api: fakeApi as any,
      sessionRoute,
      chatId: 100,
      threadId: null,
      actorId: 42,
      chunks: ["Durable quota chunk"],
      synthesizeSpeech: vi.fn().mockRejectedValue(error429),
    });

    expect(recordSpy).toHaveBeenCalledOnce();
    expect(result.outcome).toBe("rate_limited");
  });

  it("fail-closed on 429 cooldown persist failure: shows store unavailable and NO retry controls", async () => {
    vi.spyOn(geminiPool, "resolveTtsKeyLease").mockResolvedValue({
      ok: true,
      keyId: "key-1",
      apiKey: "secret-gemini-key",
      isPrimary: true,
      label: "Primary key",
    });

    const error429 = new TtsProviderError("Quota exceeded", 429, undefined, 120);
    const synthSpy = vi.fn().mockRejectedValue(error429);
    vi.spyOn(geminiPool, "recordTtsRateLimit").mockResolvedValue({
      handled: true,
      durable: false, // write failed!
      decision: { cooldownUntil: new Date(Date.now() + 120000).toISOString(), source: "retry-after" },
    });

    const result = await orchestrateGeminiTts({
      api: fakeApi as any,
      sessionRoute,
      chatId: 100,
      threadId: null,
      actorId: 42,
      chunks: ["Hello world"],
      synthesizeSpeech: synthSpy,
    });

    expect(result.outcome).toBe("cooldown_persist_failed");
    expect(fakeApi.sendMessage).toHaveBeenCalledWith(
      100,
      expect.stringContaining("storage is unavailable"),
      expect.any(Object),
    );
    expect(fakeApi.editMessageReplyMarkup).not.toHaveBeenCalled();
  });

  it("passes durable checkpoint callbacks to the real audio send with the Telegram message ID", async () => {
    vi.spyOn(geminiPool, "resolveTtsKeyLease").mockResolvedValue({
      ok: true,
      keyId: "key-1",
      apiKey: "secret-gemini-key",
      isPrimary: true,
      label: "Primary key",
    });
    const onAudioMessage = vi.fn().mockResolvedValue(undefined);
    const durableRecord = vi.fn().mockResolvedValue(undefined);

    const result = await orchestrateGeminiTts({
      api: fakeApi as any,
      sessionRoute,
      chatId: 100,
      threadId: null,
      actorId: 42,
      chunks: ["Durable chunk"],
      synthesizeSpeech: vi.fn().mockResolvedValue(sampleSpeechResult),
      convertAudio: ((speech: any) => speech) as any,
      onAudioMessage,
      durableRecord,
    });

    expect(result.outcome).toBe("success");
    expect(onAudioMessage).toHaveBeenCalledWith(111);
    expect(durableRecord).toHaveBeenCalledWith(111);
  });

  it("does not checkpoint durable audio when Telegram returns no message ID", async () => {
    vi.spyOn(geminiPool, "resolveTtsKeyLease").mockResolvedValue({
      ok: true,
      keyId: "key-1",
      apiKey: "secret-gemini-key",
      isPrimary: true,
      label: "Primary key",
    });
    fakeApi.sendAudio = vi.fn().mockResolvedValue({});
    fakeApi.sendVoice = undefined;
    const onAudioMessage = vi.fn().mockResolvedValue(undefined);
    const durableRecord = vi.fn().mockResolvedValue(undefined);

    const result = await orchestrateGeminiTts({
      api: fakeApi as any,
      sessionRoute,
      chatId: 100,
      threadId: null,
      actorId: 42,
      chunks: ["Unconfirmed chunk"],
      synthesizeSpeech: vi.fn().mockResolvedValue(sampleSpeechResult),
      convertAudio: ((speech: any) => speech) as any,
      onAudioMessage,
      durableRecord,
    });

    expect(result.outcome).toBe("provider_failure");
    expect(onAudioMessage).not.toHaveBeenCalled();
    expect(durableRecord).not.toHaveBeenCalled();
  });

  it("does not report tts.failed when audio was sent but the durable record write fails", async () => {
    vi.spyOn(geminiPool, "resolveTtsKeyLease").mockResolvedValue({
      ok: true,
      keyId: "key-1",
      apiKey: "secret-gemini-key",
      isPrimary: true,
      label: "Primary key",
    });
    const recordSpy = vi.spyOn(geminiPool, "recordTtsRateLimit");
    const errorSpy = vi.spyOn(logger, "error");
    const durableRecord = vi.fn().mockRejectedValue(new Error("settings write failed"));

    const result = await orchestrateGeminiTts({
      api: fakeApi as any,
      sessionRoute,
      chatId: 100,
      threadId: null,
      actorId: 42,
      chunks: ["Durable failure chunk"],
      synthesizeSpeech: vi.fn().mockResolvedValue(sampleSpeechResult),
      convertAudio: ((speech: any) => speech) as any,
      durableRecord,
    });

    expect(fakeApi.sendAudio).toHaveBeenCalled();
    expect(durableRecord).toHaveBeenCalledWith(111);
    expect(fakeApi.sendMessage).not.toHaveBeenCalledWith(100, t("tts.failed"), expect.anything());
    expect(recordSpy).not.toHaveBeenCalled();
    expect(errorSpy.mock.calls.some(([message]) => String(message).includes("durable record"))).toBe(true);
    expect(result.outcome).toBe("success");
  });

  it("skips already acknowledged chunks during retry", async () => {
    vi.spyOn(geminiPool, "resolveTtsKeyLease").mockResolvedValue({
      ok: true,
      keyId: "key-1",
      apiKey: "secret-gemini-key",
      isPrimary: true,
      label: "Primary key",
    });

    const synthSpy = vi.fn().mockResolvedValue(sampleSpeechResult);

    // Starting at chunk index 1 (chunk 0 was acknowledged in previous attempt)
    const result = await orchestrateGeminiTts({
      api: fakeApi as any,
      sessionRoute,
      chatId: 100,
      threadId: null,
      actorId: 42,
      chunks: ["Chunk 0", "Chunk 1"],
      startingChunkIndex: 1,
      synthesizeSpeech: synthSpy,
      convertAudio: ((speech: any) => speech) as any,
    });

    expect(result.outcome).toBe("success");
    // Only Chunk 1 synthesized
    expect(synthSpy).toHaveBeenCalledTimes(1);
    expect(synthSpy).toHaveBeenCalledWith("Chunk 1", expect.any(Object));
  });
});
