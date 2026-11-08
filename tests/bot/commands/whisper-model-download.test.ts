import type { Context } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRuntimeLocale, setRuntimeLocale, t } from "../../../src/i18n/index.js";
import { interactionManager } from "../../../src/interaction/manager.js";
import { DEFAULT_STT_SETTINGS } from "../../../src/stt/model.js";
import { __resetDownloadClaimsForTests } from "../../../src/bot/commands/whisper-model-download.js";
import {
  FAILED,
  INSTALLED,
  MEDIUM_NOT_INSTALLED_WITH_DOWNLOAD,
  SCOPE_KEY,
  callbackDataOf,
  createCallbackCtx,
  createCommandCtx,
  fakeServiceClient,
  instantTiming,
  modelEntry,
  neverEndingTiming,
  statusResult,
  DOWNLOADING,
} from "./whisper-model.fixtures.js";

/** The grammY editMessageText mock lives on the callback context's api. */
function editCallsOf(ctx: Context) {
  return (ctx.api.editMessageText as ReturnType<typeof vi.fn>).mock.calls;
}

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
  openWhisperModelMenu,
} from "../../../src/bot/commands/whisper-model.js";
import { SCOPE_CONTEXT } from "../../../src/bot/scope.js";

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
  __resetDownloadClaimsForTests();
});

afterEach(() => {
  __resetDownloadClaimsForTests();
  resetRuntimeLocale();
});

describe("whisper_model download flow", () => {
  it("switches the menu to downloading and reports success once installed", async () => {
    const client = fakeServiceClient(MEDIUM_NOT_INSTALLED_WITH_DOWNLOAD);
    const deps = { serviceClient: client, downloadTiming: instantTiming() };
    await openWhisperModelMenu(createCommandCtx(), deps);
    await handleWhisperModelCallback(createCallbackCtx("wm:model:medium"), deps);
    await handleWhisperModelCallback(createCallbackCtx("wm:dl"), deps);
    client.status
      .mockResolvedValueOnce(MEDIUM_NOT_INSTALLED_WITH_DOWNLOAD)
      .mockResolvedValueOnce(DOWNLOADING)
      .mockResolvedValue(INSTALLED);
    const confirm = createCallbackCtx("wm:dl_ok");

    await handleWhisperModelCallback(confirm, deps);

    await vi.waitFor(() => expect(editCallsOf(confirm)).toHaveLength(2));
    const [, , downloadingText] = editCallsOf(confirm)[0];
    const [, , doneText, doneOptions] = editCallsOf(confirm)[1];
    expect(client.download).toHaveBeenCalledWith("medium");
    expect(downloadingText).toContain(t("stt.model.state.downloading"));
    expect(doneText).toContain(t("stt.model.download_done", { model: "medium" }));
    expect(callbackDataOf(doneOptions.reply_markup)).not.toContain("wm:dl");
  });

  it("shows a failure with a retry button when the download fails", async () => {
    const client = fakeServiceClient(MEDIUM_NOT_INSTALLED_WITH_DOWNLOAD);
    const deps = { serviceClient: client, downloadTiming: instantTiming() };
    await openWhisperModelMenu(createCommandCtx(), deps);
    await handleWhisperModelCallback(createCallbackCtx("wm:model:medium"), deps);
    await handleWhisperModelCallback(createCallbackCtx("wm:dl"), deps);
    client.status
      .mockResolvedValueOnce(MEDIUM_NOT_INSTALLED_WITH_DOWNLOAD)
      .mockResolvedValueOnce(DOWNLOADING)
      .mockResolvedValue(FAILED);
    const confirm = createCallbackCtx("wm:dl_ok");

    await handleWhisperModelCallback(confirm, deps);

    await vi.waitFor(() => expect(editCallsOf(confirm)).toHaveLength(2));
    const [, , failedText, failedOptions] = editCallsOf(confirm)[1];
    expect(failedText).toContain(t("stt.model.state.download_failed"));
    expect(callbackDataOf(failedOptions.reply_markup)).toContain("wm:dl");
  });

  it("does not offer a download when the backend cannot download and explains why", async () => {
    const deps = { serviceClient: fakeServiceClient(statusResult([modelEntry("medium", false)])) };
    await openWhisperModelMenu(createCommandCtx(), deps);
    await handleWhisperModelCallback(createCallbackCtx("wm:model:medium"), deps);
    const offer = createCallbackCtx("wm:dl");

    await handleWhisperModelCallback(offer, deps);

    expect(offer.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true }),
    );
    expect(offer.editMessageText).not.toHaveBeenCalled();
  });

  it("re-checks the state on confirm and does not download an already installed model", async () => {
    const client = fakeServiceClient(MEDIUM_NOT_INSTALLED_WITH_DOWNLOAD);
    const deps = { serviceClient: client, downloadTiming: neverEndingTiming() };
    await openWhisperModelMenu(createCommandCtx(), deps);
    await handleWhisperModelCallback(createCallbackCtx("wm:model:medium"), deps);
    client.status.mockResolvedValue(INSTALLED);
    const replayed = createCallbackCtx("wm:dl_ok");

    await handleWhisperModelCallback(replayed, deps);

    expect(client.download).not.toHaveBeenCalled();
    expect(replayed.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true }),
    );
  });

  it("re-checks the state on confirm and does not download when the backend cannot download", async () => {
    const client = fakeServiceClient(statusResult([modelEntry("medium", false)]));
    const deps = { serviceClient: client, downloadTiming: neverEndingTiming() };
    await openWhisperModelMenu(createCommandCtx(), deps);
    await handleWhisperModelCallback(createCallbackCtx("wm:model:medium"), deps);

    await handleWhisperModelCallback(createCallbackCtx("wm:dl_ok"), deps);

    expect(client.download).not.toHaveBeenCalled();
  });

  it("does not start a second download while one is still watched", async () => {
    const client = fakeServiceClient(MEDIUM_NOT_INSTALLED_WITH_DOWNLOAD);
    const deps = { serviceClient: client, downloadTiming: neverEndingTiming() };
    await openWhisperModelMenu(createCommandCtx(), deps);
    await handleWhisperModelCallback(createCallbackCtx("wm:model:medium"), deps);
    await handleWhisperModelCallback(createCallbackCtx("wm:dl"), deps);
    await handleWhisperModelCallback(createCallbackCtx("wm:dl_ok"), deps);
    const second = createCallbackCtx("wm:dl_ok");

    await handleWhisperModelCallback(second, deps);

    expect(second.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("stt.model.download_running"),
      show_alert: true,
    });
    expect(client.download).toHaveBeenCalledOnce();
  });

  it("releases the claim when the download cannot start, so the next confirmation can retry", async () => {
    const client = fakeServiceClient(MEDIUM_NOT_INSTALLED_WITH_DOWNLOAD);
    client.download.mockResolvedValueOnce({ ok: false, reason: "http", status: 404 });
    const deps = { serviceClient: client, downloadTiming: neverEndingTiming() };
    await openWhisperModelMenu(createCommandCtx(), deps);
    await handleWhisperModelCallback(createCallbackCtx("wm:model:medium"), deps);
    await handleWhisperModelCallback(createCallbackCtx("wm:dl"), deps);
    await handleWhisperModelCallback(createCallbackCtx("wm:dl_ok"), deps);

    await handleWhisperModelCallback(createCallbackCtx("wm:dl_ok"), deps);

    expect(client.download).toHaveBeenCalledTimes(2);
  });
});
