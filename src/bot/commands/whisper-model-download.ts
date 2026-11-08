import type { Context } from "grammy";
import { t } from "../../i18n/index.js";
import { interactionManager } from "../../interaction/manager.js";
import { getSttSettings } from "../../settings/manager.js";
import { canOfferDownload, readModelStatus, type ModelStatus } from "../../stt/availability.js";
import type { SttModelId } from "../../stt/model.js";
import type { SttServiceClient } from "../../stt/service-client.js";
import { logger } from "../../utils/logger.js";
import {
  describeBlockedState,
  buildWhisperModelDownloadKeyboard,
  buildWhisperModelKeyboard,
  buildWhisperModelText,
} from "./whisper-model-menu.js";
import { readMenuState, saveMenu, type MenuState } from "./whisper-model-state.js";

export const DOWNLOAD_POLL_INTERVAL_MS = 3_000;
export const DOWNLOAD_POLL_MAX_MS = 30 * 60 * 1000;
const DOWNLOAD_POLL_MAX_ATTEMPTS = DOWNLOAD_POLL_MAX_MS / DOWNLOAD_POLL_INTERVAL_MS;

/** Injected so tests can skip the real wait. */
export interface DownloadTiming {
  sleep(ms: number): Promise<void>;
}

export const realDownloadTiming: DownloadTiming = {
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export type DownloadOutcome = "continue" | "installed" | "failed" | "gone" | "timeout";

export interface DownloadWatch {
  model: SttModelId;
  client: SttServiceClient;
  timing: DownloadTiming;
  /** State shown right after the download was accepted. */
  initial: ModelStatus;
  /** False once the menu was closed or replaced; the watch then stops without polling. */
  isWatching: () => boolean;
  render: (view: ModelStatus, outcome: DownloadOutcome) => Promise<void>;
}

const activeDownloads = new Set<SttModelId>();

/** Returns false when a download of the model is already watched. */
export function claimDownload(model: SttModelId): boolean {
  if (activeDownloads.has(model)) {
    return false;
  }
  activeDownloads.add(model);
  return true;
}

export function releaseDownload(model: SttModelId): void {
  activeDownloads.delete(model);
}

export function __resetDownloadClaimsForTests(): void {
  activeDownloads.clear();
}

function outcomeOf(view: ModelStatus): DownloadOutcome {
  switch (view.state.kind) {
    case "installed":
      return "installed";
    case "not_installed":
      return view.state.downloadError === null ? "continue" : "failed";
    case "not_listed":
      return "gone";
    default:
      return "continue";
  }
}

/**
 * Polls status every few seconds and renders each changed state until the download ends,
 * the model disappears, or the bounded poll budget runs out. Always releases the claim.
 */
export async function watchModelDownload(watch: DownloadWatch): Promise<void> {
  let last = watch.initial.state.kind;
  try {
    for (let attempt = 0; attempt < DOWNLOAD_POLL_MAX_ATTEMPTS; attempt += 1) {
      await watch.timing.sleep(DOWNLOAD_POLL_INTERVAL_MS);
      if (!watch.isWatching()) {
        return;
      }
      const view = await readModelStatus(watch.client, watch.model);
      const outcome = outcomeOf(view);
      if (view.state.kind !== last || outcome !== "continue") {
        last = view.state.kind;
        await watch.render(view, outcome);
      }
      if (outcome !== "continue") {
        return;
      }
    }
    await watch.render(watch.initial, "timeout");
  } catch (err) {
    logger.warn(`[WhisperModel] Download watch failed for ${watch.model}`, err);
  } finally {
    releaseDownload(watch.model);
  }
}

/** Shows the download confirmation for a freshly read state, or explains why it is blocked. */
export async function presentDownloadOffer(ctx: Context, menu: MenuState): Promise<void> {
  if (!canOfferDownload(menu.view.state)) {
    await ctx.answerCallbackQuery({
      text: describeBlockedState(menu.view.state),
      show_alert: true,
    });
    return;
  }
  await ctx.answerCallbackQuery();
  await ctx
    .editMessageText(t("stt.model.download_offer", { model: menu.staged.model }), {
      reply_markup: buildWhisperModelDownloadKeyboard(),
    })
    .catch((err: unknown) => {
      logger.warn("[WhisperModel] Could not show the download offer", err);
    });
}

function outcomeBanner(outcome: DownloadOutcome, model: SttModelId): string {
  switch (outcome) {
    case "installed":
      return t("stt.model.download_done", { model });
    case "timeout":
      return t("stt.model.download_timeout", { model });
    case "gone":
      return t("stt.model.download_gone", { model });
    default:
      return "";
  }
}

/** Starts the confirmed download and watches it in the background; never awaits the poll. */
export async function confirmDownload(
  ctx: Context,
  scopeKey: string,
  menu: MenuState,
  deps: { serviceClient: SttServiceClient; timing: DownloadTiming },
): Promise<void> {
  const model = menu.staged.model;
  if (!claimDownload(model)) {
    await ctx.answerCallbackQuery({ text: t("stt.model.download_running"), show_alert: true });
    return;
  }
  const current = await readModelStatus(deps.serviceClient, model);
  if (!canOfferDownload(current.state)) {
    releaseDownload(model);
    await ctx.answerCallbackQuery({
      text: describeBlockedState(current.state),
      show_alert: true,
    });
    return;
  }
  const result = await deps.serviceClient.download(model);
  if (!result.ok) {
    releaseDownload(model);
    logger.warn(`[WhisperModel] Model download not started: ${result.reason}`);
    await ctx.answerCallbackQuery({ text: t("stt.model.download_failed"), show_alert: true });
    return;
  }
  await ctx.answerCallbackQuery();

  const chatId = ctx.chat?.id;
  const render = async (view: ModelStatus, outcome: DownloadOutcome): Promise<void> => {
    const current = readMenuState(scopeKey);
    if (!current || chatId === undefined) {
      return;
    }
    saveMenu(scopeKey, { ...current, view }, "callback");
    const banner = outcomeBanner(outcome, model);
    const text = buildWhisperModelText(getSttSettings(), current.staged, view);
    await ctx.api
      .editMessageText(chatId, menu.menuMessageId, banner ? `${banner}\n\n${text}` : text, {
        reply_markup: buildWhisperModelKeyboard(current.staged, view),
      })
      .catch((err: unknown) => {
        logger.warn("[WhisperModel] Could not refresh the menu during download", err);
      });
  };

  const initial: ModelStatus = {
    state: { kind: "downloading" },
    prewarmActive: menu.view.prewarmActive,
  };
  await render(initial, "continue");
  void watchModelDownload({
    model,
    client: deps.serviceClient,
    timing: deps.timing,
    initial,
    isWatching: () => interactionManager.isActive(scopeKey) && readMenuState(scopeKey) !== null,
    render,
  });
}
