import { Context, InlineKeyboard } from "grammy";
import {
  selectModel,
  fetchCurrentModel,
  getModelSelectionLists,
  searchModels,
} from "../../model/manager.js";
import { formatModelForDisplay } from "../../model/types.js";
import type { FavoriteModel, ModelInfo, ModelSelectionLists } from "../../model/types.js";
import { formatVariantForButton } from "../../variant/manager.js";
import { logger } from "../../utils/logger.js";
import { createMainKeyboard, getMainKeyboardOptionsForScope } from "../utils/keyboard.js";
import { getStoredAgent, resolveProjectAgent } from "../../agent/manager.js";
import { pinnedMessageManager } from "../../pinned/manager.js";
import { keyboardManager } from "../../keyboard/manager.js";
import {
  clearActiveInlineMenu,
  ensureActiveInlineMenu,
  replyWithInlineMenu,
} from "./inline-menu.js";
import { interactionManager } from "../../interaction/manager.js";
import { t } from "../../i18n/index.js";
import { getScopeFromContext, getScopeKeyFromContext, getThreadSendOptions } from "../scope.js";
import { replyWithBoundedRetry } from "../utils/send-with-markdown-fallback.js";
import { getCurrentSession, markPendingSessionSelection } from "../../settings/manager.js";

const MODEL_SEARCH_CALLBACK = "model:search";
const MODEL_SEARCH_AGAIN_CALLBACK = "model:search:again";
const MODEL_SEARCH_CANCEL_CALLBACK = "model:search:cancel";
// L-78: Telegram inline keyboards support up to 100 buttons total.
const TELEGRAM_INLINE_KEYBOARD_BUTTON_LIMIT = 100;

function buildModelSelectionMenuText(modelLists: ModelSelectionLists): string {
  const lines = [t("model.menu.select"), t("model.menu.favorites_title")];

  if (modelLists.favorites.length === 0) {
    lines.push(t("model.menu.favorites_empty"));
  }

  lines.push(t("model.menu.recent_title"));

  if (modelLists.recent.length === 0) {
    lines.push(t("model.menu.recent_empty"));
  }

  lines.push(t("model.menu.available_title"));

  if (modelLists.available.length === 0) {
    lines.push(t("model.menu.available_empty"));
  }

  return lines.join("\n");
}

interface ModelSearchMetadata {
  flow: string;
  stage: string;
  messageId?: number;
  scopeKey?: string;
}

function parseModelSearchMetadata(scopeKey: string): ModelSearchMetadata | null {
  const state = interactionManager.getSnapshot(scopeKey);
  if (!state || state.kind !== "custom") {
    return null;
  }

  const flow = state.metadata.flow;
  const stage = state.metadata.stage;

  if (flow !== "model-search" || typeof stage !== "string") {
    return null;
  }

  const messageId =
    typeof state.metadata.messageId === "number" ? state.metadata.messageId : undefined;
  const storedScopeKey =
    typeof state.metadata.scopeKey === "string" ? state.metadata.scopeKey : undefined;

  return { flow, stage, messageId, scopeKey: storedScopeKey };
}

