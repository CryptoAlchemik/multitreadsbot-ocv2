import { GrammyError, InlineKeyboard, type Context } from "grammy";
import { GEMINI_TTS_MODELS, GEMINI_TTS_VOICES } from "../tts/selection.js";
import { BOOK_CALLBACK_PREFIX, translatorProviderOf } from "./types.js";
import { flushBookProgressState, getBook, getBookDataDir, saveBook, type StoredBookState } from "./progress.js";
import { keyStore, loadCatalogForConfig } from "./key-gate.js";
import type { GeminiKeyEntry } from "./key-pool.js";
import { buildKeyChooserKeyboard } from "./key-menu.js";
import { buildContinueKeyboard, buildFailureKeyboard } from "./failure-menu.js";
import {
  buildTranslatorModelKeyboard,
  canSwitchPipelineOrder,
  checkAndSendSamples,
  getDefaultModel,
  getDefaultVoice,
  updateBookMenu,
} from "./menu.js";
import { abortBookFlow, isBookFlowRunning, publishBookAlbums, releaseBookFlowReservation, reserveBookFlow, runBookFlow, runReservedBookFlow } from "./flow.js";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";
import { BookMergeError, mergeDeliveredBookAudio } from "./telegram-audio-merge.js";
import type { BookTranslatorModel } from "./types.js";
import { deliverTranslatedChapterAudio, deliverTranslatedChapter, deliverTranslatedBookAlbum } from "./chapter-delivery.js";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { getModelSelectionLists } from "../model/manager.js";
import { createScopeKeyFromParams, SCOPE_CONTEXT } from "../bot/scope.js";

/** Actions the router handles; anything else is logged as "unknown" so client data never reaches logs. */
const KNOWN_ACTIONS = new Set([
  "m", "v", "s", "k", "p", "keys", "rotate", "back", "start", "next", "stop", "auto", "retry", "skip", "merge", "merge_confirm", "tr", "trmodel", "trprov", "trpick", "trback", "translate_chapter", "translate_remaining", "translated_retry", "translated_retry_confirm", "translated_album_retry_confirm", "order",
]);
let bookMergeActive = false;

/** Log-safe edit outcome; "message is not modified" is expected when the menu already shows this state. */
function describeEditOutcome(error: unknown): string {
  if (error instanceof GrammyError && error.description.includes("message is not modified")) {
    return "not-modified";
  }
  return error instanceof GrammyError ? `error-${error.error_code}` : "error";
}

/**
 * Draws the key chooser on the message the user pressed. Do not align this with
 * updateBookMenu, which prefers menuMessageId: a failure message is not the setup card,
 * and editing the setup card here would show the chooser on the wrong message.
 * On the setup card the header text is replaced; on a failure message only the keyboard
 * changes, so its original text stays and Back can restore its buttons.
 */
async function renderKeyChooser(ctx: Context, book: StoredBookState): Promise<void> {
  const messageId = ctx.callbackQuery?.message?.message_id ?? book.menuMessageId;
  if (!messageId) return;
  const keyboard = await buildKeyChooserKeyboard(book, keyStore(), Date.now());
  const edit =
    messageId === book.menuMessageId
      ? ctx.api.editMessageText(book.chatId, messageId, t("book.key.menu_header"), {
          reply_markup: keyboard,
          parse_mode: "HTML",
        })
      : ctx.api.editMessageReplyMarkup(book.chatId, messageId, { reply_markup: keyboard });
  await edit
    .then(() => logger.debug("[BookCallback] Key chooser edit outcome=ok"))
    .catch((err) => logger.debug(`[BookCallback] Key chooser edit outcome=${describeEditOutcome(err)}`));
}

/** Restores the failure keyboard on the pressed message, as originally sent. */
async function restoreFailureKeyboard(ctx: Context, book: StoredBookState, messageId: number): Promise<void> {
  await ctx.api
    .editMessageReplyMarkup(book.chatId, messageId, { reply_markup: buildFailureKeyboard(book.id) })
    .catch((err) => logger.debug(`[BookCallback] Failure keyboard restore outcome=${describeEditOutcome(err)}`));
}

/**
 * Finds a pool entry by id. Any catalog failure is logged and reported as
 * `"unavailable"` so the chooser answers with localized text, never raw error text.
 */
async function loadCatalogEntry(keyId: string | undefined): Promise<GeminiKeyEntry | undefined | "unavailable"> {
  try {
    const catalog = await loadCatalogForConfig();
    return catalog.entries.find((candidate) => candidate.id === keyId);
  } catch (error) {
    logger.warn("[BookCallback] Key catalog unavailable for the chooser", error);
    return "unavailable";
  }
}

async function handleKeySelection(
  ctx: Context,
  book: StoredBookState,
  keyId: string | undefined,
): Promise<void> {
  try {
    const entry = await loadCatalogEntry(keyId);
    if (entry === "unavailable") {
      logger.debug("[BookCallback] Key selection outcome=catalog-unavailable");
      await ctx.answerCallbackQuery({ text: t("book.key.unavailable"), show_alert: true }).catch(() => {});
      return;
    }
    if (!entry) {
      logger.debug("[BookCallback] Key selection outcome=not-found");
      await ctx.answerCallbackQuery({ text: t("book.key.stale"), show_alert: true }).catch(() => {});
      return;
    }
    book.geminiKeyId = entry.isPrimary ? undefined : entry.id;
    saveBook(book);
    flushBookProgressState();
    logger.debug("[BookCallback] Key selection outcome=selected");
    await renderKeyChooser(ctx, book).catch((error) => logger.warn("[BookCallback] Key chooser refresh failed", error));
    await ctx.answerCallbackQuery({ text: t("book.key.selected") }).catch(() => {});
  } catch (error) {
    logger.warn("[BookCallback] Key selection failed", error);
    await ctx.answerCallbackQuery({ text: t("book.key.unavailable"), show_alert: true }).catch(() => {});
  }
}

