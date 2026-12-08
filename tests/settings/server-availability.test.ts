import os from "node:os";
import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { mkdtemp, rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setRuntimeMode } from "../../src/runtime/mode.js";
import {
  __resetSettingsForTests,
  __waitForSettingsWritesForTests,
  clearServerUnavailable,
  getServerAvailability,
  getUnavailableServerIds,
  loadSettings,
  muteServerAvailabilityNotifications,
  setServerUnavailable,
  getDeliveryOrigin,
  claimAssistantDelivery,
  getAssistantDeliveries,
  persistAssistantChunkRetry,
  persistAssistantChunkMessage,
  persistAssistantChunkAttempt,
  markAssistantDeliveryRetryable,
  markAssistantDeliveryUnresolved,
  persistAssistantDeliveryCompletion,
  persistDeliveryOrigin,
  setCurrentProject,
} from "../../src/settings/manager.js";

const unavailableServer = {
  serverId: "staging",
  unavailableSince: "2026-09-03T12:00:00.000Z",
  lastError: "Connection timed out",
  notificationTargets: [{ chatId: -100, threadId: null }],
};

describe("settings server availability", () => {
  let tempHome: string;

  beforeEach(async () => {
    tempHome = await mkdtemp(path.join(os.tmpdir(), "opencode-telegram-settings-"));
    process.env.OPENCODE_TELEGRAM_HOME = tempHome;
    setRuntimeMode("installed");
    __resetSettingsForTests();
  });

  afterEach(async () => {
    __resetSettingsForTests();
    delete process.env.OPENCODE_TELEGRAM_HOME;
    await rm(tempHome, { recursive: true, force: true });
  });

  it("persists an unavailable remote server and clears it", async () => {
    // Given: an empty settings store.
    // When: availability is saved then cleared.
    setServerUnavailable(unavailableServer);
    await __waitForSettingsWritesForTests();

    // Then: the immutable copy is available and clear removes it.
    expect(getServerAvailability("staging")).toEqual(unavailableServer);
    expect(getUnavailableServerIds()).toEqual(["staging"]);

    clearServerUnavailable("staging");
    await __waitForSettingsWritesForTests();

    expect(getServerAvailability("staging")).toBeUndefined();
    expect(getUnavailableServerIds()).toEqual([]);
  });

  it("does not expose mutable availability state", () => {
    // Given: a stored unavailable server.
    setServerUnavailable(unavailableServer);

    // When: a caller mutates its returned copy.
    const returned = getServerAvailability("staging");
    returned?.notificationTargets.push({ chatId: 42, threadId: null });

    // Then: persisted state stays unchanged.
    expect(getServerAvailability("staging")?.notificationTargets).toEqual([
      { chatId: -100, threadId: null },
    ]);
  });

  it("persists reminder metadata without changing legacy outage fields", async () => {
    // Given: an unavailable server with an exponential reminder schedule and a muted incident.
    const record = {
      ...unavailableServer,
      nextNotificationAt: "2026-09-03T12:01:00.000Z",
      notificationIntervalMs: 60_000,
      notificationsMuted: true,
    };

    // When: the record is saved and its settings writes finish.
    setServerUnavailable(record);
    await __waitForSettingsWritesForTests();
    __resetSettingsForTests();
    await loadSettings();

    // Then: legacy fields and reminder metadata are preserved.
    expect(getServerAvailability("staging")).toEqual(record);
  });

  it("mutes only an active server outage", async () => {
    setServerUnavailable(unavailableServer);

    expect(muteServerAvailabilityNotifications("staging")).toBe(true);
    expect(muteServerAvailabilityNotifications("missing")).toBe(false);
    await __waitForSettingsWritesForTests();

    expect(getServerAvailability("staging")?.notificationsMuted).toBe(true);
  });

  it("persists route origins and delivery IDs by server-scoped message identity", async () => {
    // Given: colliding session IDs on separate servers and a private-chat origin.
    // Given: colliding session IDs on distinct servers and one Telegram origin.
    await persistDeliveryOrigin({
      serverId: "staging",
      sessionId: "same",
      chatId: 77,
      threadId: null,
      updateId: 8,
      messageId: 9,
    });
    await __waitForSettingsWritesForTests();
    await persistDeliveryOrigin({ serverId: "other", sessionId: "same", chatId: 88, threadId: 5 });
    await __waitForSettingsWritesForTests();
    expect(getDeliveryOrigin("staging", "same")?.chatId).toBe(77);
    expect(getDeliveryOrigin("other", "same")?.threadId).toBe(5);
    // When: one assistant message is claimed, a chunk is confirmed and delivery commits.
    expect(await claimAssistantDelivery("staging", "same", "msg")).toBe("claimed");
    expect(await claimAssistantDelivery("staging", "same", "msg")).toBe("already_claimed");
    await persistAssistantChunkMessage("staging", "same", "msg", 0, 123);
    await __waitForSettingsWritesForTests();
    await persistAssistantChunkRetry("staging", "same", "msg", 1);
    await __waitForSettingsWritesForTests();
    await persistAssistantDeliveryCompletion("staging", "same", "msg", [123]);
    await __waitForSettingsWritesForTests();
    __resetSettingsForTests();
    await loadSettings();
    expect(getDeliveryOrigin("staging", "same")).toMatchObject({ chatId: 77, threadId: null });
    expect(await claimAssistantDelivery("staging", "same", "msg")).toBe("delivered");
    expect(getDeliveryOrigin("staging", "same")).toMatchObject({ updateId: 8, messageId: 9 });
    // Then: the origin and acknowledged Telegram ID survive reload.
    expect(getAssistantDeliveries()[0]?.telegramMessageIds).toEqual([123]);
  });

  it("preserves per-chunk attempt counts when a delivery is reclaimed", async () => {
    await persistDeliveryOrigin({ serverId: "staging", sessionId: "retry", chatId: 77, threadId: null });
    await claimAssistantDelivery("staging", "retry", "msg");
    await persistAssistantChunkAttempt("staging", "retry", "msg", 0, 3);
    await persistAssistantChunkRetry("staging", "retry", "msg", 3);
    await markAssistantDeliveryRetryable("staging", "retry", "msg");

    expect(await claimAssistantDelivery("staging", "retry", "msg")).toBe("claimed");
    expect(getAssistantDeliveries()[0]?.attemptsByChunk?.["0"]).toBe(3);
  });

  it("preserves acknowledged chunk IDs when a retryable delivery is reclaimed", async () => {
    await persistDeliveryOrigin({ serverId: "staging", sessionId: "reclaim-ids", chatId: 77, threadId: null });
    await claimAssistantDelivery("staging", "reclaim-ids", "msg");
    await persistAssistantChunkMessage("staging", "reclaim-ids", "msg", 0, 901);
    await persistAssistantChunkRetry("staging", "reclaim-ids", "msg", 1);

    expect(await claimAssistantDelivery("staging", "reclaim-ids", "msg")).toBe("claimed");
    expect(getAssistantDeliveries()[0]?.telegramMessageIds).toEqual([901]);
  });

  it("keeps an exhausted-cap attempt count across restart so the cap is not reset", async () => {
    await persistDeliveryOrigin({ serverId: "staging", sessionId: "retry-cap", chatId: 77, threadId: null });
    await claimAssistantDelivery("staging", "retry-cap", "msg");
    await persistAssistantChunkAttempt("staging", "retry-cap", "msg", 0, 4);
    await persistAssistantChunkRetry("staging", "retry-cap", "msg", 4);
    await __resetSettingsForTests();
    await loadSettings();

    expect(await claimAssistantDelivery("staging", "retry-cap", "msg")).toBe("claimed");
    expect(getAssistantDeliveries()[0]?.attemptsByChunk?.["0"]).toBe(4);
  });

  it("rejects malformed per-chunk attempt checkpoints", async () => {
    await persistDeliveryOrigin({ serverId: "staging", sessionId: "retry-invalid", chatId: 77, threadId: null });
    await claimAssistantDelivery("staging", "retry-invalid", "msg");
    await expect(persistAssistantChunkAttempt("staging", "retry-invalid", "msg", 0, 0)).rejects.toThrow();
  });

  it("keeps unrelated setting writes best-effort while delivery writes reject disk errors", async () => {
    // Given: an invalid settings directory causes disk writes to fail.
    const invalidDirectory = path.join(tempHome, "not-a-directory");
    await writeFile(invalidDirectory, "blocker");
    process.env.OPENCODE_TELEGRAM_HOME = invalidDirectory;
    __resetSettingsForTests();
    await loadSettings();

    // When: an unrelated setting write fails.
    setServerUnavailable(unavailableServer);
    await expect(__waitForSettingsWritesForTests()).resolves.toBeUndefined();

    // Then: delivery-origin persistence surfaces the same disk failure.
    await expect(persistDeliveryOrigin({
      serverId: "staging",
      sessionId: "delivery",
      chatId: 77,
      threadId: null,
    })).rejects.toThrow();

    // And later unrelated writes still remain best-effort after the delivery failure.
    process.env.OPENCODE_TELEGRAM_HOME = tempHome;
    setCurrentProject({ id: "project", name: "Project", worktree: "/project" });
    await expect(__waitForSettingsWritesForTests()).resolves.toBeUndefined();
  });

  it("rejects delivery-origin write failures through the supported async setter", async () => {
    const invalidDirectory = path.join(tempHome, "origin-not-a-directory");
    await writeFile(invalidDirectory, "blocker");
    process.env.OPENCODE_TELEGRAM_HOME = invalidDirectory;
    __resetSettingsForTests();
    await loadSettings();
    await expect(persistDeliveryOrigin({ serverId: "staging", sessionId: "origin-failure", chatId: 77, threadId: null })).rejects.toThrow();
  });

  it("ignores malformed optional delivery records while loading existing settings", async () => {
    // Given: otherwise valid settings with malformed new optional fields.
    await persistDeliveryOrigin({
      serverId: "staging",
      sessionId: "kept",
      chatId: 77,
      threadId: null,
    });
    await __waitForSettingsWritesForTests();
    const settingsPath = path.join(tempHome, "settings.json");
    const settings = JSON.parse(await readFile(settingsPath, "utf8")) as Record<string, unknown>;
    settings.deliveryOrigins = [null, { sessionId: "partial" }];
    settings.assistantDeliveries = [{ serverId: "staging", status: "unexpected" }];
    await writeFile(settingsPath, JSON.stringify(settings));

    // When: settings are reloaded from disk.
    __resetSettingsForTests();
    await loadSettings();

    // Then: malformed delivery state is ignored without failing settings load.
    expect(getDeliveryOrigin("staging", "kept")).toBeUndefined();
    expect(getAssistantDeliveries()).toEqual([]);
  });

  it("allows only one concurrent claim for a server-scoped assistant message", async () => {
    // Given: two simultaneous deliveries for one identity.
    // When: both try to claim concurrently.
    const claims = await Promise.all([
      claimAssistantDelivery("staging", "same", "race"),
      claimAssistantDelivery("staging", "same", "race"),
    ]);
    // Then: only one delivery owns the durable claim.
    expect(claims.filter((claim) => claim === "claimed")).toHaveLength(1);
  });

  it("rejects claims without a stable assistant message ID", async () => {
    expect(await claimAssistantDelivery("staging", "same", " ")).toBe("already_claimed");
  });

  it("keeps confirmed chunk IDs when a later chunk fails", async () => {
    // Given: a delivery with a successfully acknowledged first chunk.
    expect(await claimAssistantDelivery("staging", "split", "assistant-split")).toBe("claimed");
    await persistAssistantChunkMessage("staging", "split", "assistant-split", 0, 501);

    // When: a subsequent chunk attempt fails.
    await persistAssistantChunkRetry("staging", "split", "assistant-split", 1);

    // Then: only the confirmed Telegram ID remains associated with retryable state.
    expect(getAssistantDeliveries().find((item) => item.openCodeMessageId === "assistant-split"))
      .toMatchObject({ status: "retryable", telegramMessageIds: [501] });
  });

  it("retains acknowledged IDs when completion checkpoint fails", async () => {
    // Given: a delivery with a confirmed message ID and a settings path that later fails.
    expect(await claimAssistantDelivery("staging", "checkpoint", "assistant-checkpoint")).toBe("claimed");
    await persistAssistantChunkMessage("staging", "checkpoint", "assistant-checkpoint", 0, 607);
    const invalidDirectory = path.join(tempHome, "checkpoint-not-a-directory");
    await writeFile(invalidDirectory, "blocker");
    process.env.OPENCODE_TELEGRAM_HOME = invalidDirectory;

    // When: completion persistence fails.
    await expect(persistAssistantDeliveryCompletion(
      "staging", "checkpoint", "assistant-checkpoint", [607],
    )).rejects.toThrow();

    // Then: the in-memory recovery record remains retryable with the acknowledged ID.
    expect(getAssistantDeliveries().find((item) => item.openCodeMessageId === "assistant-checkpoint"))
      .toMatchObject({ status: "retryable", telegramMessageIds: [607] });
  });

  it("retains retryable state and acknowledged IDs when chunk checkpoint persistence fails", async () => {
    await claimAssistantDelivery("staging", "chunk-checkpoint", "assistant-chunk-checkpoint");
    const invalidDirectory = path.join(tempHome, "chunk-checkpoint-not-a-directory");
    await writeFile(invalidDirectory, "blocker");
    process.env.OPENCODE_TELEGRAM_HOME = invalidDirectory;

    await expect(persistAssistantChunkMessage("staging", "chunk-checkpoint", "assistant-chunk-checkpoint", 1, 708)).rejects.toThrow();

    expect(getAssistantDeliveries()[0]).toMatchObject({ status: "retryable", telegramMessageIds: [0, 708] });
  });

  it("serializes delivery-origin mutation behind a failed delivery write", async () => {
    const invalidDirectory = path.join(tempHome, "origin-serialization-not-a-directory");
    await writeFile(invalidDirectory, "blocker");
    process.env.OPENCODE_TELEGRAM_HOME = invalidDirectory;
    const failedClaim = claimAssistantDelivery("staging", "origin-serialization", "assistant-before-origin");
    const originWrite = persistDeliveryOrigin({ serverId: "staging", sessionId: "origin-serialization", chatId: 709, threadId: null });
    expect(getDeliveryOrigin("staging", "origin-serialization")).toBeUndefined();
    await expect(failedClaim).rejects.toThrow();
    await expect(originWrite).rejects.toThrow();
    expect(getDeliveryOrigin("staging", "origin-serialization")?.chatId).toBe(709);
    process.env.OPENCODE_TELEGRAM_HOME = tempHome;
    expect(await claimAssistantDelivery("staging", "origin-serialization", "assistant-origin-after")).toBe("claimed");
  });

  it("serializes synchronous delivery-origin mutations with queued delivery snapshots", async () => {
    await claimAssistantDelivery("staging", "sync-origin", "assistant-sync-origin");
    await persistDeliveryOrigin({ serverId: "staging", sessionId: "sync-origin", chatId: 710, threadId: null });
    await persistAssistantChunkMessage("staging", "sync-origin", "assistant-sync-origin", 0, 711);

    const saved = JSON.parse(await readFile(path.join(tempHome, "settings.json"), "utf8")) as {
      readonly deliveryOrigins: readonly { readonly chatId: number }[];
      readonly assistantDeliveries: readonly { readonly telegramMessageIds: readonly number[] }[];
    };
    expect(saved.deliveryOrigins[0]?.chatId).toBe(710);
    expect(saved.assistantDeliveries[0]?.telegramMessageIds).toEqual([711]);
  });

  it("keeps accepted chunk ID in-memory when its checkpoint write fails", async () => {
    await claimAssistantDelivery("staging", "accepted", "assistant-accepted");
    const invalidDirectory = path.join(tempHome, "accepted-not-a-directory");
    await writeFile(invalidDirectory, "blocker");
    process.env.OPENCODE_TELEGRAM_HOME = invalidDirectory;

    await expect(persistAssistantChunkMessage("staging", "accepted", "assistant-accepted", 0, 707)).rejects.toThrow();

    expect(getAssistantDeliveries()[0]).toMatchObject({ status: "retryable", telegramMessageIds: [707] });
  });

  it("keeps accepted-but-uncheckpointed sends retryable because Telegram and settings are not transactional", async () => {
    // Given: Telegram accepted a send, but the client lost the response before seeing its ID.
    expect(await claimAssistantDelivery("staging", "ambiguous", "assistant-ambiguous")).toBe("claimed");

    // When: the outcome is recorded as ambiguous and the claim is released for retry.
    await persistAssistantChunkRetry("staging", "ambiguous", "assistant-ambiguous", 1);

    // Then: no unknown Telegram ID is fabricated; retry may duplicate the accepted message.
    expect(getAssistantDeliveries().find((item) => item.openCodeMessageId === "assistant-ambiguous"))
      .toMatchObject({ status: "retryable", telegramMessageIds: [] });
  });

  it("preserves every acknowledged chunk when completion supplies only a subset", async () => {
    await claimAssistantDelivery("staging", "merge", "assistant-merge");
    await persistAssistantChunkMessage("staging", "merge", "assistant-merge", 0, 801);
    await persistAssistantChunkMessage("staging", "merge", "assistant-merge", 1, 802);

    await persistAssistantDeliveryCompletion("staging", "merge", "assistant-merge", [801, 802]);

    expect(getAssistantDeliveries()[0]?.telegramMessageIds).toEqual([801, 802]);
  });

  it("reclaims stale claimed records on startup for bounded at-least-once retry", async () => {
    await claimAssistantDelivery("staging", "stale", "assistant-stale");
    __resetSettingsForTests();
    await loadSettings();

    expect(await claimAssistantDelivery("staging", "stale", "assistant-stale")).toBe("claimed");
  });

  it("retries a write after a newer write fails without persisting an older snapshot", async () => {
    await claimAssistantDelivery("staging", "concurrent-write", "assistant-concurrent-write");
    const invalidDirectory = path.join(tempHome, "concurrent-not-a-directory");
    await writeFile(invalidDirectory, "blocker");
    process.env.OPENCODE_TELEGRAM_HOME = invalidDirectory;
    const failedWrite = persistAssistantChunkAttempt("staging", "concurrent-write", "assistant-concurrent-write", 0, 1);
    await expect(failedWrite).rejects.toThrow();
    process.env.OPENCODE_TELEGRAM_HOME = tempHome;
    await persistAssistantChunkMessage("staging", "concurrent-write", "assistant-concurrent-write", 0, 909);

    const saved = JSON.parse(await readFile(path.join(tempHome, "settings.json"), "utf8")) as { assistantDeliveries: Array<{ telegramMessageIds: number[] }> };
    expect(saved.assistantDeliveries[0]?.telegramMessageIds).toEqual([909]);
  });

  it("does not rollback a later delivery mutation when an earlier snapshot fails", async () => {
    const invalidDirectory = path.join(tempHome, "concurrent-rollback-not-a-directory");
    await writeFile(invalidDirectory, "blocker");
    process.env.OPENCODE_TELEGRAM_HOME = invalidDirectory;

    const results = await Promise.allSettled([
      claimAssistantDelivery("staging", "concurrent-rollback", "assistant-first"),
      claimAssistantDelivery("staging", "concurrent-rollback", "assistant-second"),
    ]);

    expect(results.map((result) => result.status)).toEqual(["rejected", "rejected"]);
    expect(getAssistantDeliveries().map((record) => record.openCodeMessageId)).toEqual(["assistant-first", "assistant-second"]);
  });

  it("retains unresolved recovery records and allows an explicit repeat scan", async () => {
    await claimAssistantDelivery("staging", "unresolved", "assistant-unresolved");
    await markAssistantDeliveryUnresolved("staging", "unresolved", "assistant-unresolved");
    __resetSettingsForTests();
    await loadSettings();

    expect(getAssistantDeliveries()[0]?.status).toBe("unresolved");
  });

  it("rejects invalid Telegram identifiers when writing delivery state", async () => {
    await claimAssistantDelivery("staging", "invalid", "assistant-invalid");

    await expect(persistAssistantChunkMessage("staging", "invalid", "assistant-invalid", 0, Number.POSITIVE_INFINITY)).rejects.toThrow();
    await expect(persistAssistantChunkMessage("staging", "invalid", "assistant-invalid", 0, 0)).rejects.toThrow();
  });

  it("accepts Telegram supergroup chat IDs of any safe integer magnitude", async () => {
    await persistDeliveryOrigin({ serverId: "staging", sessionId: "supergroup", chatId: -1003342910268, threadId: 24831 });
    await __waitForSettingsWritesForTests();

    expect(getDeliveryOrigin("staging", "supergroup")?.chatId).toBe(-1003342910268);
  });

  it("sanitizes non-integer and out-of-range persisted identifiers", async () => {
    const settingsPath = path.join(tempHome, "settings.json");
    await writeFile(settingsPath, JSON.stringify({
      settingsVersion: 2,
      deliveryOrigins: [
        { serverId: "staging", sessionId: "bad-chat", chatId: Infinity, threadId: null },
        { serverId: "staging", sessionId: "bad-thread", chatId: 55, threadId: 1.5 },
        { serverId: "staging", sessionId: "good", chatId: -100123, threadId: null, updateId: 4, messageId: 9 },
      ],
      assistantDeliveries: [{
        serverId: "staging", sessionId: "good", openCodeMessageId: "message", status: "retryable",
        attempts: 1, telegramMessageIds: [9, 1.5, Infinity],
      }],
    }));

    await loadSettings();

    expect(getDeliveryOrigin("staging", "bad-chat")).toBeUndefined();
    expect(getDeliveryOrigin("staging", "bad-thread")).toBeUndefined();
    expect(getAssistantDeliveries()[0]?.telegramMessageIds).toEqual([9, 0, 0]);
  });

  it("does not evict retryable delivery records at the history cap", async () => {
    for (let index = 0; index < 500; index += 1) {
      await claimAssistantDelivery("staging", "overflow", `assistant-${index}`);
    }

    await expect(claimAssistantDelivery("staging", "overflow", "assistant-overflow")).rejects.toThrow("capacity reached");
    expect(getAssistantDeliveries()).toHaveLength(500);
    expect(getAssistantDeliveries()[0]?.openCodeMessageId).toBe("assistant-0");
    expect(getAssistantDeliveries().some((record) => record.openCodeMessageId === "assistant-0")).toBe(true);
  });

  it("rejects origin overflow rather than evicting an active route", async () => {
    for (let index = 0; index < 500; index += 1) {
      await persistDeliveryOrigin({ serverId: "staging", sessionId: `route-${index}`, chatId: 100 + index, threadId: null });
    }

    await expect(persistDeliveryOrigin({ serverId: "staging", sessionId: "route-overflow", chatId: 999, threadId: null })).rejects.toThrow();
    expect(getDeliveryOrigin("staging", "route-0")?.chatId).toBe(100);
  });

  it("keeps a failed retry persistence update in memory without reverting IDs", async () => {
    await claimAssistantDelivery("staging", "retry-write", "assistant-retry-write");
    await persistAssistantChunkMessage("staging", "retry-write", "assistant-retry-write", 0, 908);
    const invalidDirectory = path.join(tempHome, "retry-not-a-directory");
    await writeFile(invalidDirectory, "blocker");
    process.env.OPENCODE_TELEGRAM_HOME = invalidDirectory;

    await expect(persistAssistantChunkRetry("staging", "retry-write", "assistant-retry-write", 2)).rejects.toThrow();

    expect(getAssistantDeliveries()[0]).toMatchObject({ status: "retryable", attempts: 2, telegramMessageIds: [908] });
  });
});
