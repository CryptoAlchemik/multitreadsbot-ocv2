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
import {
  checkModelAvailability,
  defaultSttServiceClient,
} from "../../stt/availability.js";
import { isSttModelId } from "../../stt/model.js";
import type { SttServiceClient } from "../../stt/service-client.js";
import { logger } from "../../utils/logger.js";
import { getScopeKeyFromContext } from "../scope.js";
import { isGeneralForumTopic } from "./transcribe.js";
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
  buildWhisperModelDownloadKeyboard,
  buildWhisperModelKeyboard,
  buildWhisperModelText,
  formatSttSettings,
} from "./whisper-model-menu.js";

export interface WhisperModelDeps {
  applyAdapter?: SttApplyAdapter;
  serviceClient?: SttServiceClient;
}

/** Opens the STT model menu from the General topic of a configured forum group. */
export async function handleWhisperModelCommand(ctx: CommandContext<Context>): Promise<void> {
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
  const message = await ctx.reply(buildWhisperModelText(applied, staged), {
    reply_markup: buildWhisperModelKeyboard(staged),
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
    buildWhisperModelText(getSttSettings(), menu.staged),
    buildWhisperModelKeyboard(menu.staged),
  );
  saveMenu(scopeKey, menu, "callback");
}

async function applyConfirmed(
  ctx: Context,
  scopeKey: string,
  menu: MenuState,
  deps: Required<Pick<WhisperModelDeps, "applyAdapter" | "serviceClient">>,
): Promise<void> {
  const availability = await checkModelAvailability(deps.serviceClient, menu.staged.model);
  if (availability.kind !== "installed") {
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

  if (data.startsWith(WHISPER_MODEL_CALLBACK.MODEL_PREFIX)) {
    const model = data.slice(WHISPER_MODEL_CALLBACK.MODEL_PREFIX.length);
    if (isSttModelId(model)) {
      await ctx.answerCallbackQuery();
      await renderStaged(ctx, scopeKey, { ...menu, staged: { ...menu.staged, model } });
    } else {
      await ctx.answerCallbackQuery();
    }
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
        `${buildWhisperModelText(getSttSettings(), menu.staged)}\n\n${t("stt.model.idle_prompt")}`,
        buildWhisperModelKeyboard(menu.staged),
      );
      saveMenu(scopeKey, menu, "mixed");
      return true;
    case WHISPER_MODEL_CALLBACK.APPLY: {
      if (!STT_APPLY_AVAILABLE) {
        await ctx.answerCallbackQuery({ text: t("stt.model.apply_unavailable"), show_alert: true });
        return true;
      }
      const availability = await checkModelAvailability(
        deps.serviceClient ?? defaultSttServiceClient(),
        menu.staged.model,
      );
      if (availability.kind === "download_offer") {
        await ctx.answerCallbackQuery();
        await editMenu(
          ctx,
          t("stt.model.download_offer", { model: menu.staged.model }),
          buildWhisperModelDownloadKeyboard(),
        );
        return true;
      }
      if (availability.kind !== "installed") {
        await ctx.answerCallbackQuery({ text: t("stt.model.not_ready"), show_alert: true });
        return true;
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
      return true;
    }
    case WHISPER_MODEL_CALLBACK.DOWNLOAD_CONFIRM: {
      const client = deps.serviceClient ?? defaultSttServiceClient();
      const result = await client.download(menu.staged.model);
      if (!result.ok) {
        logger.warn(`[WhisperModel] Model download not started: ${result.reason}`);
        await ctx.answerCallbackQuery({ text: t("stt.model.download_failed"), show_alert: true });
        return true;
      }
      await ctx.answerCallbackQuery();
      await editMenu(
        ctx,
        t("stt.model.download_started", { model: menu.staged.model }),
        buildWhisperModelKeyboard(menu.staged),
      );
      saveMenu(scopeKey, menu, "callback");
      return true;
    }
    case WHISPER_MODEL_CALLBACK.APPLY_CONFIRM:
      if (!STT_APPLY_AVAILABLE) {
        await ctx.answerCallbackQuery({ text: t("stt.model.apply_unavailable"), show_alert: true });
        return true;
      }
      await applyConfirmed(ctx, scopeKey, menu, {
        applyAdapter: deps.applyAdapter ?? unavailableSttApplyAdapter,
        serviceClient: deps.serviceClient ?? defaultSttServiceClient(),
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