async function rotateBookKey(ctx: Context, book: StoredBookState): Promise<void> {
  const catalog = await loadCatalogForConfig();
  const now = Date.now();
  const eligible: GeminiKeyEntry[] = [];
  for (const entry of catalog.entries) {
    if ((await keyStore().getAvailability(entry.id, now)).available) eligible.push(entry);
  }
  const selectedId = book.geminiKeyId ?? catalog.entries.find((entry) => entry.isPrimary)?.id ?? catalog.entries[0]?.id;
  if (book.geminiKeyId && !catalog.entries.some((entry) => entry.id === book.geminiKeyId)) {
    await ctx.answerCallbackQuery({ text: t("book.key.stale"), show_alert: true }).catch(() => {});
    return;
  }
  const currentIndex = catalog.entries.findIndex((entry) => entry.id === selectedId);
  const next = eligible.find((entry) => catalog.entries.indexOf(entry) > currentIndex) ??
    eligible.find((entry) => catalog.entries.indexOf(entry) < currentIndex);
  if (!next) {
    await ctx.answerCallbackQuery({ text: t("book.key.no_alternative"), show_alert: true }).catch(() => {});
    return;
  }
  book.geminiKeyId = next.isPrimary ? undefined : next.id;
  saveBook(book);
  flushBookProgressState();
  await updateBookMenu(ctx, book);
  await ctx.answerCallbackQuery({ text: t("book.key.rotated") }).catch(() => {});
}

/** Only the next chapter uses the new order: the chapter in progress keeps the mode it started with. */
async function switchPipelineOrder(ctx: Context, book: StoredBookState): Promise<void> {
  const message = ctx.callbackQuery?.message;
  if (!message || message.chat.id !== book.chatId || message.message_thread_id !== book.threadId || !canSwitchPipelineOrder(book)) {
    await ctx.answerCallbackQuery({ text: t("book.translation.action_unavailable"), show_alert: true }).catch(() => {});
    return;
  }
  book.translationEnabled = !book.translationEnabled;
  saveBook(book);
  flushBookProgressState();
  logger.info(`[BookCallback] action=order bookId=${book.id} translateFirst=${book.translationEnabled}`);
  await ctx.answerCallbackQuery({ text: t("book.order.changed") }).catch(() => {});
  if (message.message_id === book.menuMessageId) {
    await updateBookMenu(ctx, book);
    return;
  }
  await ctx.api.editMessageReplyMarkup(book.chatId, message.message_id, { reply_markup: buildContinueKeyboard(book) }).catch((error: unknown) => {
    logger.debug("[BookCallback] Could not refresh the chapter prompt keyboard", error);
  });
}

/** A paused book has no final album yet, so translating a chapter needs proof that its full audio reached Telegram. */
function isChapterAudioDelivered(book: StoredBookState, chapterIndex: number): boolean {
  const state = book.telegramChapterAudioState?.[chapterIndex];
  return state ? state.complete === true : book.chapterAudioMessageIds?.[chapterIndex] !== undefined;
}

function hasTranslationStarted(book: StoredBookState): boolean {
  const narrationStarted = book.status === "running" || book.status === "paused" || (book.status !== "configuring" && Boolean(book.translationEnabled));
  return narrationStarted || Object.values(book.translatedChapters ?? {}).some((chapter) => chapter.state !== "pending");
}

/** Edits only the keyboard of the pressed menu message to the translator model list. */
async function renderTranslatorModelScreen(ctx: Context, book: StoredBookState): Promise<void> {
  const messageId = ctx.callbackQuery?.message?.message_id ?? book.menuMessageId;
  if (!messageId) return;
  const keyboard = await buildTranslatorModelKeyboard(book);
  await ctx.api
    .editMessageReplyMarkup(book.chatId, messageId, { reply_markup: keyboard })
    .catch((err) => logger.debug(`[BookCallback] Translator model screen edit outcome=${describeEditOutcome(err)}`));
}

