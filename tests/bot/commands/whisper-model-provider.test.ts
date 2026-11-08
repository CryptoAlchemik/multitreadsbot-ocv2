import { beforeEach, describe, expect, it, vi } from "vitest";
import { setRuntimeLocale } from "../../../src/i18n/index.js";
import { DEFAULT_STT_SETTINGS, type SttSettings } from "../../../src/stt/model.js";
import { callbackDataOf } from "./whisper-model.fixtures.js";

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

vi.mock("../../../src/book/key-cooldown-time.js", () => ({
  formatCooldownAvailability: (until: string) => `at ${until}`,
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { buildProviderKeyboard } from "../../../src/bot/commands/whisper-model-provider-keyboard.js";
import { buildProviderStatusLine } from "../../../src/bot/commands/whisper-model-provider.js";

const LOCAL: SttSettings = { ...DEFAULT_STT_SETTINGS };
const GOOGLE: SttSettings = { ...DEFAULT_STT_SETTINGS, provider: "google" };

function withKey(enabled: boolean): void {
  mocks.loadCatalogForConfig.mockResolvedValue({
    entries: enabled
      ? [
          {
            id: "k1",
            apiKey: "secret",
            label: "Key 1",
            isPrimary: false,
            sttModels: ["gemini-3.5-transcribe"],
          },
        ]
      : [],
    skipped: [],
  });
  mocks.getAvailability.mockResolvedValue({ available: true });
}

beforeEach(() => {
  vi.clearAllMocks();
  setRuntimeLocale("en");
  withKey(true);
});

describe("provider keyboard", () => {
  it("offers provider switches and the Google model and mode rows only for google", () => {
    expect(callbackDataOf(buildProviderKeyboard(LOCAL))).toEqual(
      expect.arrayContaining(["wm:provider:local", "wm:provider:google"]),
    );
    expect(callbackDataOf(buildProviderKeyboard(LOCAL))).not.toContain(
      "wm:gmodel:gemini-3.5-transcribe",
    );

    const google = callbackDataOf(buildProviderKeyboard(GOOGLE));
    expect(google).toContain("wm:gmodel:gemini-3.5-transcribe");
    expect(google).toContain("wm:mode:smart");
  });

  it("marks the active mode so the toggle points at the other one", () => {
    expect(callbackDataOf(buildProviderKeyboard(GOOGLE))).toContain("wm:mode:smart");
    const smart: SttSettings = {
      ...GOOGLE,
      google: { ...GOOGLE.google, mode: "smart" },
    };
    expect(callbackDataOf(buildProviderKeyboard(smart))).toContain("wm:mode:verbatim");
  });
});

describe("provider status line", () => {
  it("is empty for the local provider", async () => {
    expect(await buildProviderStatusLine(LOCAL)).toBe("");
  });

  it("reports ready when a catalog key opted into the model is available", async () => {
    const line = await buildProviderStatusLine(GOOGLE);
    expect(line).toContain("ready");
  });

  it("reports no key when nothing opted in", async () => {
    withKey(false);

    const line = await buildProviderStatusLine(GOOGLE);

    expect(line).toContain("no key");
  });

  it("reports the cooldown end time when the key is cooling down", async () => {
    mocks.getAvailability.mockResolvedValue({
      available: false,
      record: { cooldownUntil: "2026-11-08T12:30:00.000Z", source: "retry-after" },
    });

    const line = await buildProviderStatusLine(GOOGLE);

    expect(line).toContain("cooled");
  });
});
