import type { Context } from "grammy";
import { t } from "../../i18n/index.js";
import { INTERACTION_CLEAR_REASON } from "../../interaction/constants.js";
import { interactionManager } from "../../interaction/manager.js";
import { getSttSettings, setSttSettings } from "../../settings/manager.js";
import { type SttApplyAdapter } from "../../stt/apply.js";
import { readModelStatus, type ModelStatus } from "../../stt/availability.js";
import type { SttServiceClient } from "../../stt/service-client.js";
import type { SttSettings } from "../../stt/model.js";
import { logger } from "../../utils/logger.js";
import { saveMenu, type MenuState } from "./whisper-model-state.js";
import {
  buildWhisperModelConfirmKeyboard,
  buildWhisperModelKeyboard,
  buildWhisperModelText,
  formatSttSettings,
} from "./whisper-model-menu.js";
import { presentDownloadOffer } from "./whisper-model-download.js";
import { buildProviderStatusLine } from "./whisper-model-provider.js";

/** Menu text with the Google status line (ready / no key / cooled) prepended for google. */
export async function buildWhisperModelMenuText(
  applied: SttSettings,
  staged: SttSettings,
  view: ModelStatus,
): Promise<string> {
  const text = buildWhisperModelText(applied, staged, view);
  const status = await buildProviderStatusLine(staged);
  return status ? `${status}\n\n${text}` : text;
}

export async function editMenu(
  ctx: Context,
  text: string,
  keyboard?: ReturnType<typeof buildWhisperModelKeyboard>,
): Promise<void> {
  await ctx
    .editMessageText(text, keyboard ? { reply_markup: keyboard } : undefined)
    .catch((err: unknown) => {
      logger.warn("[WhisperModel] Could not edit the menu message", err);
    });
}

export async function renderStaged(
  ctx: Context,
  scopeKey: string,
  menu: MenuState,
): Promise<void> {
  await editMenu(
    ctx,
    await buildWhisperModelMenuText(getSttSettings(), menu.staged, menu.view),
    buildWhisperModelKeyboard(menu.staged, menu.view),
  );
  saveMenu(scopeKey, menu, "callback");
}

export async function applyConfirmed(
  ctx: Context,
  scopeKey: string,
  menu: MenuState,
  deps: { applyAdapter: SttApplyAdapter; serviceClient: SttServiceClient },
): Promise<void> {
  const view = await readModelStatus(deps.serviceClient, menu.staged.model);
  if (view.state.kind !== "installed") {
    await ctx.answerCallbackQuery({ text: t("stt.model.not_ready"), show_alert: true });
    return;
  }

  const result = await deps.applyAdapter.apply(menu.staged).catch((err: unknown) => {
    logger.error("[WhisperModel] Apply adapter failed:", err);
    return { ok: false as const, reason: "adapter error" };
  });

  if (!result.ok) {
    logger.warn(`[WhisperModel] STT settings not applied: ${result.reason}`);
    await ctx.answerCallbackQuery({ text: t("stt.model.apply_failed"), show_alert: true });
    return;
  }

  await setSttSettings({ ...menu.staged });
  interactionManager.clear(INTERACTION_CLEAR_REASON.MANUAL, scopeKey);
  logger.info(`[WhisperModel] Applied STT settings: ${formatSttSettings(menu.staged)}`);
  await ctx.answerCallbackQuery();
  await editMenu(ctx, t("stt.model.apply_done", { staged: formatSttSettings(menu.staged) }));
}

/** Re-reads the staged model's backend state and stores it with the menu. */
export async function refreshView(
  scopeKey: string,
  menu: MenuState,
  client: SttServiceClient,
): Promise<MenuState> {
  const refreshed: MenuState = {
    ...menu,
    view: await readModelStatus(client, menu.staged.model),
  };
  saveMenu(scopeKey, refreshed, "callback");
  return refreshed;
}

export async function applyOffer(
  ctx: Context,
  scopeKey: string,
  menu: MenuState,
  client: SttServiceClient,
): Promise<void> {
  const refreshed = await refreshView(scopeKey, menu, client);
  if (refreshed.view.state.kind !== "installed") {
    await presentDownloadOffer(ctx, refreshed);
    return;
  }
  await ctx.answerCallbackQuery();
  await editMenu(
    ctx,
    t("stt.model.confirm", {
      applied: formatSttSettings(getSttSettings()),
      staged: formatSttSettings(menu.staged),
    }),
    buildWhisperModelConfirmKeyboard(),
  );
}
