import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import {
  resolveTtsKeyLease,
  recordTtsRateLimit,
} from "../../src/tts/gemini-pool.js";
import * as keyGate from "../../src/book/key-gate.js";
import * as keyPool from "../../src/book/key-pool.js";
import { KeyCooldownStore, KeyCooldownStoreError } from "../../src/book/key-cooldown-store.js";
import {
  __resetSettingsForTests,
  setGlobalTtsGeminiKeyId,
} from "../../src/settings/manager.js";
import { TtsProviderError } from "../../src/tts/client.js";

describe("TTS Gemini Pool", () => {
  let mockStore: KeyCooldownStore;

  beforeEach(() => {
    __resetSettingsForTests();
    vi.restoreAllMocks();

    mockStore = new KeyCooldownStore("/tmp/test-cooldowns.json");
    vi.spyOn(keyGate, "keyStore").mockReturnValue(mockStore);

    vi.spyOn(keyGate, "loadCatalogForConfig").mockResolvedValue({
      entries: [
        { id: "key-primary-id", label: "Primary key", isPrimary: true, apiKey: "primary-secret-key" },
        { id: "key-pool-2-id", label: "Key 2", isPrimary: false, apiKey: "pool-2-secret-key" },
        { id: "key-pool-3-id", label: "Key 3", isPrimary: false, apiKey: "pool-3-secret-key" },
      ],
      skipped: [],
    });
  });

  afterEach(() => {
    __resetSettingsForTests();
  });

  it("resolves unset global key ID to the catalog primary entry", async () => {
    vi.spyOn(mockStore, "getAvailability").mockResolvedValue({ available: true });

    const lease = await resolveTtsKeyLease(1_000_000);
    expect(lease).toEqual({
      ok: true,
      keyId: "key-primary-id",
      apiKey: "primary-secret-key",
      isPrimary: true,
      label: "Primary key",
    });
  });

  it("resolves explicitly set global key ID to the matching catalog entry", async () => {
    await setGlobalTtsGeminiKeyId("key-pool-2-id");
    vi.spyOn(mockStore, "getAvailability").mockResolvedValue({ available: true });

    const lease = await resolveTtsKeyLease(1_000_000);
    expect(lease).toEqual({
      ok: true,
      keyId: "key-pool-2-id",
      apiKey: "pool-2-secret-key",
      isPrimary: false,
      label: "Key 2",
    });
  });

  it("returns selected_key_missing when stored ID is not found in catalog, with zero fallback", async () => {
    await setGlobalTtsGeminiKeyId("key-removed-from-disk");
    vi.spyOn(mockStore, "getAvailability").mockResolvedValue({ available: true });

    const lease = await resolveTtsKeyLease(1_000_000);
    expect(lease).toEqual({
      ok: false,
      reason: "selected_key_missing",
      keyId: "key-removed-from-disk",
    });
  });

  it("returns cooling when the selected key has an active cooldown", async () => {
    const until = new Date(2_000_000).toISOString();
    vi.spyOn(mockStore, "getAvailability").mockResolvedValue({
      available: false,
      record: { cooldownUntil: until, source: "retry-after" },
    });

    const lease = await resolveTtsKeyLease(1_000_000);
    expect(lease).toEqual({
      ok: false,
      reason: "cooling",
      keyId: "key-primary-id",
      cooldownUntil: until,
      source: "retry-after",
    });
  });

  it("treats exact expiry boundary (now === cooldownUntil) as eligible", async () => {
    const expiryTime = 2_000_000;
    const until = new Date(expiryTime).toISOString();
    vi.spyOn(mockStore, "getAvailability").mockImplementation(async (_id, now) => {
      return now >= expiryTime
        ? { available: true }
        : { available: false, record: { cooldownUntil: until, source: "retry-after" } };
    });

    // 1ms before expiry -> cooling
    const leaseBefore = await resolveTtsKeyLease(expiryTime - 1);
    expect(leaseBefore.ok).toBe(false);

    // Exact expiry -> eligible
    const leaseExact = await resolveTtsKeyLease(expiryTime);
    expect(leaseExact.ok).toBe(true);
  });

  it("returns catalog_unavailable when catalog loading fails", async () => {
    vi.spyOn(keyGate, "loadCatalogForConfig").mockRejectedValue(
      new keyPool.GeminiKeyPoolConfigError("dir-unavailable"),
    );

    const lease = await resolveTtsKeyLease(1_000_000);
    expect(lease).toEqual({ ok: false, reason: "catalog_unavailable" });
  });

  it("returns cooldown_store_unavailable when store throws KeyCooldownStoreError", async () => {
    vi.spyOn(mockStore, "getAvailability").mockRejectedValue(
      new KeyCooldownStoreError("locked"),
    );

    const lease = await resolveTtsKeyLease(1_000_000);
    expect(lease).toEqual({ ok: false, reason: "cooldown_store_unavailable" });
  });

  it("records rate limit and returns durable status", async () => {
    const error = new TtsProviderError("Rate limit", 429, undefined, 30);
    vi.spyOn(mockStore, "recordCooldown").mockResolvedValue({ durable: true });

    const outcome = await recordTtsRateLimit("key-primary-id", error, new Date(1_000_000));
    expect(outcome.handled).toBe(true);
    expect(outcome.durable).toBe(true);
    expect(outcome.decision?.source).toBe("retry-after");
  });

  it("reports durable: false when cooldown write fails", async () => {
    const error = new TtsProviderError("Rate limit", 429, undefined, 60);
    vi.spyOn(mockStore, "recordCooldown").mockResolvedValue({ durable: false });

    const outcome = await recordTtsRateLimit("key-primary-id", error, new Date(1_000_000));
    expect(outcome.handled).toBe(true);
    expect(outcome.durable).toBe(false);
  });
});
