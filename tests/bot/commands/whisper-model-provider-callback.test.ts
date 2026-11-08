import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRuntimeLocale, setRuntimeLocale } from "../../../src/i18n/index.js";
import { interactionManager } from "../../../src/interaction/manager.js";
import { SCOPE_CONTEXT } from "../../../src/bot/scope.js";
import { DEFAULT_STT_SETTINGS, type SttSettings } from "../../../src/stt/model.js";
import {
  SCOPE_KEY,
  createCallbackCtx,
  createCommandCtx,
} from "./whisper-model.fixtures.js";

const mocked = vi.hoisted(() => ({
  getScopeFromContext: vi.fn(),
  getSttSettings: vi.fn(),
  setSttSettings: vi.fn(),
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

vi.mock("../../../src/bot/scope.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/bot/scope.js")>();
  return {
    ...actual,
    getScopeFromContext: mocked.getScopeFromContext,
    getScopeKeyFromContext: () => "scope-general",
  };
});

vi.mock("../../../src/settings/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/settings/manager.js")>();
  return {
    ...actual,
    getSttSettings: mocked.getSttSettings,
    setSttSettings: mocked.setSttSettings,
  };
});

vi.mock("../../../src/book/key-gate.js", () => ({
  loadCatalogForConfig: async () => ({ entries: [], skipped: [] }),
  keyStore: () => ({ getAvailability: async () => ({ available: true }) }),
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  handleWhisperModelCallback,
  handleWhisperModelCommand,
} from "../../../src/bot/commands/whisper-model.js";

function persisted(): SttSettings {
  const calls = mocked.setSttSettings.mock.calls;
  return calls[calls.length - 1][0] as SttSettings;
}

describe("whisper_model provider selection (direct persistence, no Apply)", () => {
  beforeEach(async () => {
    setRuntimeLocale("en");
    interactionManager.clear("manual", SCOPE_KEY);
    mocked.getSttSettings.mockReturnValue({ ...DEFAULT_STT_SETTINGS });
    mocked.getScopeFromContext.mockReturnValue({
      key: SCOPE_KEY,
      chatId: -100123,
      threadId: null,
      context: SCOPE_CONTEXT.GROUP_GENERAL,
    });
    await handleWhisperModelCommand(createCommandCtx());
  });

  afterEach(() => {
    resetRuntimeLocale();
  });

  it("persists the google provider immediately", async () => {
    await handleWhisperModelCallback(createCallbackCtx("wm:provider:google"));

    expect(mocked.setSttSettings).toHaveBeenCalledTimes(1);
    expect(persisted().provider).toBe("google");
  });

  it("persists the local provider when switching back", async () => {
    mocked.getSttSettings.mockReturnValue({ ...DEFAULT_STT_SETTINGS, provider: "google" });

    await handleWhisperModelCallback(createCallbackCtx("wm:provider:local"));

    expect(persisted().provider).toBe("local");
  });

  it("persists the Google model when it is a known model id", async () => {
    await handleWhisperModelCallback(createCallbackCtx("wm:gmodel:gemini-3.5-transcribe"));

    expect(persisted().google.model).toBe("gemini-3.5-transcribe");
  });

  it("ignores an unknown Google model id without persisting", async () => {
    await handleWhisperModelCallback(createCallbackCtx("wm:gmodel:unknown-model"));

    expect(mocked.setSttSettings).not.toHaveBeenCalled();
  });

  it("persists the smart mode and ignores unknown modes", async () => {
    await handleWhisperModelCallback(createCallbackCtx("wm:mode:smart"));
    expect(persisted().google.mode).toBe("smart");

    mocked.setSttSettings.mockClear();
    await handleWhisperModelCallback(createCallbackCtx("wm:mode:bogus"));
    expect(mocked.setSttSettings).not.toHaveBeenCalled();
  });

  it("rejects provider changes from another user", async () => {
    await handleWhisperModelCallback(createCallbackCtx("wm:provider:google", 999));

    expect(mocked.setSttSettings).not.toHaveBeenCalled();
  });
});
