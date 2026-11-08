import { beforeEach, describe, expect, it, vi } from "vitest";
import { setRuntimeLocale } from "../../../src/i18n/index.js";
import { DEFAULT_STT_SETTINGS, type SttSettings } from "../../../src/stt/model.js";
import type { ModelStatus } from "../../../src/stt/availability.js";
import { callbackDataOf } from "./whisper-model.fixtures.js";

vi.mock("../../../src/config.js", () => ({
  config: {
    opencode: { apiUrl: "http://localhost:4096" },
    telegram: { token: "test" },
    bot: { commandsListLimit: 2 },
    stt: { apiUrl: "", apiKey: "", model: "small", language: "", googleApiKey: "" },
    tts: { apiUrl: "", apiKey: "" },
    timezone: "UTC",
  },
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  buildWhisperModelKeyboard,
  buildWhisperModelText,
} from "../../../src/bot/commands/whisper-model-menu.js";

const GOOGLE: SttSettings = { ...DEFAULT_STT_SETTINGS, provider: "google" };
const VIEW: ModelStatus = {
  state: { kind: "installed" },
  prewarmActive: false,
  downloadSupported: true,
} as unknown as ModelStatus;

describe("whisper_model menu for the google provider", () => {
  beforeEach(() => {
    setRuntimeLocale("en");
  });

  it("hides local model, prewarm, idle and download rows when google is selected", () => {
    const data = callbackDataOf(buildWhisperModelKeyboard(GOOGLE, VIEW));

    expect(data).toContain("wm:provider:local");
    expect(data).toContain("wm:gmodel:gemini-3.5-transcribe");
    expect(data.some((item) => item.startsWith("wm:model:"))).toBe(false);
    expect(data).not.toContain("wm:prewarm");
    expect(data).not.toContain("wm:idle");
    expect(data).not.toContain("wm:dl");
    expect(data).toContain("wm:cancel");
  });

  it("keeps the local model rows when local is selected", () => {
    const data = callbackDataOf(buildWhisperModelKeyboard(DEFAULT_STT_SETTINGS, VIEW));

    expect(data).toContain("wm:model:small");
    expect(data).toContain("wm:prewarm");
    expect(data).toContain("wm:idle");
    expect(data).not.toContain("wm:gmodel:gemini-3.5-transcribe");
  });

  it("shows the privacy note with a price only for google", () => {
    const googleText = buildWhisperModelText(GOOGLE, GOOGLE, VIEW);
    const localText = buildWhisperModelText(DEFAULT_STT_SETTINGS, DEFAULT_STT_SETTINGS, VIEW);

    expect(googleText).toContain("Google privacy");
    expect(googleText).toContain("$0.003 per minute");
    expect(localText).not.toContain("Google privacy");
  });
});
