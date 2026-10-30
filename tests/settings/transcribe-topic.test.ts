import { beforeEach, describe, expect, it } from "vitest";
import {
  __resetSettingsForTests,
  getTranscribeSettings,
  setTranscribeTopic,
} from "../../src/settings/manager.js";

describe("settings transcribe topic persistence", () => {
  beforeEach(() => {
    __resetSettingsForTests();
  });

  it("returns an empty object when no transcription topic is stored", () => {
    expect(getTranscribeSettings()).toEqual({});
  });

  it("stores and returns the transcription topic", async () => {
    await setTranscribeTopic(-100123, 555);

    expect(getTranscribeSettings()).toEqual({ chatId: -100123, threadId: 555 });
  });
});
