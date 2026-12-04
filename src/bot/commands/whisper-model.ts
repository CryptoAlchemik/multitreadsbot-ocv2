import type { CommandContext, Context } from "grammy";
import { t } from "../../i18n/index.js";
import { INTERACTION_CLEAR_REASON } from "../../interaction/constants.js";
import { interactionManager } from "../../interaction/manager.js";
import { getSttSettings, getTopicSessionBinding, setSttSettings } from "../../settings/manager.js";
import {
  STT_APPLY_AVAILABLE,
  unavailableSttApplyAdapter,
  type SttApplyAdapter,
} from "../../stt/apply.js";
import { defaultSttServiceClient, readModelStatus } from "../../stt/availability.js";
import { isSttModelId } from "../../stt/model.js";
import type { SttServiceClient } from "../../stt/service-client.js";
import { getScopeKeyFromContext, resolveAdminRemoteOriginContext } from "../scope.js";
import { isGeneralForumTopic } from "./transcribe.js";
import {
  confirmDownload,
  presentDownloadOffer,
  realDownloadTiming,
  type DownloadTiming,
} from "./whisper-model-download.js";
import {
  applyConfirmed,
  applyOffer,
  buildWhisperModelMenuText,
  editMenu,
  refreshView,
  renderStaged,
} from "./whisper-model-flow.js";
import {
  applyProviderCallback,
  isProviderCallback,
} from "./whisper-model-provider-keyboard.js";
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
  buildWhisperModelKeyboard,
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
  inputCtx: CommandContext<Context>,
  deps: WhisperModelDeps,
): Promise<void> {
  const ctx = resolveAdminRemoteOriginContext(inputCtx, getTopicSessionBinding) ?? inputCtx;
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
  const message = await ctx.reply(await buildWhisperModelMenuText(applied, staged, view), {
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

/** Provider, Google model and mode buttons persist at once; they do not go through Apply. */
async function handleProviderCallback(
  ctx: Context,
  scopeKey: string,
  menu: MenuState,
  data: string,
): Promise<void> {
  const next = applyProviderCallback(getSttSettings(), data);
  if (next === null) {
    await ctx.answerCallbackQuery();
    return;
  }
  await setSttSettings({ ...next });
  await ctx.answerCallbackQuery();
  await renderStaged(ctx, scopeKey, { ...menu, staged: next });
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

  if (isProviderCallback(data)) {
    await handleProviderCallback(ctx, scopeKey, menu, data);
    return true;
  }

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
        `${await buildWhisperModelMenuText(getSttSettings(), menu.staged, menu.view)}\n\n${t("stt.model.idle_prompt")}`,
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