export async function handleBookCallback(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data || !data.startsWith(BOOK_CALLBACK_PREFIX)) {
    return false;
  }

  const payload = data.slice(BOOK_CALLBACK_PREFIX.length);
  const [bookId, action, arg, ...modelParts] = payload.split(":");
  const book = getBook(bookId);
  if (!book) {
    await ctx
      .answerCallbackQuery({
        text: t("book.stale"),
        show_alert: true,
      })
      .catch(() => {});
    return true;
  }

  const fromId = ctx.from?.id;
  if (typeof fromId !== "number" || fromId !== book.userId) {
    await ctx
      .answerCallbackQuery({
        text: t("book.not_your_book"),
        show_alert: true,
      })
      .catch(() => {});
    return true;
  }

  if (action === "order") {
    await switchPipelineOrder(ctx, book);
    return true;
  }

  if (action === "tr" || action === "trmodel" || action === "trprov" || action === "trpick" || action === "trback" || action?.startsWith("translate_") || action === "translated_retry" || action === "translated_retry_confirm" || action === "translated_album_retry_confirm") {
    const message = ctx.callbackQuery?.message;
    if (!message || message.chat.id !== book.chatId || message.message_thread_id !== book.threadId) {
      await ctx.answerCallbackQuery({ text: t("book.translation.action_unavailable"), show_alert: true }).catch(() => {});
      return true;
    }

    if (action === "tr" || action === "trmodel" || action === "trprov" || action === "trpick" || action === "trback" || action === "translate_remaining") {
      const isAllowed = message.message_id === book.menuMessageId ||
        (action === "translate_remaining" && book.translationRemainingPromptMessageId !== undefined && message.message_id === book.translationRemainingPromptMessageId);
      if (!isAllowed) {
        await ctx.answerCallbackQuery({ text: t("book.translation.action_unavailable"), show_alert: true }).catch(() => {});
        return true;
      }
      if (action === "translate_remaining" && (book.status !== "done" || book.postVoicingTranslationEnabled !== true || book.translationEnabled === true)) {
        await ctx.answerCallbackQuery({ text: t("book.translation.action_unavailable"), show_alert: true }).catch(() => {});
        return true;
      }
    } else if (action === "translate_chapter") {
      const chapterIndex = Number(arg);
      const chapterAudioMessageId = book.chapterAudioMessageIds?.[chapterIndex] ?? book.telegramChapterAudioState?.[chapterIndex]?.messageId;
      const isChapterAudioMsg = chapterAudioMessageId !== undefined && message.message_id === chapterAudioMessageId;
      const isAllowed = message.message_id === book.menuMessageId || isChapterAudioMsg;
      const isStatusAllowed = book.status === "done" || (book.status === "paused" && isChapterAudioDelivered(book, chapterIndex));
      if (!isAllowed || !isStatusAllowed || book.translationEnabled === true) {
        await ctx.answerCallbackQuery({ text: t("book.translation.action_unavailable"), show_alert: true }).catch(() => {});
        return true;
      }
      if (!isChapterAudioMsg && book.postVoicingTranslationEnabled !== true) {
        await ctx.answerCallbackQuery({ text: t("book.translation.action_unavailable"), show_alert: true }).catch(() => {});
        return true;
      }
      if (isChapterAudioMsg && book.postVoicingTranslationEnabled !== true) {
        book.postVoicingTranslationEnabled = true;
        saveBook(book);
      }
    } else if (action === "translated_retry_confirm") {
      const chapterIndex = Number(arg);
      const isAllowed = message.message_id === book.menuMessageId || message.message_id === book.translationRetryPromptMessageIds?.[chapterIndex];
      const isTranslationActive = book.translationEnabled === true || book.postVoicingTranslationEnabled === true;
      if (!isAllowed || !book.translatedChapters?.[chapterIndex]?.retryConfirmationRequired || !isTranslationActive) {
        await ctx.answerCallbackQuery({ text: t("book.translation.action_unavailable"), show_alert: true }).catch(() => {});
        return true;
      }
    } else if (action === "translated_album_retry_confirm") {
      if (message.message_id !== book.translationAlbumRetryPromptMessageId || (book.translatedAudioInFlightGroup === undefined && !book.translatedAudioAmbiguousGroups?.length && !book.translatedAudioSafetyGroups?.length)) {
        await ctx.answerCallbackQuery({ text: t("book.translation.action_unavailable"), show_alert: true }).catch(() => {});
        return true;
      }
      book.translatedAudioRetryConfirmationRequired = false;
      book.translatedAlbumPhase = "publishing_translated_album";
      const priorStatus = book.status;
      const priorAwaitingContinue = book.awaitingContinue;
      book.status = "running";
      book.awaitingContinue = false;
      saveBook(book);
      try {
        flushBookProgressState(true);
      } catch (flushError) {
        logger.warn("[BookCallback] Failed to flush book progress after confirming translated album retry", flushError);
        book.translatedAudioRetryConfirmationRequired = true;
        book.status = priorStatus;
        book.awaitingContinue = priorAwaitingContinue;
        saveBook(book);
        return true;
      }
      await ctx.answerCallbackQuery({ text: t("book.translation.retry_confirmed") }).catch(() => {});
      const retryController = reserveBookFlow(book.id);
      if (!retryController) return true;
      void publishBookAlbums(ctx.api, book, retryController)
        .catch((error: unknown) => {
          logger.warn("[BookCallback] Confirmed translated album retry failed", error);
          book.translatedAudioRetryConfirmationRequired = true;
          book.translatedAlbumPhase = "translated_album_delivery_ambiguous";
          book.status = priorStatus;
          book.awaitingContinue = priorAwaitingContinue;
          saveBook(book);
          try {
            flushBookProgressState(true);
          } catch (flushError) {
            logger.warn("[BookCallback] Failed to flush stable status after album retry", flushError);
          }
        })
        .finally(() => releaseBookFlowReservation(book.id, retryController));
      return true;
    }
  }

  const loggedAction = KNOWN_ACTIONS.has(action) ? action : "unknown";
  logger.debug(`[BookCallback] Handling action=${loggedAction}`);

  // Telegram accepts one answer per query: actions that answer with their own text must not answer blank first.
  if (
    action !== "rotate" &&
    action !== "keys" &&
    action !== "k" &&
    action !== "merge" &&
    action !== "merge_confirm" &&
    action !== "trmodel" &&
    action !== "trprov" &&
    action !== "trpick" &&
    action !== "translate_chapter" &&
    action !== "translate_remaining" &&
    action !== "translated_retry_confirm" &&
    action !== "translated_album_retry_confirm"
  ) {
    await ctx.answerCallbackQuery().catch(() => {});
  }

  switch (action) {
    case "m": {
      if (Object.keys(book.translatedChapters ?? {}).length > 0) break;
      const idx = Number(arg);
      const model = GEMINI_TTS_MODELS[idx];
      if (model) {
        book.voice = {
          provider: "gemini",
          model,
          voice: book.voice?.voice ?? getDefaultVoice(),
        };
        saveBook(book);
        await updateBookMenu(ctx, book, { samplesPending: true });
        const res = await checkAndSendSamples(ctx.api, book.userId, model);
        await updateBookMenu(ctx, book, { dmBlocked: res.dmBlocked, delivered: res.delivered });
      }
      break;
    }
    case "v": {
      if (Object.keys(book.translatedChapters ?? {}).length > 0) break;
      const idx = Number(arg);
      const voice = GEMINI_TTS_VOICES[idx];
      if (voice) {
        book.voice = {
          provider: "gemini",
          model: book.voice?.model ?? getDefaultModel(),
          voice,
        };
        saveBook(book);
        await updateBookMenu(ctx, book);
      }
      break;
    }
    case "s": {
      // Sends only the voices the user is still missing; delivered ones are never resent.
      const model = book.voice?.model ?? getDefaultModel();
      await updateBookMenu(ctx, book, { samplesPending: true });
      try {
        const res = await checkAndSendSamples(ctx.api, book.userId, model);
        await updateBookMenu(ctx, book, { dmBlocked: res.dmBlocked, delivered: res.delivered });
      } catch (err) {
        logger.warn("[BookCallback] Error sending samples", err);
        await updateBookMenu(ctx, book);
      }
      break;
    }
    case "k": {
      try {
        await handleKeySelection(ctx, book, arg);
      } catch (err) {
        logger.warn("[BookCallback] Key selection failed", err);
        await ctx.answerCallbackQuery({ text: t("book.key.unavailable"), show_alert: true }).catch(() => {});
      }
      break;
    }
    case "p": {
      book.sendIntermediateParts = !book.sendIntermediateParts;
      saveBook(book);
      await updateBookMenu(ctx, book);
      break;
    }
    case "tr": {
      if (arg === "post" || book.status === "done") {
        book.postVoicingTranslationEnabled = !(book.postVoicingTranslationEnabled ?? false);
      } else if (book.status === "configuring") {
        book.translationEnabled = !(book.translationEnabled ?? false);
      } else {
        await ctx.answerCallbackQuery({ text: t("book.translation.model_locked"), show_alert: true }).catch(() => {});
        break;
      }
      saveBook(book);
      await updateBookMenu(ctx, book);
      break;
    }
    case "trprov": {
      if (hasTranslationStarted(book)) {
        await ctx.answerCallbackQuery({ text: t("book.translation.model_locked"), show_alert: true }).catch(() => {});
        break;
      }
      book.translatorProvider = translatorProviderOf(book) === "google" ? "model" : "google";
      saveBook(book);
      await updateBookMenu(ctx, book);
      await ctx.answerCallbackQuery().catch(() => {});
      break;
    }
    case "trpick": {
      if (translatorProviderOf(book) === "google") {
        await ctx.answerCallbackQuery({ text: t("book.translation.action_unavailable"), show_alert: true }).catch(() => {});
        break;
      }
      await renderTranslatorModelScreen(ctx, book);
      await ctx.answerCallbackQuery().catch(() => {});
      break;
    }
    case "trback": {
      await updateBookMenu(ctx, book);
      break;
    }
    case "trmodel": {
      if (translatorProviderOf(book) === "google") {
        await ctx.answerCallbackQuery({ text: t("book.translation.action_unavailable"), show_alert: true }).catch(() => {});
        break;
      }
      const translatorScope = createScopeKeyFromParams({ chatId: book.chatId, threadId: book.threadId, context: book.threadId === 1 ? SCOPE_CONTEXT.GROUP_GENERAL : SCOPE_CONTEXT.GROUP_TOPIC });
      const models = await getModelSelectionLists(translatorScope);
      const available = [...models.favorites, ...models.recent, ...models.available];
      const key = arg?.startsWith("x") ? arg.slice(1) : undefined;
      const selected = available.find((model) => key
        ? createHash("sha256").update(JSON.stringify([model.providerID, model.modelID])).digest("hex") === key
        : model.providerID === arg && model.modelID === modelParts.join(":"));
      if (!selected) {
        await ctx.answerCallbackQuery({ text: t("book.translation.model_stale"), show_alert: true }).catch(() => {});
        break;
      }
      if (hasTranslationStarted(book)) {
        await ctx.answerCallbackQuery({ text: t("book.translation.model_locked"), show_alert: true }).catch(() => {});
        break;
      }
      const translatorModel: BookTranslatorModel = { providerID: selected.providerID, modelID: selected.modelID };
      book.translatorModel = translatorModel;
      saveBook(book);
      await renderTranslatorModelScreen(ctx, book);
      await ctx.answerCallbackQuery({ text: t("book.translation.model_selected") }).catch(() => {});
      break;
    }
    case "translate_chapter": {
      await runTranslatedChapterAction(ctx, book, Number(arg));
      break;
    }
    case "translate_remaining": {
      await runTranslatedRemainingAction(ctx, book);
      break;
    }
    case "translated_retry_confirm": {
      const chapterIndex = Number(arg);
      const chapter = book.translatedChapters?.[chapterIndex];
      if (!chapter) break;
      await ctx.answerCallbackQuery({ text: t("book.translation.retry_confirmed") }).catch(() => {});
      await runTranslatedChapterAction(ctx, book, chapterIndex, true);
      break;
    }
    case "keys": {
      try {
        await renderKeyChooser(ctx, book);
        await ctx.answerCallbackQuery().catch(() => {});
      } catch (err) {
        logger.warn("[BookCallback] Rendering key chooser failed", err);
        await ctx.answerCallbackQuery({ text: t("book.key.unavailable"), show_alert: true }).catch(() => {});
      }
      break;
    }
    case "rotate": {
      try {
        await rotateBookKey(ctx, book);
      } catch (error) {
        logger.warn("[BookCallback] Key rotation failed", error);
        await ctx.answerCallbackQuery({ text: t("book.key.unavailable"), show_alert: true }).catch(() => {});
      }
      break;
    }
    case "back": {
      const pressedMessageId = ctx.callbackQuery?.message?.message_id;
      if (pressedMessageId !== undefined && pressedMessageId !== book.menuMessageId) {
        await restoreFailureKeyboard(ctx, book, pressedMessageId);
      } else {
        await updateBookMenu(ctx, book);
      }
      break;
    }
    case "start":
    case "next": {
      if (!isBookFlowRunning(bookId)) {
        void runBookFlow(ctx.api, bookId);
      }
      break;
    }
    case "stop": {
      abortBookFlow(bookId);
      break;
    }
    case "auto": {
      logger.info(`[BookCallback] action=auto start bookId=${bookId} threadId=${book.threadId} finalAlbumPhase=${book.finalAlbumPhase ?? "none"}`);
      if (book.finalAlbumPhase === "album_needs_operator_check" || book.finalAlbumPhase === "album_delivery_ambiguous") {
        logger.info(`[BookCallback] action=auto outcome=refused reason=${book.finalAlbumPhase} bookId=${bookId}`);
        await ctx.answerCallbackQuery({ text: t("book.status.album_checkpoint_ambiguous"), show_alert: true }).catch(() => {});
        break;
      }
      book.autoContinue = true;
      saveBook(book);
      if (!isBookFlowRunning(bookId)) {
        void runBookFlow(ctx.api, bookId);
      }
      break;
    }
    case "retry": {
      logger.info(`[BookCallback] action=retry start bookId=${bookId} threadId=${book.threadId} finalAlbumPhase=${book.finalAlbumPhase ?? "none"}`);
      if (book.finalAlbumPhase === "album_needs_operator_check" || book.finalAlbumPhase === "album_delivery_ambiguous") {
        logger.info(`[BookCallback] action=retry outcome=refused reason=${book.finalAlbumPhase} bookId=${bookId}`);
        await ctx.answerCallbackQuery({ text: t("book.status.album_checkpoint_ambiguous"), show_alert: true }).catch(() => {});
        break;
      }
      if (book.finalAlbumPhase === "album_group_rejected" || book.finalAlbumPhase === "album_not_sent") {
        const reservation = reserveBookFlow(bookId);
        if (!reservation) {
          logger.info(`[BookCallback] action=retry outcome=refused reason=flow_running bookId=${bookId}`);
          break;
        }
        const priorFinalAlbumPhase = book.finalAlbumPhase;
        book.finalAlbumPhase = "manual_album_retry_requested";
        saveBook(book);
        try {
          flushBookProgressState(true);
        } catch (error) {
          book.finalAlbumPhase = priorFinalAlbumPhase;
          book.status = "paused";
          book.awaitingContinue = true;
          book.autoContinue = false;
          saveBook(book);
          logger.error("[BookCallback] Could not persist explicit final album retry", error);
          logger.info(`[BookCallback] action=retry outcome=failed reason=checkpoint_unpersisted bookId=${bookId}`);
          await ctx.answerCallbackQuery({ text: t("book.status.album_checkpoint_ambiguous"), show_alert: true }).catch(() => {});
          releaseBookFlowReservation(bookId, reservation);
          break;
        }
        book.finalAlbumPhase = "publishing_final_album";
        saveBook(book);
        try {
          flushBookProgressState(true);
        } catch (error) {
          book.finalAlbumPhase = priorFinalAlbumPhase;
          saveBook(book);
          try {
            flushBookProgressState(true);
          } catch (recoveryError) {
            logger.error("[BookCallback] Could not persist safe final album recovery state", recoveryError);
            await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch((removeError: unknown) => {
              logger.warn("[BookCallback] Could not remove unsafe final album retry button", removeError);
            });
          }
          logger.error("[BookCallback] Could not persist final album retry start", error);
          await ctx.answerCallbackQuery({ text: t("book.status.album_checkpoint_ambiguous"), show_alert: true }).catch(() => {});
          releaseBookFlowReservation(bookId, reservation);
          break;
        }
        logger.info(`[BookCallback] action=retry outcome=accepted bookId=${bookId}`);
        void runReservedBookFlow(ctx.api, bookId, reservation)
          .finally(() => releaseBookFlowReservation(bookId, reservation));
      } else if (book.translationEnabled && book.translatedChapters?.[book.nextChapterIndex]?.retryConfirmationRequired) {
        await runTranslatedChapterAction(ctx, book, book.nextChapterIndex, false);
      } else if (!isBookFlowRunning(bookId)) {
        void runBookFlow(ctx.api, bookId);
      }
      break;
    }
    case "skip": {
      if (book.finalAlbumPhase === "publishing_final_album" || book.finalAlbumPhase === "completion_notification_pending" || book.nextChapterIndex >= book.chapters.length) {
        await ctx.answerCallbackQuery({ text: t("book.status.skip_unavailable"), show_alert: true }).catch(() => {});
        break;
      }
      book.nextChapterIndex += 1;
      saveBook(book);
      if (!isBookFlowRunning(bookId)) {
        void runBookFlow(ctx.api, bookId);
      }
      break;
    }
    case "merge": {
      if (book.status !== "done" || book.finalAlbumPhase !== "completed") {
        await ctx.answerCallbackQuery({ text: t("book.merge.unavailable"), show_alert: true }).catch(() => {});
        break;
      }
      const callbackMessage = ctx.callbackQuery?.message;
      if (!callbackMessage || callbackMessage.chat.id !== book.chatId ||
        callbackMessage.message_thread_id !== book.threadId) {
        await ctx.answerCallbackQuery({ text: t("book.merge.unavailable"), show_alert: true }).catch(() => {});
        break;
      }
      if (bookMergeActive) {
        await ctx.answerCallbackQuery({ text: t("book.merge.busy"), show_alert: true }).catch(() => {});
        break;
      }
      if (isBookFlowRunning(bookId)) {
        await ctx.answerCallbackQuery({ text: t("book.merge.busy"), show_alert: true }).catch(() => {});
        break;
      }
      if (book.telegramChapterAudioAmbiguousGroups?.length || book.telegramChapterAudioInFlightGroup !== undefined) {
        try {
          await ctx.api.sendMessage(book.chatId, t("book.merge.confirm_recovery"), {
            message_thread_id: book.threadId,
             reply_markup: new InlineKeyboard().text(t("book.merge.confirm_button"), `${BOOK_CALLBACK_PREFIX}${book.id}:merge_confirm:all_ambiguous`),
          });
          await ctx.answerCallbackQuery().catch(() => {});
        } catch (error) {
          logger.warn("[BookCallback] Could not send chapter audio recovery warning", error);
          await ctx.answerCallbackQuery({ text: t("book.merge.failed"), show_alert: true }).catch(() => {});
        }
        break;
      }
      await performChapterAudioMerge(ctx, book, bookId);
      break;
    }
    case "merge_confirm": {
      const callbackMessage = ctx.callbackQuery?.message;
      if (arg !== "all_ambiguous") {
        await ctx.answerCallbackQuery({ text: t("book.merge.unavailable"), show_alert: true }).catch(() => {});
        break;
      }
      if (book.status !== "done" || book.finalAlbumPhase !== "completed" ||
        (!book.telegramChapterAudioAmbiguousGroups?.length && book.telegramChapterAudioInFlightGroup === undefined) ||
        !callbackMessage || callbackMessage.chat.id !== book.chatId ||
        callbackMessage.message_thread_id !== book.threadId) {
        await ctx.answerCallbackQuery({ text: t("book.merge.unavailable"), show_alert: true }).catch(() => {});
        break;
      }
      if (bookMergeActive || isBookFlowRunning(bookId)) {
        await ctx.answerCallbackQuery({ text: t("book.merge.busy"), show_alert: true }).catch(() => {});
        break;
      }
      await performChapterAudioMerge(ctx, book, bookId, true);
      break;
    }
    default:
      logger.debug(`[BookCallback] Unhandled action=${loggedAction}`);
  }

  return true;
}

