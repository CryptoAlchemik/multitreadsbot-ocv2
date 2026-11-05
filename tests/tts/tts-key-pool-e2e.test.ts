import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { config } from "../../src/config.js";
import {
  __resetSettingsForTests,
  getGlobalTtsGeminiKeyId,
  setGlobalTtsGeminiKeyId,
} from "../../src/settings/manager.js";
import {
  keyStore,
  loadCatalogForConfig,
  resetKeyGateStateForTests,
} from "../../src/book/key-gate.js";
import { resolveBookKeyLease } from "../../src/book/key-gate.js";
import {
  resolveTtsKeyLease,
  recordTtsRateLimit,
} from "../../src/tts/gemini-pool.js";
import {
  getRetryOperation,
  resetRetryRegistryForTests,
} from "../../src/tts/retry-registry.js";
import { handleTtsRetryCallback } from "../../src/bot/handlers/tts-retry-actions.js";
import { orchestrateGeminiTts } from "../../src/bot/utils/tts-gemini-orchestrator.js";
import { TtsProviderError } from "../../src/tts/client.js";
import * as routeValidator from "../../src/session/route-validator.js";
import type { Context } from "grammy";
import type { TelegramAudioApi } from "../../src/bot/utils/tts-gemini-orchestrator.js";
import { synthesizeSpeech } from "../../src/tts/client.js";
import { convertAudio } from "../../src/tts/audio-converter.js";

