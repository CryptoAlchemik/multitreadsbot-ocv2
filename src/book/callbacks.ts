import type { Context } from "grammy";
import { GEMINI_TTS_MODELS, GEMINI_TTS_VOICES } from "../tts/selection.js";
import { BOOK_CALLBACK_PREFIX } from "./types.js";
import { getBook, saveBook, type StoredBookState } from "./progress.js";
import { keyStore, loadCatalogForConfig } from "./key-gate.js";
import { buildKeyChooserKeyboard } from "./key-menu.js";
import {
  checkAndSendSamples,
  getDefaultModel,
  getDefaultVoice,
  updateBookMenu,
} from "./menu.js";
import { abortBookFlow, isBookFlowRunning, runBookFlow } from "./flow.js";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";

/**
 * Selects the pool key at `index` for this book. Only the chooser's own list is
 * trusted: an index that no longer exists refreshes the menu instead of selecting.
 */
async function renderKeyChooser(ctx: Context, book: StoredBookState): Promise<void> {
  const messageId = book.menuMessageId ?? ctx.callbackQuery?.message?.message_id;
  if (!messageId) return;
  const keyboard = await buildKeyChooserKeyboard(book, keyStore(), Date.now());
  await ctx.api
    .editMessageText(book.chatId, messageId, t("book.key.menu_header"), {
      reply_markup: keyboard,
      parse_mode: "HTML",
    })
    .catch((err) => logger.debug("[BookCallback] Key chooser not rendered", err));
}

async function handleKeySelection(
  ctx: Context,
  book: StoredBookState,
  keyId: string | undefined,
): Promise<void> {
  const catalog = await loadCatalogForConfig();
  const entry = catalog.entries.find((candidate) => candidate.id === keyId);
  if (!entry) {
    await ctx.answerCallbackQuery({ text: t("book.key.stale"), show_alert: true }).catch(() => {});
    return;
  }
  book.geminiKeyId = entry.isPrimary ? undefined : entry.id;
  saveBook(book);
  await updateBookMenu(ctx, book);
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

  if (ctx.from?.id && ctx.from.id !== book.userId) {
    await ctx
      .answerCallbackQuery({
        text: t("book.not_your_book"),
        show_alert: true,
      })
      .catch(() => {});
    return true;
  }

  await ctx.answerCallbackQuery().catch(() => {});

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
      await handleKeySelection(ctx, book, arg);
      break;
    }
    case "p": {
      book.sendIntermediateParts = !book.sendIntermediateParts;
      saveBook(book);
      await updateBookMenu(ctx, book);
      break;
    }
    case "keys": {
      await renderKeyChooser(ctx, book);
      break;
    }
    case "back": {
      await updateBookMenu(ctx, book);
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
      book.autoContinue = true;
      saveBook(book);
      if (!isBookFlowRunning(bookId)) {
        void runBookFlow(ctx.api, bookId);
      }
      break;
    }
    case "retry": {
      if (!isBookFlowRunning(bookId)) {
        void runBookFlow(ctx.api, bookId);
      }
      break;
    }
    case "skip": {
      book.nextChapterIndex += 1;
      saveBook(book);
      if (!isBookFlowRunning(bookId)) {
        void runBookFlow(ctx.api, bookId);
      }
      break;
    }
    default:
      logger.debug(`[BookCallback] Unhandled action: ${action}`);
  }

  return true;
}