async function runTranslatedChapterAction(ctx: Context, book: StoredBookState, chapterIndex: number, confirmedRetry = false): Promise<void> {
  const chapter = book.chapters[chapterIndex];
  if (!Number.isInteger(chapterIndex) || !chapter) {
    await ctx.answerCallbackQuery({ text: t("book.translation.action_unavailable"), show_alert: true }).catch(() => {});
    return;
  }
  const isPostVoicing = Boolean(book.postVoicingTranslationEnabled && !book.translationEnabled);
  if (isPostVoicing) {
    if (chapter.status !== "done" || (book.status !== "done" && book.status !== "paused")) {
      await ctx.answerCallbackQuery({ text: t("book.translation.action_unavailable"), show_alert: true }).catch(() => {});
      return;
    }
  } else if (book.translationEnabled) {
    const isAllowedBook = book.status === "done" || book.status === "paused";
    const isAllowedChapter = chapter.status === "done" || chapter.status === "failed" || chapter.status === "pending";
    if (!isAllowedBook || !isAllowedChapter) {
      await ctx.answerCallbackQuery({ text: t("book.translation.action_unavailable"), show_alert: true }).catch(() => {});
      return;
    }
  } else {
    await ctx.answerCallbackQuery({ text: t("book.translation.action_unavailable"), show_alert: true }).catch(() => {});
    return;
  }
  if (book.translatedChapters?.[chapterIndex]?.retryConfirmationRequired && !confirmedRetry) {
    const prompt = await ctx.api.sendMessage(book.chatId, t("book.translation.retry_prompt", { chapter: chapter.title }), {
      message_thread_id: book.threadId,
      reply_markup: new InlineKeyboard().text(t("book.translation.retry_button"), `${BOOK_CALLBACK_PREFIX}${book.id}:translated_retry_confirm:${chapterIndex}`),
    }).catch((error: unknown) => {
      logger.warn("[BookCallback] Could not request explicit translation retry", error);
      return undefined;
    });
    if (prompt) {
      book.translationRetryPromptMessageIds = { ...(book.translationRetryPromptMessageIds ?? {}), [chapterIndex]: prompt.message_id };
      saveBook(book);
      try {
        flushBookProgressState(true);
      } catch (flushError) {
        logger.warn("[BookCallback] Failed to flush book progress after translation retry prompt", flushError);
      }
    }
    await ctx.answerCallbackQuery().catch(() => {});
    return;
  }
  const controller = reserveBookFlow(book.id);
  if (!controller) {
    await ctx.answerCallbackQuery({ text: t("book.translation.busy"), show_alert: true }).catch(() => {});
    return;
  }
  let completed = false;
  const priorStatus = book.status;
  const priorAwaitingContinue = book.awaitingContinue;
  try {
    await ctx.answerCallbackQuery().catch((error: unknown) => logger.debug("[BookCallback] Translation callback answer failed", error));
    const chapterText = await fs.readFile(`${getBookDataDir(book.id)}/chapters/chapter-${chapter.index}.txt`, "utf8");
    await deliverTranslatedChapterAudio(ctx.api, book, { chapterIndex, text: chapterText, signal: controller.signal, confirmedRetry });
    completed = true;
    if (book.translationEnabled) {
      chapter.status = "done";
      if (book.nextChapterIndex === chapterIndex) {
        book.nextChapterIndex = chapterIndex + 1;
      }
      saveBook(book);
      try {
        flushBookProgressState(true);
      } catch (flushError) {
        logger.warn("[BookCallback] Failed to flush book progress after completing chapter delivery", flushError);
      }
    }
    await ctx.api.sendMessage(book.chatId, t("book.translation.sent", { chapter: chapter.title }), { message_thread_id: book.threadId })
      .catch((notificationError: unknown) => logger.warn("[BookCallback] Could not notify translated chapter delivery", notificationError));
    if (book.translationEnabled && book.nextChapterIndex >= book.chapters.length) {
      await publishBookAlbums(ctx.api, book, controller);
    }
  } catch (error) {
    logger.warn("[BookCallback] Post-voicing translation failed", error);
    if (confirmedRetry) {
      book.status = priorStatus;
      book.awaitingContinue = priorAwaitingContinue;
      saveBook(book);
      try {
        flushBookProgressState(true);
      } catch (flushError) {
        logger.warn("[BookCallback] Failed to flush stable status after translated retry", flushError);
      }
    }
    const requiresConfirmation = Boolean(book.translatedChapters?.[chapterIndex]?.retryConfirmationRequired);
    if (requiresConfirmation) {
      const prompt = await ctx.api.sendMessage(book.chatId, t("book.translation.retry_prompt", { chapter: chapter.title }), {
        message_thread_id: book.threadId,
        reply_markup: new InlineKeyboard().text(t("book.translation.retry_button"), `${BOOK_CALLBACK_PREFIX}${book.id}:translated_retry_confirm:${chapterIndex}`),
      }).catch((notificationError: unknown) => {
        logger.warn("[BookCallback] Could not notify translation retry", notificationError);
        return undefined;
      });
      if (prompt) {
        book.translationRetryPromptMessageIds = { ...(book.translationRetryPromptMessageIds ?? {}), [chapterIndex]: prompt.message_id };
        saveBook(book);
        try {
          flushBookProgressState(true);
        } catch (flushError) {
          logger.warn("[BookCallback] Failed to flush book progress after translation retry prompt", flushError);
        }
      }
    } else {
      await ctx.api.sendMessage(book.chatId, t("book.translation.failed", { chapter: chapter.title }), { message_thread_id: book.threadId })
        .catch((notificationError: unknown) => logger.warn("[BookCallback] Could not notify translation failure", notificationError));
    }
  } finally {
    releaseBookFlowReservation(book.id, controller);
    if (completed) await updateBookMenu(ctx, book);
  }
}

