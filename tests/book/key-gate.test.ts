import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../../src/config.js";
import {
  BookGeminiKeyCoolingError,
  BookGeminiKeyUnavailableError,
  recordKeyRateLimit,
  resolveBookKeyLease,
  resetKeyGateStateForTests,
} from "../../src/book/key-gate.js";
import { KeyCooldownStore } from "../../src/book/key-cooldown-store.js";
import { keyIdFor } from "../helpers/key-id.js";
import { TtsProviderError } from "../../src/tts/client.js";

const POOL_KEY = "AIza-fake-gate-pool-333333333333333";
const PRIMARY_A = "AIza-fake-gate-primary-A-44444444";
const PRIMARY_B = "AIza-fake-gate-primary-B-55555555";
const NOW = Date.now();

describe("book key gate", () => {
  let dir: string;
  let storePath: string;
  let savedPrimary: string;
  let savedKeysDir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(process.env.TMPDIR ?? os.tmpdir(), "gate-"));
    await chmod(dir, 0o700);
    storePath = path.join(dir, "store", "cooldowns.json");
    savedPrimary = config.tts.geminiApiKey;
    savedKeysDir = config.tts.geminiKeysDir;
    resetKeyGateStateForTests();
    process.env.OPENCODE_TELEGRAM_HOME = dir;
    config.tts.geminiApiKey = PRIMARY_A;
    config.tts.geminiKeysDir = dir;
  });

  afterEach(async () => {
    config.tts.geminiApiKey = savedPrimary;
    config.tts.geminiKeysDir = savedKeysDir;
    delete process.env.OPENCODE_TELEGRAM_HOME;
    await rm(dir, { recursive: true, force: true });
  });

  async function writePoolKey(): Promise<string> {
    const filePath = path.join(dir, "pool.json");
    await writeFile(filePath, JSON.stringify({ gemini_api_key: POOL_KEY }));
    await chmod(filePath, 0o600);
    return keyIdFor(dir, PRIMARY_A, POOL_KEY, dir);
  }

  it("fails with a typed error when the selected pool key is missing", async () => {
    const store = new KeyCooldownStore(storePath);

    await expect(resolveBookKeyLease("0000000000000000", store, NOW)).rejects.toBeInstanceOf(
      BookGeminiKeyUnavailableError,
    );
  });

  it("does not fall back to the primary key when the pool directory is unset", async () => {
    config.tts.geminiKeysDir = "";
    const store = new KeyCooldownStore(storePath);

    await expect(resolveBookKeyLease("0000000000000000", store, NOW)).rejects.toBeInstanceOf(
      BookGeminiKeyUnavailableError,
    );
  });

  it("resolves a selected pool key to its API key", async () => {
    const keyId = await writePoolKey();
    const lease = await resolveBookKeyLease(keyId, new KeyCooldownStore(storePath), NOW);

    expect(lease).toEqual({ keyId, apiKey: POOL_KEY });
  });

  it("refuses a cooling key before any request, without rewriting the cooldown", async () => {
    const keyId = await writePoolKey();
    const store = new KeyCooldownStore(storePath);
    await store.recordCooldown(keyId, {
      cooldownUntil: new Date(NOW + 60_000).toISOString(),
      source: "retry-after",
    });

    const error = await resolveBookKeyLease(keyId, store, NOW).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BookGeminiKeyCoolingError);
    expect((error as BookGeminiKeyCoolingError).cooldown.source).toBe("retry-after");
  });

  it("follows primary rotation and does not carry the old primary's cooldown over", async () => {
    const store = new KeyCooldownStore(storePath);
    await store.recordCooldown(await keyIdFor(dir, PRIMARY_A, PRIMARY_A, dir), {
      cooldownUntil: new Date(NOW + 60_000).toISOString(),
      source: "estimated",
    });

    await expect(resolveBookKeyLease(undefined, store, NOW)).rejects.toBeInstanceOf(
      BookGeminiKeyCoolingError,
    );

    config.tts.geminiApiKey = PRIMARY_B;
    const lease = await resolveBookKeyLease(undefined, store, NOW);
    expect(lease.apiKey).toBe(PRIMARY_B);
    expect(lease.keyId).toBe(await keyIdFor(dir, PRIMARY_B, PRIMARY_B, dir));
  });

  it("records a 429 cooldown durably before returning the typed error", async () => {
    const keyId = await writePoolKey();
    const storeA = new KeyCooldownStore(storePath);
    const received = new Date(NOW);
    const rateLimit = new TtsProviderError("Gemini TTS API returned HTTP 429", 429, undefined, 120);

    const error = await recordKeyRateLimit(keyId, rateLimit, received, storeA);

    expect(error).toBeInstanceOf(BookGeminiKeyCoolingError);
    expect(error.durable).toBe(true);
    const restarted = new KeyCooldownStore(storePath);
    expect((await restarted.getAvailability(keyId, NOW + 119_000)).available).toBe(false);
    expect((await restarted.getAvailability(keyId, NOW + 120_000)).available).toBe(true);
  });

  it("uses the 60-minute ESTIMATED fallback when the 429 carries no delay", async () => {
    const keyId = await writePoolKey();
    const store = new KeyCooldownStore(storePath);
    const rateLimit = new TtsProviderError("Gemini TTS API returned HTTP 429", 429);

    const error = await recordKeyRateLimit(keyId, rateLimit, new Date(NOW), store);

    expect(error.cooldown.source).toBe("estimated");
    expect(Date.parse(error.cooldown.cooldownUntil)).toBe(NOW + 60 * 60 * 1000);
  });

  it("falls back to the 60-minute ESTIMATED cooldown when Retry-After is out of Date range", async () => {
    const keyId = await writePoolKey();
    const store = new KeyCooldownStore(storePath);
    const rateLimit = new TtsProviderError("Gemini TTS API returned HTTP 429", 429, undefined, 1e20);

    const error = await recordKeyRateLimit(keyId, rateLimit, new Date(NOW), store);

    expect(error.cooldown.source).toBe("estimated");
    expect(Date.parse(error.cooldown.cooldownUntil)).toBe(NOW + 60 * 60 * 1000);
  });

  it("keeps the key blocked in process and marks the error non-durable when the write fails", async () => {
    const keyId = await writePoolKey();
    await writeFile(path.join(dir, "blocker"), "file");
    const store = new KeyCooldownStore(path.join(dir, "blocker", "cooldowns.json"));
    const rateLimit = new TtsProviderError("Gemini TTS API returned HTTP 429", 429, undefined, 30);

    const error = await recordKeyRateLimit(keyId, rateLimit, new Date(NOW), store);

    expect(error.durable).toBe(false);
    expect((await store.getAvailability(keyId, NOW + 1000)).available).toBe(false);
  });

  it("fails with typed BookGeminiKeyUnavailableError when a selected pool key file is deleted, making zero HTTP calls", async () => {
    const keyId = await writePoolKey();
    const store = new KeyCooldownStore(storePath);

    // Initial lease resolution succeeds with pool key
    const lease = await resolveBookKeyLease(keyId, store, NOW);
    expect(lease.apiKey).toBe(POOL_KEY);

    // Delete the pool key file
    await rm(path.join(dir, "pool.json"));

    // Track any network calls
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    try {
      await expect(resolveBookKeyLease(keyId, store, NOW)).rejects.toBeInstanceOf(
        BookGeminiKeyUnavailableError,
      );
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
