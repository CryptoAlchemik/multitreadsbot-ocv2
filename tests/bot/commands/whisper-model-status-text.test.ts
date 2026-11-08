import { beforeEach, describe, expect, it, vi } from "vitest";
import { setRuntimeLocale } from "../../../src/i18n/index.js";
import { DEFAULT_STT_SETTINGS } from "../../../src/stt/model.js";
import type { ModelStatus } from "../../../src/stt/availability.js";

const mocks = vi.hoisted(() => ({
  loadCatalogForConfig: vi.fn(),
  getAvailability: vi.fn(),
}));

vi.mock("../../../src/book/key-gate.js", () => ({
  loadCatalogForConfig: mocks.loadCatalogForConfig,
  keyStore: () => ({ getAvailability: mocks.getAvailability }),
}));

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

import { buildWhisperModelMenuText } from "../../../src/bot/commands/whisper-model-flow.js";

const GOOGLE = { ...DEFAULT_STT_SETTINGS, provider: "google" as const };
const VIEW = { state: { kind: "installed" } } as unknown as ModelStatus;

describe("whisper_model menu text with the provider status line", () => {
  beforeEach(() => {
    setRuntimeLocale("en");
    vi.clearAllMocks();
  });

  it("includes the ready status for google when a key is available", async () => {
    mocks.loadCatalogForConfig.mockResolvedValue({
      entries: [{ id: "k1", sttModels: ["gemini-3.5-transcribe"] }],
      skipped: [],
    });
    mocks.getAvailability.mockResolvedValue({ available: true });

    const text = await buildWhisperModelMenuText(GOOGLE, GOOGLE, VIEW);

    expect(text).toContain("Google: ready");
  });

  it("does not add a provider status line for local", async () => {
    const text = await buildWhisperModelMenuText(DEFAULT_STT_SETTINGS, DEFAULT_STT_SETTINGS, VIEW);

    expect(text).not.toContain("Google:");
  });
});
