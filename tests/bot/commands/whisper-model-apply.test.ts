import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRuntimeLocale, setRuntimeLocale } from "../../../src/i18n/index.js";
import { interactionManager } from "../../../src/interaction/manager.js";
import { SCOPE_CONTEXT } from "../../../src/bot/scope.js";
import { DEFAULT_STT_SETTINGS, type SttSettings } from "../../../src/stt/model.js";
import type { SttApplyAdapter } from "../../../src/stt/apply.js";
import {
  MEDIUM_NOT_INSTALLED_WITH_DOWNLOAD,
  SCOPE_KEY,
  callbackDataOf,
  createCallbackCtx,
  createCommandCtx,
  fakeServiceClient,
  readyServiceClient,
  unavailableAdapter,
} from "./whisper-model.fixtures.js";

const mocked = vi.hoisted(() => ({
  getScopeFromContext: vi.fn(),
  getSttSettings: vi.fn(),
  setSttSettings: vi.fn(),
}));

vi.mock("../../../src/stt/apply.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/stt/apply.js")>();
  return { ...actual, STT_APPLY_AVAILABLE: true };
});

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

describe("whisper_model apply (adapter connected)", () => {
  beforeEach(() => {
    setRuntimeLocale("en");
    interactionManager.clear("manual", SCOPE_KEY);
    mocked.getSttSettings.mockReturnValue({ ...DEFAULT_STT_SETTINGS });
    mocked.getScopeFromContext.mockReturnValue({
      key: SCOPE_KEY,
      chatId: -100123,
      threadId: null,
      context: SCOPE_CONTEXT.GROUP_GENERAL,
    });
  });

  afterEach(() => {
    resetRuntimeLocale();
  });

  it("does not apply without an explicit confirmation", async () => {
    const adapter = unavailableAdapter();
    const serviceClient = readyServiceClient();
    const apply = createCallbackCtx("wm:apply");
    const ctx = createCommandCtx();
    await handleWhisperModelCommand(ctx);

    await handleWhisperModelCallback(apply, { applyAdapter: adapter, serviceClient });

    expect(serviceClient.status).toHaveBeenCalledTimes(1);
    const [, options] = (apply.editMessageText as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(callbackDataOf(options.reply_markup)).toContain("wm:apply_ok");
    expect(adapter.apply).not.toHaveBeenCalled();
    expect(mocked.setSttSettings).not.toHaveBeenCalled();
  });

  it("keeps the applied settings unchanged when the apply adapter is unavailable", async () => {
    const adapter = unavailableAdapter();
    const ctx = createCommandCtx();
    await handleWhisperModelCommand(ctx);
    await handleWhisperModelCallback(createCallbackCtx("wm:model:medium"));

    const confirm = createCallbackCtx("wm:apply_ok");
    await handleWhisperModelCallback(confirm, {
      applyAdapter: adapter,
      serviceClient: readyServiceClient(),
    });

    expect(adapter.apply).toHaveBeenCalledWith(expect.objectContaining({ model: "medium" }));
    expect(mocked.setSttSettings).not.toHaveBeenCalled();
    expect(confirm.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true }),
    );
  });

  it("offers a download confirmation when the staged model is not installed and download is supported", async () => {
    const serviceClient = fakeServiceClient(MEDIUM_NOT_INSTALLED_WITH_DOWNLOAD);
    const adapter = unavailableAdapter();
    const ctx = createCommandCtx();
    await handleWhisperModelCommand(ctx);
    await handleWhisperModelCallback(createCallbackCtx("wm:model:medium"));

    const apply = createCallbackCtx("wm:apply");
    await handleWhisperModelCallback(apply, { applyAdapter: adapter, serviceClient });

    const [, options] = (apply.editMessageText as ReturnType<typeof vi.fn>).mock.calls[0];
    const callbacks = callbackDataOf(options.reply_markup);
    expect(callbacks).toContain("wm:dl_ok");
    expect(callbacks).not.toContain("wm:apply_ok");
    expect(adapter.apply).not.toHaveBeenCalled();
    expect(serviceClient.download).not.toHaveBeenCalled();
    expect(mocked.setSttSettings).not.toHaveBeenCalled();
  });

  it("persists the staged settings only after the adapter reports success", async () => {
    const adapter: SttApplyAdapter = { apply: vi.fn().mockResolvedValue({ ok: true }) };
    const ctx = createCommandCtx();
    await handleWhisperModelCommand(ctx);
    await handleWhisperModelCallback(createCallbackCtx("wm:prewarm"));

    await handleWhisperModelCallback(createCallbackCtx("wm:apply_ok"), {
      applyAdapter: adapter,
      serviceClient: readyServiceClient(),
    });

    const expected: SttSettings = {
      model: "small",
      prewarm: true,
      idleMinutes: 100,
      provider: "local",
      google: { model: "gemini-3.5-transcribe", mode: "verbatim" },
    };
    expect(adapter.apply).toHaveBeenCalledWith(expected);
    expect(mocked.setSttSettings).toHaveBeenCalledWith(expected);
    expect(interactionManager.isActive(SCOPE_KEY)).toBe(false);
  });
});
