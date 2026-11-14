import { GrammyError, type Context } from "grammy";
import { GEMINI_TTS_MODELS, GEMINI_TTS_VOICES } from "../tts/selection.js";
import { BOOK_CALLBACK_PREFIX } from "./types.js";
import { flushBookProgressState, getBook, saveBook, type StoredBookState } from "./progress.js";
import { keyStore, loadCatalogForConfig } from "./key-gate.js";
import type { GeminiKeyEntry } from "./key-pool.js";
import { buildKeyChooserKeyboard } from "./key-menu.js";
import { buildFailureKeyboard } from "./failure-menu.js";
import {
  checkAndSendSamples,
  getDefaultModel,
  getDefaultVoice,
  updateBookMenu,
} from "./menu.js";
import { abortBookFlow, isBookFlowRunning, releaseBookFlowReservation, reserveBookFlow, runBookFlow, runReservedBookFlow } from "./flow.js";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";
import { BookMergeError, mergeDeliveredBookAudio } from "./telegram-audio-merge.js";

/** Actions the router handles; anything else is logged as "unknown" so client data never reaches logs. */
const KNOWN_ACTIONS = new Set([
  "m", "v", "s", "k", "p", "keys", "rotate", "back", "start", "next", "stop", "auto", "retry", "skip", "merge",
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

export async function handleBookCallback(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data || !data.startsWith(BOOK_CALLBACK_PREFIX)) {
    return false;
  }

  const payload = data.slice(BOOK_CALLBACK_PREFIX.length);
  const [bookId, action, arg] = payload.split(":");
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

  const loggedAction = KNOWN_ACTIONS.has(action) ? action : "unknown";
  logger.debug(`[BookCallback] Handling action=${loggedAction}`);

  // Telegram accepts one answer per query: actions that answer with their own text must not answer blank first.
  if (action !== "rotate" && action !== "keys" && action !== "k" && action !== "merge") await ctx.answerCallbackQuery().catch(() => {});

  switch (action) {
    case "m": {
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
      if (book.finalAlbumPhase === "album_delivery_ambiguous") {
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
      if (book.finalAlbumPhase === "album_delivery_ambiguous") {
        const reservation = reserveBookFlow(bookId);
        if (!reservation) break;
        book.finalAlbumPhase = "manual_album_retry_requested";
        saveBook(book);
        try {
          flushBookProgressState(true);
        } catch (error) {
          book.finalAlbumPhase = "album_delivery_ambiguous";
          book.status = "paused";
          book.awaitingContinue = true;
          book.autoContinue = false;
          saveBook(book);
          logger.error("[BookCallback] Could not persist explicit final album retry", error);
          await ctx.answerCallbackQuery({ text: t("book.status.album_checkpoint_ambiguous"), show_alert: true }).catch(() => {});
          releaseBookFlowReservation(bookId, reservation);
          break;
        }
        book.finalAlbumPhase = "publishing_final_album";
        saveBook(book);
        try {
          flushBookProgressState(true);
        } catch (error) {
          book.finalAlbumPhase = "album_delivery_ambiguous";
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
        void runReservedBookFlow(ctx.api, bookId, reservation)
          .finally(() => releaseBookFlowReservation(bookId, reservation));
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
        ("message_thread_id" in callbackMessage && callbackMessage.message_thread_id !== book.threadId)) {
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
      const reservation = reserveBookFlow(bookId);
      if (!reservation) {
        await ctx.answerCallbackQuery({ text: t("book.merge.busy"), show_alert: true }).catch(() => {});
        break;
      }
      bookMergeActive = true;
      try {
        await mergeDeliveredBookAudio(ctx.api, book);
        await ctx.answerCallbackQuery().catch(() => {});
      } catch (error) {
        const outcome = error instanceof BookMergeError && error.kind === "ambiguous" ? "ambiguous" : "failed";
        logger.error(`[BookCallback] One-file audiobook merge ${outcome}`, error);
        const messageKey = error instanceof BookMergeError && error.kind === "too_large"
          ? "book.merge.too_large"
          : outcome === "ambiguous" ? "book.merge.ambiguous" : "book.merge.failed";
        let notificationFailed = false;
        try {
          await ctx.api.sendMessage(book.chatId, t(messageKey), { message_thread_id: book.threadId });
        } catch (notificationError) {
          notificationFailed = true;
          logger.warn("[BookCallback] Could not notify topic about audiobook merge outcome", notificationError);
        }
        if (notificationFailed) {
          try {
            await ctx.answerCallbackQuery({ text: t(messageKey), show_alert: true });
          } catch (answerError) {
            logger.warn("[BookCallback] Could not show merge outcome in callback alert", answerError);
          }
        } else {
          await ctx.answerCallbackQuery().catch(() => {});
        }
      } finally {
        bookMergeActive = false;
        releaseBookFlowReservation(bookId, reservation);
      }
      break;
    }
    default:
      logger.debug(`[BookCallback] Unhandled action=${loggedAction}`);
  }

  return true;
}