async function applyModelSelectionAndNotify(
  ctx: Context,
  modelInfo: ModelInfo,
  scopeKey: string,
): Promise<void> {
  if (ctx.chat) {
    keyboardManager.initialize(ctx.api, ctx.chat.id, scopeKey);
  }

  selectModel(modelInfo, scopeKey);
  const session = getCurrentSession(scopeKey);
  if (session) markPendingSessionSelection(scopeKey, session.id, "model");
  keyboardManager.updateModel(modelInfo, scopeKey);
  await pinnedMessageManager.refreshContextLimit(scopeKey);

  const currentAgent = await resolveProjectAgent(getStoredAgent(scopeKey), scopeKey);
  const contextInfo =
    pinnedMessageManager.getContextInfo(scopeKey) ??
    (pinnedMessageManager.getContextLimit(scopeKey) > 0
      ? { tokensUsed: 0, tokensLimit: pinnedMessageManager.getContextLimit(scopeKey) }
      : keyboardManager.getContextInfo(scopeKey));

  if (contextInfo) {
    keyboardManager.updateContext(contextInfo.tokensUsed, contextInfo.tokensLimit, scopeKey);
  }
  keyboardManager.updateAgent(currentAgent, scopeKey);

  const variantName = formatVariantForButton(modelInfo.variant || "default");
  const keyboard = createMainKeyboard(
    currentAgent,
    modelInfo,
    contextInfo ?? undefined,
    variantName,
    getMainKeyboardOptionsForScope(scopeKey),
  );
  const displayName = formatModelForDisplay(modelInfo.providerID, modelInfo.modelID);
  const threadId = getScopeFromContext(ctx)?.threadId ?? null;

  await ctx.answerCallbackQuery({ text: t("model.changed_callback", { name: displayName }) });
  await replyWithBoundedRetry(ctx, t("model.changed_message", { name: displayName }), {
    reply_markup: keyboard,
    ...getThreadSendOptions(threadId),
  });
  await ctx.deleteMessage().catch(() => {});
}

export async function handleModelSelect(ctx: Context): Promise<boolean> {
  const callbackQuery = ctx.callbackQuery;

  if (!callbackQuery?.data || !callbackQuery.data.startsWith("model:")) {
    return false;
  }

  if (
    callbackQuery.data === MODEL_SEARCH_CALLBACK ||
    callbackQuery.data === MODEL_SEARCH_AGAIN_CALLBACK ||
    callbackQuery.data === MODEL_SEARCH_CANCEL_CALLBACK
  ) {
    return false;
  }

  const isActiveMenu = await ensureActiveInlineMenu(ctx, "model");
  if (!isActiveMenu) {
    return true;
  }

  logger.debug(`[ModelHandler] Received callback: ${callbackQuery.data}`);

  try {
    const scopeKey = getScopeKeyFromContext(ctx);

    const parts = callbackQuery.data.split(":");
    if (parts.length < 3) {
      logger.error(`[ModelHandler] Invalid callback data format: ${callbackQuery.data}`);
      clearActiveInlineMenu("model_select_invalid_callback", scopeKey);
      await ctx.answerCallbackQuery({ text: t("model.change_error_callback") }).catch(() => {});
      return true;
    }

    const providerID = parts[1];
    const modelID = parts.slice(2).join(":");

    const modelInfo: ModelInfo = {
      providerID,
      modelID,
      variant: "default",
    };

    clearActiveInlineMenu("model_selected", scopeKey);
    await applyModelSelectionAndNotify(ctx, modelInfo, scopeKey);

    return true;
  } catch (err) {
    clearActiveInlineMenu("model_select_error", getScopeKeyFromContext(ctx));
    logger.error("[ModelHandler] Error handling model select:", err);
    await ctx.answerCallbackQuery({ text: t("model.change_error_callback") }).catch(() => {});
    return false;
  }
}

export interface ModelSelectionMenuOptions {
  /** Callback data for a model button; defaults to the root-session `model:<provider>:<model>`. */
  callbackData?: (model: FavoriteModel) => string;
  /** Show the search button (root-session picker only). Defaults to true. */
  withSearch?: boolean;
  /** Reserve space for buttons appended by the caller. */
  reservedButtons?: number;
  /** Reserve space for the common Cancel button appended by replyWithInlineMenu. */
  withCancel?: boolean;
}

