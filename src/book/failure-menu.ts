import { InlineKeyboard } from "grammy";
import { BOOK_CALLBACK_PREFIX } from "./types.js";
import { t } from "../i18n/index.js";

/** Keyboard under a chapter failure message; shared by the sender and the key chooser's Back. */
export function buildFailureKeyboard(bookId: string): InlineKeyboard {
  return new InlineKeyboard()
    .text(t("book.button.retry"), `${BOOK_CALLBACK_PREFIX}${bookId}:retry`)
    .text(t("book.button.skip"), `${BOOK_CALLBACK_PREFIX}${bookId}:skip`)
    .row()
    .text(t("book.button.keys"), `${BOOK_CALLBACK_PREFIX}${bookId}:keys`);
}
