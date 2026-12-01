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
  setDeliveryOrigin,
  claimAssistantDelivery,
  getAssistantDeliveries,
  persistAssistantChunkRetry,
  persistAssistantChunkMessage,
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
    setDeliveryOrigin({
      serverId: "staging",
      sessionId: "same",
      chatId: 77,
      threadId: null,
      updateId: 8,
      messageId: 9,
    });
    await __waitForSettingsWritesForTests();
    setDeliveryOrigin({ serverId: "other", sessionId: "same", chatId: 88, threadId: 5 });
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

  it("ignores malformed optional delivery records while loading existing settings", async () => {
    // Given: otherwise valid settings with malformed new optional fields.
    setDeliveryOrigin({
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

  it("keeps accepted-but-uncheckpointed sends retryable because Telegram and settings are not transactional", async () => {
    // Given: Telegram accepted a send, but the client lost the response before seeing its ID.
    expect(await claimAssistantDelivery("staging", "ambiguous", "assistant-ambiguous")).toBe("claimed");

    // When: the outcome is recorded as ambiguous and the claim is released for retry.
    await persistAssistantChunkRetry("staging", "ambiguous", "assistant-ambiguous", 1);

    // Then: no unknown Telegram ID is fabricated; retry may duplicate the accepted message.
    expect(getAssistantDeliveries().find((item) => item.openCodeMessageId === "assistant-ambiguous"))
      .toMatchObject({ status: "retryable", telegramMessageIds: [] });
  });
});