async function runTranslatedRemainingAction(ctx: Context, book: StoredBookState): Promise<void> {
  if (book.status !== "done" || book.postVoicingTranslationEnabled !== true || book.translationEnabled === true) {
    await ctx.answerCallbackQuery({ text: t("book.translation.action_unavailable"), show_alert: true }).catch(() => {});
    return;
  }
  const controller = reserveBookFlow(book.id);
  if (!controller) {
    await ctx.answerCallbackQuery({ text: t("book.translation.busy"), show_alert: true }).catch(() => {});
    return;
  }
  try {
    await ctx.answerCallbackQuery().catch((error: unknown) => logger.debug("[BookCallback] Translation callback answer failed", error));
    if (book.translatedAudioInFlightGroup !== undefined || book.translatedAudioAmbiguousGroups?.length || book.translatedAudioSafetyGroups?.length) {
      const prompt = await ctx.api.sendMessage(book.chatId, t("book.translation.album_retry_prompt"), {
        message_thread_id: book.threadId,
        reply_markup: new InlineKeyboard().text(t("book.translation.retry_button"), `${BOOK_CALLBACK_PREFIX}${book.id}:translated_album_retry_confirm`),
      }).catch((notificationError: unknown) => {
        logger.warn("[BookCallback] Could not request translated album retry", notificationError);
        return undefined;
      });
      if (prompt) {
        book.translationAlbumRetryPromptMessageId = prompt.message_id;
        book.translatedAudioRetryConfirmationRequired = true;
        saveBook(book);
        try {
          flushBookProgressState(true);
        } catch (flushError) {
          logger.warn("[BookCallback] Failed to flush book progress after translated album retry prompt", flushError);
        }
      }
      return;
    }
    for (const chapter of book.chapters) {
      if (chapter.status !== "done") continue;
      const existing = book.translatedChapters?.[chapter.index];
      if (existing?.state === "complete" && existing.audioPath) continue;
      if (existing?.inFlightGroup !== undefined || existing?.ambiguousGroups?.length || existing?.retryConfirmationRequired || existing?.state === "delivery_ambiguous") {
        const prompt = await ctx.api.sendMessage(book.chatId, t("book.translation.retry_prompt", { chapter: chapter.title }), {
          message_thread_id: book.threadId,
          reply_markup: new InlineKeyboard().text(t("book.translation.retry_button"), `${BOOK_CALLBACK_PREFIX}${book.id}:translated_retry_confirm:${chapter.index}`),
        }).catch((notificationError: unknown) => {
          logger.warn("[BookCallback] Could not request explicit translation retry", notificationError);
          return undefined;
        });
        if (prompt) {
          book.translationRetryPromptMessageIds = { ...(book.translationRetryPromptMessageIds ?? {}), [chapter.index]: prompt.message_id };
          saveBook(book);
          try {
            flushBookProgressState(true);
          } catch (flushError) {
            logger.warn("[BookCallback] Failed to flush book progress after translation retry prompt", flushError);
          }
        }
        return;
      }
      try {
        const text = await fs.readFile(`${getBookDataDir(book.id)}/chapters/chapter-${chapter.index}.txt`, "utf8");
        await deliverTranslatedChapter(ctx.api, book, { chapterIndex: chapter.index, text, signal: controller.signal });
      } catch (error) {
        logger.warn("[BookCallback] Remaining-chapter translation stopped", error);
        if (book.translatedChapters?.[chapter.index]?.retryConfirmationRequired) {
          const prompt = await ctx.api.sendMessage(book.chatId, t("book.translation.retry_prompt", { chapter: chapter.title }), {
            message_thread_id: book.threadId,
            reply_markup: new InlineKeyboard().text(t("book.translation.retry_button"), `${BOOK_CALLBACK_PREFIX}${book.id}:translated_retry_confirm:${chapter.index}`),
          }).catch((notificationError: unknown) => {
            logger.warn("[BookCallback] Could not notify translation retry", notificationError);
            return undefined;
          });
          if (prompt) {
            book.translationRetryPromptMessageIds = { ...(book.translationRetryPromptMessageIds ?? {}), [chapter.index]: prompt.message_id };
            saveBook(book);
            try {
              flushBookProgressState(true);
            } catch (flushError) {
              logger.warn("[BookCallback] Failed to flush book progress after translation retry prompt", flushError);
            }
          }
        } else {
          await ctx.api.sendMessage(book.chatId, t("book.translation.failed", { chapter: chapter.title }), { message_thread_id: book.threadId })
            .catch((notificationError: unknown) => logger.warn("[BookCallback] Could not notify translation failure", notificationError));
        }
        return;
      }
    }
    await deliverTranslatedBookAlbum(ctx.api, book, controller.signal);
  } finally {
    releaseBookFlowReservation(book.id, controller);
    await updateBookMenu(ctx, book);
  }
}

