import os from "node:os";
import path from "node:path";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setRuntimeMode } from "../../src/runtime/mode.js";
import {
  __resetSettingsForTests,
  __waitForSettingsWritesForTests,
  getOrchestratorSettings,
  loadSettings,
  setOrchestratorPriority,
  setOrchestratorSettings,
} from "../../src/settings/manager.js";

describe("settings orchestrator", () => {
  let tempHome: string;

  beforeEach(async () => {
    tempHome = await mkdtemp(path.join(os.tmpdir(), "opencode-telegram-orchestrator-"));
    process.env.OPENCODE_TELEGRAM_HOME = tempHome;
    setRuntimeMode("installed");
    __resetSettingsForTests();
  });

  afterEach(async () => {
    __resetSettingsForTests();
    delete process.env.OPENCODE_TELEGRAM_HOME;
    await rm(tempHome, { recursive: true, force: true });
  });

  async function loadWithOrchestrator(orchestrator: unknown): Promise<void> {
    await writeFile(
      path.join(tempHome, "settings.json"),
      JSON.stringify({ settingsVersion: 2, orchestrator }),
    );
    await loadSettings();
  }

  it("returns disabled manual propose defaults when nothing is stored", () => {
    expect(getOrchestratorSettings()).toEqual({
      enabled: false,
      mode: "manual",
      checkIntervalMinutes: 15,
      autonomy: "propose",
      priorities: {},
    });
  });

  it("falls back to defaults for invalid values", async () => {
    await loadWithOrchestrator({
      enabled: "yes",
      mode: "turbo",
      checkIntervalMinutes: 2,
      autonomy: "godmode",
      priorities: { "/srv/a": "urgent" },
    });

    expect(getOrchestratorSettings()).toMatchObject({
      enabled: false,
      mode: "manual",
      checkIntervalMinutes: 15,
      autonomy: "propose",
      priorities: {},
    });
  });

  it("rejects non-finite and non-numeric check intervals", async () => {
    for (const invalid of [Number.NaN, "10", null, 0]) {
      __resetSettingsForTests();
      await loadWithOrchestrator({ checkIntervalMinutes: invalid });
      expect(getOrchestratorSettings().checkIntervalMinutes).toBe(15);
    }
  });

  it("keeps valid values and drops invalid priority entries", async () => {
    await loadWithOrchestrator({
      enabled: true,
      mode: "auto",
      checkIntervalMinutes: 30,
      autonomy: "autonomous",
      sessionId: "ses_1",
      priorities: { "/srv/a": "high", "/srv/b": "paused", "/srv/c": 3, "  ": "low" },
    });

    expect(getOrchestratorSettings()).toMatchObject({
      enabled: true,
      mode: "auto",
      checkIntervalMinutes: 30,
      autonomy: "autonomous",
      sessionId: "ses_1",
      priorities: { "/srv/a": "high", "/srv/b": "paused" },
    });
  });

  it("persists partial updates across reloads", async () => {
    await setOrchestratorSettings({ enabled: true, threadId: 77 });
    await setOrchestratorSettings({ mode: "auto" });
    await __waitForSettingsWritesForTests();

    __resetSettingsForTests();
    await loadSettings();

    expect(getOrchestratorSettings()).toMatchObject({
      enabled: true,
      mode: "auto",
      threadId: 77,
      autonomy: "propose",
    });
  });

  it("sets and clears a project priority", async () => {
    await setOrchestratorPriority("/srv/a", "low");
    await setOrchestratorPriority("/srv/b", "high");
    await setOrchestratorPriority("/srv/a", null);
    await __waitForSettingsWritesForTests();

    expect(getOrchestratorSettings().priorities).toEqual({ "/srv/b": "high" });
  });
});