export async function buildModelSelectionMenu(
  currentModel?: ModelInfo,
  modelLists?: ModelSelectionLists,
  options: ModelSelectionMenuOptions = {},
): Promise<InlineKeyboard> {
  const keyboard = new InlineKeyboard();
  const lists = modelLists ?? (await getModelSelectionLists());
  const favorites = lists.favorites;
  const recent = lists.recent;
  const available = lists.available;
  const callbackData =
    options.callbackData ?? ((model) => `model:${model.providerID}:${model.modelID}`);
  const searchSlots = Number(options.withSearch !== false);
  const cancelSlots = Number(options.withCancel === true);
  const extraReservedButtons =
    typeof options.reservedButtons === "number" && Number.isFinite(options.reservedButtons)
      ? Math.min(
          TELEGRAM_INLINE_KEYBOARD_BUTTON_LIMIT - searchSlots - cancelSlots,
          Math.max(0, Math.floor(options.reservedButtons)),
        )
      : 0;
  let remainingModelButtons = Math.max(
    0,
    TELEGRAM_INLINE_KEYBOARD_BUTTON_LIMIT - searchSlots - cancelSlots - extraReservedButtons,
  );

  if (options.withSearch !== false) {
    keyboard.text(t("model.search.button"), MODEL_SEARCH_CALLBACK).row();
  }

  if (favorites.length === 0 && recent.length === 0 && available.length === 0) {
    logger.warn("[ModelHandler] No model choices found in favorites/recent/runtime catalog");
    return keyboard;
  }

  const addButton = (model: FavoriteModel, prefix: string): void => {
    const isActive =
      currentModel &&
      model.providerID === currentModel.providerID &&
      model.modelID === currentModel.modelID;

    const label = `${prefix} ${model.providerID}/${model.modelID}`;
    const labelWithCheck = isActive ? `✅ ${label}` : label;

    keyboard.text(labelWithCheck, callbackData(model)).row();
  };

  for (const [models, prefix] of [
    [favorites, "⭐"],
    [recent, "🕘"],
    [available, "📦"],
  ] as const) {
    const visibleModels = models.slice(0, remainingModelButtons);
    visibleModels.forEach((model) => addButton(model, prefix));
    remainingModelButtons -= visibleModels.length;
    if (remainingModelButtons === 0) break;
  }

  return keyboard;
}

export async function showModelSelectionMenu(ctx: Context): Promise<void> {
  try {
    const scopeKey = getScopeKeyFromContext(ctx);
    const currentModel = fetchCurrentModel(scopeKey);
    const modelLists = await getModelSelectionLists(scopeKey);
    const keyboard = await buildModelSelectionMenu(currentModel, modelLists, { withCancel: true });

    const text = buildModelSelectionMenuText(modelLists);

    await replyWithInlineMenu(ctx, {
      menuKind: "model",
      text,
      keyboard,
    });
  } catch (err) {
    logger.error("[ModelHandler] Error showing model menu:", err);
    await ctx.reply(
      t("model.menu.error"),
      getThreadSendOptions(getScopeFromContext(ctx)?.threadId ?? null),
    );
  }
}

// ─── Model search handlers ────────────────────────────────────────────────

export async function handleModelSearchCallback(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data) {
    return false;
  }

  if (data !== MODEL_SEARCH_CALLBACK) {
    return false;
  }

  const isActive = await ensureActiveInlineMenu(ctx, "model");
  if (!isActive) {
    return true;
  }

  const scopeKey = getScopeKeyFromContext(ctx);

  await ctx.answerCallbackQuery().catch(() => {});
  await ctx.deleteMessage().catch(() => {});

  clearActiveInlineMenu("model_search_started", scopeKey);

  interactionManager.start(
    {
      kind: "custom",
      expectedInput: "text",
      metadata: {
        flow: "model-search",
        stage: "input",
        scopeKey,
      },
    },
    scopeKey,
  );

  const threadId = getScopeFromContext(ctx)?.threadId ?? null;
  await ctx.reply(t("model.search.prompt"), getThreadSendOptions(threadId));

  logger.debug("[ModelHandler] Model search prompt shown");
  return true;
}

