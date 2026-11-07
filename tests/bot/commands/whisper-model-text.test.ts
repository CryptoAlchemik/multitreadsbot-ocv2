import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRuntimeLocale, setRuntimeLocale, t } from "../../../src/i18n/index.js";
import { interactionManager } from "../../../src/interaction/manager.js";
import { SCOPE_CONTEXT } from "../../../src/bot/scope.js";
import { DEFAULT_STT_SETTINGS } from "../../../src/stt/model.js";
import {
  SCOPE_KEY,
  createCallbackCtx,
  createCommandCtx,
  createTextCtx,
  USER_ID,
} from "./whisper-model.fixtures.js";

const mocked = vi.hoisted(() => ({
  getScopeFromContext: vi.fn(),
  getSttSettings: vi.fn(),
  setSttSettings: vi.fn(),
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

vi.mock("../../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  handleWhisperModelCallback,
  handleWhisperModelCommand,
} from "../../../src/bot/commands/whisper-model.js";
import { handleWhisperModelTextInput } from "../../../src/bot/commands/whisper-model-text.js";

describe("whisper_model idle minutes text input", () => {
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
    await handleWhisperModelCallback(createCallbackCtx("wm:idle"));
  });

  afterEach(() => {
    resetRuntimeLocale();
  });

  it("accepts a valid idle minutes value and returns to the callback-only menu", async () => {
    expect(await handleWhisperModelTextInput(createTextCtx("30"))).toBe(true);

    expect(interactionManager.getSnapshot(SCOPE_KEY)?.metadata.staged).toMatchObject({
      idleMinutes: 30,
    });
    expect(interactionManager.getSnapshot(SCOPE_KEY)?.expectedInput).toBe("callback");
  });

  it("rejects an out-of-range value with the range hint and keeps waiting", async () => {
    const invalid = createTextCtx("1001");

    expect(await handleWhisperModelTextInput(invalid)).toBe(true);

    expect(invalid.reply).toHaveBeenCalledWith(t("stt.model.idle_invalid"));
    expect(interactionManager.getSnapshot(SCOPE_KEY)?.metadata.staged).toMatchObject({
      idleMinutes: 100,
    });
  });

  it("lets non-numeric text pass through to the normal flow", async () => {
    const chatter = createTextCtx("hello there");

    expect(await handleWhisperModelTextInput(chatter)).toBe(false);

    expect(chatter.reply).not.toHaveBeenCalled();
    expect(interactionManager.getSnapshot(SCOPE_KEY)?.expectedInput).toBe("mixed");
  });

  it("does not answer a non-owner's message while waiting for idle minutes", async () => {
    const stranger = createTextCtx("30", USER_ID + 1);

    expect(await handleWhisperModelTextInput(stranger)).toBe(false);

    expect(stranger.reply).not.toHaveBeenCalled();
  });
});
