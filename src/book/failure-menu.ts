import { InlineKeyboard } from "grammy";
import { BOOK_CALLBACK_PREFIX, type BookState } from "./types.js";
import { t } from "../i18n/index.js";

/** Keyboard under a chapter failure message; shared by the sender and the key chooser's Back. */
export function buildFailureKeyboard(bookId: string): InlineKeyboard {
  return new InlineKeyboard()
    .text(t("book.button.retry"), `${BOOK_CALLBACK_PREFIX}${bookId}:retry`)
    .text(t("book.button.skip"), `${BOOK_CALLBACK_PREFIX}${bookId}:skip`)
    .row()
    .text(t("book.button.keys"), `${BOOK_CALLBACK_PREFIX}${bookId}:keys`);
}

/** translationEnabled is the pipeline order: true translates a chapter before narrating it. */
export function orderButtonLabel(book: Pick<BookState, "translationEnabled">): string {
  return t(book.translationEnabled ? "book.button.order_translate_first" : "book.button.order_narrate_first");
}

/** Keyboard under the "chapter ready" prompt. */
export function buildContinueKeyboard(book: Pick<BookState, "id" | "translationEnabled">): InlineKeyboard {
  return new InlineKeyboard()
    .text(t("book.button.next"), `${BOOK_CALLBACK_PREFIX}${book.id}:next`)
    .text(t("book.button.stop"), `${BOOK_CALLBACK_PREFIX}${book.id}:stop`)
    .row()
    .text(t("book.button.auto"), `${BOOK_CALLBACK_PREFIX}${book.id}:auto`)
    .row()
    .text(orderButtonLabel(book), `${BOOK_CALLBACK_PREFIX}${book.id}:order`);
}