describe("TTS shared key pool E2E integration", () => {
  let tmpAppHome: string;
  let tmpKeysDir: string;
  const originalAppHome = process.env.OPENCODE_TELEGRAM_HOME;
  const originalGeminiApiKey = config.tts.geminiApiKey;
  const originalKeysDir = config.tts.geminiKeysDir;
  const originalAllowedUsers = [...config.telegram.allowedUserIds];

  beforeEach(async () => {
    tmpAppHome = await fs.mkdtemp(path.join(os.tmpdir(), "tts-pool-app-"));
    tmpKeysDir = await fs.mkdtemp(path.join(os.tmpdir(), "tts-pool-keys-"));
    process.env.OPENCODE_TELEGRAM_HOME = tmpAppHome;

    // Create a secondary pool key file
    await fs.writeFile(
      path.join(tmpKeysDir, "key2.json"),
      JSON.stringify({ gemini_api_key: "secondary-gemini-api-key-value" }),
      "utf8",
    );
    await fs.chmod(tmpKeysDir, 0o700);
    await fs.chmod(path.join(tmpKeysDir, "key2.json"), 0o600);

    config.tts.geminiApiKey = "primary-gemini-api-key-value";
    config.tts.geminiKeysDir = tmpKeysDir;
    config.telegram.allowedUserIds = [777, 888];

    __resetSettingsForTests();
    resetKeyGateStateForTests();
    resetRetryRegistryForTests();
    vi.restoreAllMocks();
  });

  afterEach(async () => {
    if (originalAppHome !== undefined) {
      process.env.OPENCODE_TELEGRAM_HOME = originalAppHome;
    } else {
      delete process.env.OPENCODE_TELEGRAM_HOME;
    }
    config.tts.geminiApiKey = originalGeminiApiKey;
    config.tts.geminiKeysDir = originalKeysDir;
    config.telegram.allowedUserIds = originalAllowedUsers;

    __resetSettingsForTests();
    resetKeyGateStateForTests();
    resetRetryRegistryForTests();

    await fs.rm(tmpAppHome, { recursive: true, force: true }).catch(() => undefined);
    await fs.rm(tmpKeysDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it("proves cross-feature cooldown sharing and independent selection", async () => {
    const catalog = await loadCatalogForConfig();
    expect(catalog.entries.length).toBe(2);

    const primaryEntry = catalog.entries.find((e) => e.isPrimary)!;
    const secondaryEntry = catalog.entries.find((e) => !e.isPrimary)!;
    expect(primaryEntry).toBeDefined();
    expect(secondaryEntry).toBeDefined();

    // 1. Initial state: both keys available for book and TTS
    const now = Date.now();
    const store = keyStore();
    const ttsLease1 = await resolveTtsKeyLease(now);
    expect(ttsLease1.ok).toBe(true);
    if (ttsLease1.ok) expect(ttsLease1.keyId).toBe(primaryEntry.id);

    const bookLease1 = await resolveBookKeyLease(undefined, store, now);
    expect(bookLease1.keyId).toBe(primaryEntry.id);

    // 2. TTS experiences 429 on primary key (300 seconds into the future)
    const error429 = new TtsProviderError("Rate limit", 429, undefined, 300);
    const rateLimitOutcome = await recordTtsRateLimit(primaryEntry.id, error429, new Date(now));
    expect(rateLimitOutcome.handled).toBe(true);
    expect(rateLimitOutcome.durable).toBe(true);

    // 3. TTS cooldown blocks book from using primary key
    await expect(resolveBookKeyLease(undefined, store, now)).rejects.toThrow(/cooling/);

    // 4. TTS cooldown blocks TTS from using primary key
    const ttsLeaseCooling = await resolveTtsKeyLease(now);
    expect(ttsLeaseCooling.ok).toBe(false);
    if (!ttsLeaseCooling.ok) expect(ttsLeaseCooling.reason).toBe("cooling");

    // 5. Select secondary key in TTS: updates global TTS only, does NOT touch book selection
    await setGlobalTtsGeminiKeyId(secondaryEntry.id);
    expect(getGlobalTtsGeminiKeyId()).toBe(secondaryEntry.id);

    // Book with undefined selection still points to primary key (and still cooling)
    await expect(resolveBookKeyLease(undefined, store, now)).rejects.toThrow(/cooling/);

    // TTS now resolves to secondary key and is eligible
    const ttsLeaseSecondary = await resolveTtsKeyLease(now);
    expect(ttsLeaseSecondary.ok).toBe(true);
    if (ttsLeaseSecondary.ok) {
      expect(ttsLeaseSecondary.keyId).toBe(secondaryEntry.id);
      expect(ttsLeaseSecondary.apiKey).toBe("secondary-gemini-api-key-value");
    }
  });

  it("covers full 429 flow: error -> choose key -> retry -> audio delivery", async () => {
    vi.spyOn(routeValidator, "validateSessionRouteBinding").mockResolvedValue({ ok: true });
    const catalog = await loadCatalogForConfig();
    const primaryEntry = catalog.entries.find((e) => e.isPrimary)!;
    const secondaryEntry = catalog.entries.find((e) => !e.isPrimary)!;

    const fakeApi = {
      sendMessage: vi.fn().mockResolvedValue({ message_id: 8888 }),
      editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
      editMessageText: vi.fn().mockResolvedValue(true),
      sendAudio: vi.fn().mockResolvedValue({ message_id: 9999 }),
      sendVoice: vi.fn().mockResolvedValue({ message_id: 9999 }),
    };

    // Step 1: Synthesis returns 429 on primary key
    let synthCalls = 0;
    const synthSpeech = vi.fn<typeof synthesizeSpeech>(async (_text, opts) => {
      synthCalls += 1;
      if (opts?.apiKeyOverride === "primary-gemini-api-key-value") {
        throw new TtsProviderError("Quota exceeded", 429, undefined, 120);
      }
      return {
        buffer: Buffer.from("RIFFtestWAVE"),
        filename: "assistant-reply.wav",
        mimeType: "audio/wav",
      };
    });
    const convertAudioMock: typeof convertAudio = async (input) => ({
      buffer: input,
      filename: "audio.wav",
      mimeType: "audio/wav",
    });

    const route = { serverId: "srv1", sessionId: "ses1" };
    const orchestrateResult = await orchestrateGeminiTts({
      api: fakeApi as unknown as TelegramAudioApi,
      sessionRoute: route,
      chatId: 100,
      threadId: null,
      actorId: 777,
      chunks: ["Please read this important message aloud"],
      synthesizeSpeech: synthSpeech,
      convertAudio: convertAudioMock,
    });

    expect(orchestrateResult.outcome).toBe("rate_limited");
    if (orchestrateResult.outcome !== "rate_limited") throw new Error("Expected rate-limited outcome");
    const retryToken = orchestrateResult.retryToken;
    expect(retryToken).toBeTruthy();

    // Verify error message was sent with Choose key & Retry keyboard
    expect(fakeApi.sendMessage).toHaveBeenCalled();
    expect(fakeApi.editMessageReplyMarkup).toHaveBeenCalledWith(
      100,
      8888,
      expect.objectContaining({ reply_markup: expect.anything() }),
    );

    // Step 2: User clicks "Choose key" (kc)
    const chooseCtx = {
      callbackQuery: { data: `tts:kc:${retryToken}`, message: { message_id: 8888, message_thread_id: null } },
      from: { id: 777 },
      chat: { id: 100 },
      api: fakeApi,
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
      editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
    } as unknown as Context;
    const handledChoose = await handleTtsRetryCallback(chooseCtx);
    expect(handledChoose).toBe(true);
    expect(chooseCtx.editMessageReplyMarkup).toHaveBeenCalled();

    // Step 3: User selects Key 2 (sk)
    const setKeyCtx = {
      callbackQuery: { data: `tts:sk:${retryToken}:${secondaryEntry.id}`, message: { message_id: 8888, message_thread_id: null } },
      from: { id: 777 },
      chat: { id: 100 },
      api: fakeApi,
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
      editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
    } as unknown as Context;
    const handledSetKey = await handleTtsRetryCallback(setKeyCtx);
    expect(handledSetKey).toBe(true);
    expect(getGlobalTtsGeminiKeyId()).toBe(secondaryEntry.id);
    expect(synthCalls).toBe(1); // Zero provider calls made during key selection!

    // Step 4: User clicks "Retry" (rk)
    const retryCtx = {
      callbackQuery: { data: `tts:rk:${retryToken}`, message: { message_id: 8888, message_thread_id: null } },
      from: { id: 777 },
      chat: { id: 100 },
      api: fakeApi,
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
      editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
      editMessageText: vi.fn().mockResolvedValue(true),
    } as unknown as Context;
    const handledRetry = await handleTtsRetryCallback(
      retryCtx,
      undefined,
      undefined,
      undefined,
      { synthesizeSpeech: synthSpeech, convertAudio: convertAudioMock },
    );
    expect(handledRetry).toBe(true);

    // Verify audio was synthesized with the secondary key and sent
    expect(synthSpeech).toHaveBeenCalledWith(
      "Please read this important message aloud",
      { apiKeyOverride: "secondary-gemini-api-key-value" },
    );
    expect(fakeApi.sendAudio).toHaveBeenCalled();

    // Verify retry operation is consumed
    expect(getRetryOperation(retryToken)).toBeUndefined();
  });
});