async function performChapterAudioMerge(ctx: Context, book: StoredBookState, bookId: string, explicitRecovery = false): Promise<void> {
  const reservation = reserveBookFlow(bookId);
  if (!reservation || bookMergeActive || isBookFlowRunning(bookId)) {
    if (reservation) releaseBookFlowReservation(bookId, reservation);
    await ctx.answerCallbackQuery({ text: t("book.merge.busy"), show_alert: true }).catch(() => {});
    return;
  }
  bookMergeActive = true;
  let mergeSucceeded = false;
  let mergeError: unknown;
  try {
    await ctx.answerCallbackQuery().catch(() => {});
    if (explicitRecovery) {
      const uncertain = new Set([...(book.telegramChapterAudioAmbiguousGroups ?? []), ...(book.telegramChapterAudioInFlightGroup === undefined ? [] : [book.telegramChapterAudioInFlightGroup])]);
      const result = await mergeDeliveredBookAudio(ctx.api, book, uncertain);
      if (!result.complete) throw new BookMergeError("ambiguous", "Some Telegram delivery outcomes are unknown");
    } else {
      const result = await mergeDeliveredBookAudio(ctx.api, book);
      if (!result.complete) throw new BookMergeError("ambiguous", "Some Telegram delivery outcomes are unknown");
    }
    mergeSucceeded = true;
  } catch (error) {
    mergeError = error;
  } finally {
    bookMergeActive = false;
    releaseBookFlowReservation(bookId, reservation);
  }
  if (!mergeSucceeded) {
    const outcome = mergeError instanceof BookMergeError && mergeError.kind === "ambiguous" ? "ambiguous" : "failed";
    logger.error(`[BookCallback] Chapter audio repost ${outcome}`, mergeError);
    const messageKey = mergeError instanceof BookMergeError && mergeError.kind === "too_large"
      ? "book.merge.too_large"
      : outcome === "ambiguous" ? "book.merge.ambiguous" : "book.merge.failed";
    await ctx.api.sendMessage(book.chatId, t(messageKey), { message_thread_id: book.threadId })
      .catch((notificationError: unknown) => logger.warn("[BookCallback] Could not notify topic about audiobook merge outcome", notificationError));
    return;
  }
  await ctx.api.sendMessage(book.chatId, t("book.merge.sent"), { message_thread_id: book.threadId })
    .catch((notificationError: unknown) => logger.warn("[BookCallback] Could not notify topic about successful audiobook merge", notificationError));
}