export async function handleModelSearchTextInput(ctx: Context): Promise<boolean> {
  const scopeKey = getScopeKeyFromContext(ctx);
  const meta = parseModelSearchMetadata(scopeKey);
  if (!meta || meta.stage !== "input") {
    return false;
  }

  const text = ctx.message?.text;
  if (!text) {
    return false;
  }

  const effectiveScopeKey = meta.scopeKey ?? scopeKey;

  logger.debug(`[ModelHandler] Model search query: "${text}"`);

  try {
    const results = await searchModels(text, scopeKey);

    const keyboard = new InlineKeyboard();

    for (const model of results) {
      const label = `${model.providerID}/${model.modelID}`;
      keyboard.text(label, `model:${model.providerID}:${model.modelID}`).row();
    }

    keyboard.row();
    keyboard.text(t("model.search.search_again"), MODEL_SEARCH_AGAIN_CALLBACK);
    keyboard.text(t("inline.button.cancel"), MODEL_SEARCH_CANCEL_CALLBACK);

    const replyText =
      results.length === 0
        ? t("model.search.no_results", { query: text })
        : t("model.search.results_title", { query: text });

    const threadId = getScopeFromContext(ctx)?.threadId ?? null;
    const sent = await ctx.reply(replyText, {
      reply_markup: keyboard,
      ...getThreadSendOptions(threadId),
    });

    interactionManager.transition(
      {
        expectedInput: "callback",
        metadata: {
          flow: "model-search",
          stage: "results",
          messageId: sent.message_id,
          scopeKey: effectiveScopeKey,
        },
      },
      scopeKey,
    );

    return true;
  } catch (err) {
    logger.error("[ModelHandler] Model search error:", err);
    const threadId = getScopeFromContext(ctx)?.threadId ?? null;
    await ctx.reply(t("model.search.error"), getThreadSendOptions(threadId));
    interactionManager.clear("model_search_error", scopeKey);
    return true;
  }
}

export async function handleModelSearchResults(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data) {
    return false;
  }

  const scopeKey = getScopeKeyFromContext(ctx);
  const meta = parseModelSearchMetadata(scopeKey);
  if (!meta || meta.stage !== "results") {
    return false;
  }

  const callbackMessageId = ctx.callbackQuery?.message?.message_id;
  if (meta.messageId !== undefined && callbackMessageId !== meta.messageId) {
    await ctx
      .answerCallbackQuery({ text: t("inline.inactive_callback"), show_alert: true })
      .catch(() => {});
    return true;
  }

  const effectiveScopeKey = meta.scopeKey ?? scopeKey;

  if (data === MODEL_SEARCH_CANCEL_CALLBACK) {
    interactionManager.clear("model_search_cancelled", scopeKey);
    await ctx.answerCallbackQuery({ text: t("inline.cancelled_callback") }).catch(() => {});
    await ctx.deleteMessage().catch(() => {});
    return true;
  }

  if (data === MODEL_SEARCH_AGAIN_CALLBACK) {
    await ctx.answerCallbackQuery().catch(() => {});
    await ctx.deleteMessage().catch(() => {});

    interactionManager.start(
      {
        kind: "custom",
        expectedInput: "text",
        metadata: {
          flow: "model-search",
          stage: "input",
          scopeKey: effectiveScopeKey,
        },
      },
      scopeKey,
    );

    const threadId = getScopeFromContext(ctx)?.threadId ?? null;
    await ctx.reply(t("model.search.prompt"), getThreadSendOptions(threadId));

    logger.debug("[ModelHandler] Model search prompt shown (search again)");
    return true;
  }

  if (data.startsWith("model:")) {
    const parts = data.split(":");
    if (parts.length < 3) {
      return true;
    }

    const providerID = parts[1];
    const modelID = parts.slice(2).join(":");

    const modelInfo: ModelInfo = {
      providerID,
      modelID,
      variant: "default",
    };

    interactionManager.clear("model_search_selected", scopeKey);
    await applyModelSelectionAndNotify(ctx, modelInfo, effectiveScopeKey);
    return true;
  }

  return false;
}
