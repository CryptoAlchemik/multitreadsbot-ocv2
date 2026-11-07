import { beforeEach, describe, expect, it } from "vitest";
import {
  __resetSettingsForTests,
  getSttSettings,
  setSttSettings,
} from "../../src/settings/manager.js";

describe("settings stt persistence", () => {
  beforeEach(() => {
    __resetSettingsForTests();
  });

  it("returns the defaults when nothing is stored", () => {
    expect(getSttSettings()).toEqual({ model: "small", prewarm: false, idleMinutes: 100 });
  });

  it("stores and returns applied settings", async () => {
    await setSttSettings({ model: "medium", prewarm: true, idleMinutes: 0 });

    expect(getSttSettings()).toEqual({ model: "medium", prewarm: true, idleMinutes: 0 });
  });
});
