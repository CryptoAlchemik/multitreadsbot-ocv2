import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRuntimeLocale, setRuntimeLocale, t } from "../../../src/i18n/index.js";
import { interactionManager } from "../../../src/interaction/manager.js";
import { logger } from "../../../src/utils/logger.js";
import type { SttApplyAdapter } from "../../../src/stt/apply.js";
import { DEFAULT_STT_SETTINGS } from "../../../src/stt/model.js";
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

import { handleWhisperModelCallback, handleWhisperModelCommand } from "../../../src/bot/commands/whisper-model.js";
import { SCOPE_CONTEXT } from "../../../src/bot/scope.js";

describe("whisper_model command", () => {
  beforeEach(() => {
    setRuntimeLocale("en");
    interactionManager.clear("manual", SCOPE_KEY);
    mocked.getSttSettings.mockReset();
    mocked.setSttSettings.mockReset();
    mocked.getScopeFromContext.mockReturnValue({
      key: SCOPE_KEY,
      chatId: -100123,
      threadId: null,
      context: SCOPE_CONTEXT.GROUP_GENERAL,
    });
    mocked.getSttSettings.mockReturnValue({ ...DEFAULT_STT_SETTINGS });
  });

  afterEach(() => {
    resetRuntimeLocale();
  });

  it("rejects the command outside the General topic and starts no interaction", async () => {
    mocked.getScopeFromContext.mockReturnValue({
      key: "scope-topic",
      chatId: -100123,
      threadId: 42,
      context: SCOPE_CONTEXT.GROUP_TOPIC,
    });
    const ctx = createCommandCtx();

    await handleWhisperModelCommand(ctx);

    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("/whisper_model"));
    expect(interactionManager.isActive(SCOPE_KEY)).toBe(false);
  });

  it("opens the menu in the General topic and starts a callback interaction", async () => {
    const ctx = createCommandCtx();

    await handleWhisperModelCommand(ctx);

    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("small"), expect.anything());
    expect(interactionManager.getSnapshot(SCOPE_KEY)?.expectedInput).toBe("callback");
  });

  it("does not replace another active interaction in the General topic", async () => {
    interactionManager.start({ kind: "rename", expectedInput: "text" }, SCOPE_KEY);
    const ctx = createCommandCtx();

    await handleWhisperModelCommand(ctx);

    expect(interactionManager.getSnapshot(SCOPE_KEY)?.kind).toBe("rename");
    expect(ctx.reply).toHaveBeenCalledWith(t("stt.model.busy"));
  });

  it("hides the Apply button while the apply adapter is not connected", async () => {
    const ctx = createCommandCtx();

    await handleWhisperModelCommand(ctx);

    const [text, options] = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(callbackDataOf(options.reply_markup)).toContain("wm:prewarm");
    expect(callbackDataOf(options.reply_markup)).not.toContain("wm:apply");
    expect(text).toContain(t("stt.model.apply_unavailable"));
  });

  it("marks prewarm and idle minutes as not active yet", async () => {
    const ctx = createCommandCtx();

    await handleWhisperModelCommand(ctx);

    const [text, options] = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(text).toContain(t("stt.model.pending_note"));
    expect(callbackDataOf(options.reply_markup)).toContain("wm:idle");
  });

  it("answers Apply with an unavailable notice and never reaches the service while the adapter is not connected", async () => {
    const serviceClient = readyServiceClient();
    const ctx = createCommandCtx();
    await handleWhisperModelCommand(ctx);
    await handleWhisperModelCallback(createCallbackCtx("wm:model:medium"));

    const apply = createCallbackCtx("wm:apply");
    await handleWhisperModelCallback(apply, { serviceClient });

    expect(apply.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("stt.model.apply_unavailable"),
      show_alert: true,
    });
    expect(serviceClient.status).not.toHaveBeenCalled();
    expect(mocked.setSttSettings).not.toHaveBeenCalled();
  });

  it("stages a model choice without applying it", async () => {
    const ctx = createCommandCtx();
    await handleWhisperModelCommand(ctx);

    await handleWhisperModelCallback(createCallbackCtx("wm:model:medium"));

    expect(mocked.setSttSettings).not.toHaveBeenCalled();
    expect(interactionManager.getSnapshot(SCOPE_KEY)?.metadata.staged).toMatchObject({
      model: "medium",
    });
  });

  it("ignores callbacks from another user", async () => {
    const ctx = createCommandCtx();
    await handleWhisperModelCommand(ctx);
    const other = createCallbackCtx("wm:model:medium", 99);

    await handleWhisperModelCallback(other);

    expect(other.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true }),
    );
    expect(interactionManager.getSnapshot(SCOPE_KEY)?.metadata.staged).toMatchObject({
      model: "small",
    });
  });

  it("logs a warning when the menu message cannot be edited", async () => {
    const ctx = createCommandCtx();
    await handleWhisperModelCommand(ctx);
    const failure = new Error("message to edit not found");
    const callback = createCallbackCtx("wm:model:medium");
    (callback.editMessageText as ReturnType<typeof vi.fn>).mockRejectedValue(failure);

    await handleWhisperModelCallback(callback);

    expect(logger.warn).toHaveBeenCalledWith(expect.any(String), failure);
  });

  it("does not offer a download when the backend cannot download, and blocks apply with a notice", async () => {
    const serviceClient = fakeServiceClient({
      ok: true,
      value: { models: [{ id: "medium", installed: false }], downloadSupported: false },
    });
    const adapter = unavailableAdapter();
    const ctx = createCommandCtx();
    await handleWhisperModelCommand(ctx);
    await handleWhisperModelCallback(createCallbackCtx("wm:model:medium"));

    const apply = createCallbackCtx("wm:apply");
    await handleWhisperModelCallback(apply, { applyAdapter: adapter, serviceClient });

    expect(apply.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true }),
    );
    expect(apply.editMessageText).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
    expect(serviceClient.download).not.toHaveBeenCalled();
    expect(adapter.apply).not.toHaveBeenCalled();
  });

  it("starts the download only after the explicit download confirmation", async () => {
    const serviceClient = fakeServiceClient(MEDIUM_NOT_INSTALLED_WITH_DOWNLOAD);
    const ctx = createCommandCtx();
    await handleWhisperModelCommand(ctx);
    await handleWhisperModelCallback(createCallbackCtx("wm:model:medium"));
    await handleWhisperModelCallback(createCallbackCtx("wm:apply"), { serviceClient });
    expect(serviceClient.download).not.toHaveBeenCalled();

    await handleWhisperModelCallback(createCallbackCtx("wm:dl_ok"), { serviceClient });

    expect(serviceClient.download).toHaveBeenCalledWith("medium");
    expect(mocked.setSttSettings).not.toHaveBeenCalled();
  });

  it("does not call the adapter on confirm when the staged model is not installed", async () => {
    const adapter: SttApplyAdapter = { apply: vi.fn().mockResolvedValue({ ok: true }) };
    const ctx = createCommandCtx();
    await handleWhisperModelCommand(ctx);
    await handleWhisperModelCallback(createCallbackCtx("wm:model:medium"));

    await handleWhisperModelCallback(createCallbackCtx("wm:apply_ok"), {
      applyAdapter: adapter,
      serviceClient: fakeServiceClient(MEDIUM_NOT_INSTALLED_WITH_DOWNLOAD),
    });

    expect(adapter.apply).not.toHaveBeenCalled();
    expect(mocked.setSttSettings).not.toHaveBeenCalled();
  });
});
