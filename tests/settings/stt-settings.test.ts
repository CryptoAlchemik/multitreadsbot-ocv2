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
    expect(getSttSettings()).toEqual({
      provider: "local",
      model: "small",
      prewarm: false,
      idleMinutes: 100,
      google: { model: "gemini-3.5-transcribe", mode: "verbatim" },
    });
  });

  it("stores and returns applied settings", async () => {
    const settings = {
      provider: "local" as const,
      model: "medium" as const,
      prewarm: true,
      idleMinutes: 0,
      google: { model: "gemini-3.5-transcribe" as const, mode: "verbatim" as const },
    };
    await setSttSettings(settings);

    expect(getSttSettings()).toEqual(settings);
  });

  it("keeps the google provider and mode across a round trip", async () => {
    await setSttSettings({
      provider: "google",
      model: "small",
      prewarm: false,
      idleMinutes: 100,
      google: { model: "gemini-3.5-transcribe", mode: "smart" },
    });

    expect(getSttSettings()).toMatchObject({
      provider: "google",
      google: { model: "gemini-3.5-transcribe", mode: "smart" },
    });
  });
});
