import os from "node:os";
import path from "node:path";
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
});
