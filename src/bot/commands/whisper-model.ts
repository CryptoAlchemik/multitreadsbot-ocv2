import type { CommandContext, Context } from "grammy";
import { t } from "../../i18n/index.js";
import { INTERACTION_CLEAR_REASON } from "../../interaction/constants.js";
import { interactionManager } from "../../interaction/manager.js";
import { getSttSettings, setSttSettings } from "../../settings/manager.js";
import {
  STT_APPLY_AVAILABLE,
  unavailableSttApplyAdapter,
  type SttApplyAdapter,
} from "../../stt/apply.js";
import { defaultSttServiceClient, readModelStatus } from "../../stt/availability.js";
import { isSttModelId } from "../../stt/model.js";
import type { SttServiceClient } from "../../stt/service-client.js";
import { logger } from "../../utils/logger.js";
import { getScopeKeyFromContext } from "../scope.js";
import { isGeneralForumTopic } from "./transcribe.js";
import {
  confirmDownload,
  presentDownloadOffer,
  realDownloadTiming,
  type DownloadTiming,
} from "./whisper-model-download.js";
import {
  MENU_TIMEOUT_MS,
  readMenuState,
  saveMenu,
  toMetadata,
  type MenuState,
} from "./whisper-model-state.js";
import {
  WHISPER_MODEL_CALLBACK,
  WHISPER_MODEL_CALLBACK_PREFIX,
  buildWhisperModelConfirmKeyboard,
  buildWhisperModelKeyboard,
  buildWhisperModelText,
  formatSttSettings,
} from "./whisper-model-menu.js";

export interface WhisperModelDeps {
  applyAdapter?: SttApplyAdapter;
  serviceClient?: SttServiceClient;
  downloadTiming?: DownloadTiming;
}

/** Opens the STT model menu from the General topic of a configured forum group. */
export async function handleWhisperModelCommand(ctx: CommandContext<Context>): Promise<void> {
  await openWhisperModelMenu(ctx, {});
}

/** Command body with injectable service client, used by tests and the command entry point. */
export async function openWhisperModelMenu(
  ctx: CommandContext<Context>,
  deps: WhisperModelDeps,
): Promise<void> {
  if (!ctx.chat || !ctx.from || !isGeneralForumTopic(ctx)) {
    await ctx.reply(t("stt.model.wrong_place"));
    return;
  }

  const scopeKey = getScopeKeyFromContext(ctx);
  if (interactionManager.isActive(scopeKey) && readMenuState(scopeKey) === null) {
    await ctx.reply(t("stt.model.busy"));
    return;
  }
  const applied = getSttSettings();
  const staged = { ...applied };
  const view = await readModelStatus(deps.serviceClient ?? defaultSttServiceClient(), staged.model);
  const message = await ctx.reply(buildWhisperModelText(applied, staged, view), {
    reply_markup: buildWhisperModelKeyboard(staged, view),
  });

  interactionManager.start(
    {
      kind: "custom",
      expectedInput: "callback",
      expiresInMs: MENU_TIMEOUT_MS,
      metadata: toMetadata({
        userId: ctx.from.id,
        menuMessageId: message.message_id,
        staged,
        view,
      }),
    },
    scopeKey,
  );
}

async function editMenu(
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

async function renderStaged(ctx: Context, scopeKey: string, menu: MenuState): Promise<void> {
  await editMenu(
    ctx,
    buildWhisperModelText(getSttSettings(), menu.staged, menu.view),
    buildWhisperModelKeyboard(menu.staged, menu.view),
  );
  saveMenu(scopeKey, menu, "callback");
}

async function applyConfirmed(
  ctx: Context,
  scopeKey: string,
  menu: MenuState,
  deps: Required<Pick<WhisperModelDeps, "applyAdapter" | "serviceClient">>,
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
async function refreshView(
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

async function applyOffer(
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

/** Handles `wm:` menu buttons. Staging never changes the applied settings; Apply does. */
export async function handleWhisperModelCallback(
  ctx: Context,
  deps: WhisperModelDeps = {},
): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data?.startsWith(WHISPER_MODEL_CALLBACK_PREFIX) || !ctx.chat) {
    return false;
  }

  const scopeKey = getScopeKeyFromContext(ctx);
  const menu = readMenuState(scopeKey);
  if (!menu) {
    await ctx.answerCallbackQuery({ text: t("stt.model.expired"), show_alert: true });
    return true;
  }
  if (ctx.from?.id !== menu.userId) {
    await ctx.answerCallbackQuery({ text: t("stt.model.not_owner"), show_alert: true });
    return true;
  }
  const client = deps.serviceClient ?? defaultSttServiceClient();

  if (data.startsWith(WHISPER_MODEL_CALLBACK.MODEL_PREFIX)) {
    const model = data.slice(WHISPER_MODEL_CALLBACK.MODEL_PREFIX.length);
    if (!isSttModelId(model)) {
      await ctx.answerCallbackQuery();
      return true;
    }
    await ctx.answerCallbackQuery();
    const switched = await refreshView(
      scopeKey,
      { ...menu, staged: { ...menu.staged, model } },
      client,
    );
    await renderStaged(ctx, scopeKey, switched);
    return true;
  }

  switch (data) {
    case WHISPER_MODEL_CALLBACK.PREWARM:
      await ctx.answerCallbackQuery();
      await renderStaged(ctx, scopeKey, {
        ...menu,
        staged: { ...menu.staged, prewarm: !menu.staged.prewarm },
      });
      return true;
    case WHISPER_MODEL_CALLBACK.IDLE:
      await ctx.answerCallbackQuery();
      await editMenu(
        ctx,
        `${buildWhisperModelText(getSttSettings(), menu.staged, menu.view)}\n\n${t("stt.model.idle_prompt")}`,
        buildWhisperModelKeyboard(menu.staged, menu.view),
      );
      saveMenu(scopeKey, menu, "mixed");
      return true;
    case WHISPER_MODEL_CALLBACK.DOWNLOAD_OFFER:
      await presentDownloadOffer(ctx, await refreshView(scopeKey, menu, client));
      return true;
    case WHISPER_MODEL_CALLBACK.DOWNLOAD_CONFIRM:
      await confirmDownload(ctx, scopeKey, menu, {
        serviceClient: client,
        timing: deps.downloadTiming ?? realDownloadTiming,
      });
      return true;
    case WHISPER_MODEL_CALLBACK.APPLY: {
      if (!STT_APPLY_AVAILABLE) {
        await ctx.answerCallbackQuery({ text: t("stt.model.apply_unavailable"), show_alert: true });
        return true;
      }
      await applyOffer(ctx, scopeKey, menu, client);
      return true;
    }
    case WHISPER_MODEL_CALLBACK.APPLY_CONFIRM:
      if (!STT_APPLY_AVAILABLE) {
        await ctx.answerCallbackQuery({ text: t("stt.model.apply_unavailable"), show_alert: true });
        return true;
      }
      await applyConfirmed(ctx, scopeKey, menu, {
        applyAdapter: deps.applyAdapter ?? unavailableSttApplyAdapter,
        serviceClient: client,
      });
      return true;
    case WHISPER_MODEL_CALLBACK.CANCEL:
      interactionManager.clear(INTERACTION_CLEAR_REASON.MANUAL, scopeKey);
      await ctx.answerCallbackQuery();
      await editMenu(ctx, t("stt.model.cancelled"));
      return true;
    default:
      await ctx.answerCallbackQuery();
      return true;
  }
}
