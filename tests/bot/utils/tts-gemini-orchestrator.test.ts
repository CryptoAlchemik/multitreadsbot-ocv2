import { describe, it, expect, beforeEach, vi } from "vitest";
import { orchestrateGeminiTts } from "../../../src/bot/utils/tts-gemini-orchestrator.js";
import * as geminiPool from "../../../src/tts/gemini-pool.js";
import * as retryRegistry from "../../../src/tts/retry-registry.js";
import { TtsProviderError, type TtsResult } from "../../../src/tts/client.js";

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

  it("renews retry controls after a second 429", async () => {
    vi.spyOn(geminiPool, "resolveTtsKeyLease").mockResolvedValue({
      ok: true,
      keyId: "key-1",
      apiKey: "secret-gemini-key",
      isPrimary: true,
      label: "Primary key",
    });
    vi.spyOn(geminiPool, "recordTtsRateLimit").mockResolvedValue({
      handled: true,
      durable: true,
      decision: { cooldownUntil: new Date(Date.now() + 120000).toISOString(), source: "retry-after" },
    });
    const token = retryRegistry.registerRetryOperation({
      actorId: 42,
      chatId: 100,
      threadId: null,
      sourceMessageId: 222,
      sessionRoute,
      text: "Retry this chunk",
      nextChunkIndex: 0,
    });
    expect(token).not.toBeNull();
    if (token === null) throw new Error("Expected retry token");
    retryRegistry.claimRetryOperation(token);

    const result = await orchestrateGeminiTts({
      api: { ...fakeApi, sendMessage: vi.fn().mockResolvedValue({ message_id: 333 }) },
      sessionRoute,
      chatId: 100,
      threadId: null,
      actorId: 42,
      chunks: ["Retry this chunk"],
      retryToken: token,
      synthesizeSpeech: vi.fn().mockRejectedValue(new TtsProviderError("Quota exceeded", 429, undefined, 120)),
    });

    expect(result.outcome).toBe("rate_limited");
    expect(retryRegistry.getRetryOperation(token)).toMatchObject({
      sourceMessageId: 333,
      nextChunkIndex: 0,
      state: "pending",
    });
    expect(fakeApi.editMessageReplyMarkup).toHaveBeenCalledWith(100, 222, { reply_markup: undefined });
    expect(fakeApi.editMessageReplyMarkup).toHaveBeenCalledWith(
      100,
      333,
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
  });
});
