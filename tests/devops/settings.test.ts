import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { SettingsManager } from "../../src/settings/manager.js";
import fs from "node:fs/promises";
import path from "node:path";

describe("Devops Settings", () => {
  const testSettingsPath = path.join(process.cwd(), "tmp-test-settings-devops.json");

  beforeEach(async () => {
    await fs.rm(testSettingsPath, { force: true });
  });

  afterEach(async () => {
    await fs.rm(testSettingsPath, { force: true });
  });

  it("initializes with default devops settings", async () => {
    const manager = new SettingsManager(testSettingsPath);
    await manager.load();
    const settings = manager.getDevopsSettings();
    expect(settings).toBeDefined();
    expect(settings.enabled).toBe(true);
    expect(settings.checkIntervalMinutes).toBe(10);
    expect(settings.threadId).toBeUndefined();
  });

  it("updates devops thread ID", async () => {
    const manager = new SettingsManager(testSettingsPath);
    await manager.load();
    await manager.setDevopsThreadId(12345);
    expect(manager.getDevopsSettings().threadId).toBe(12345);
  });
});
