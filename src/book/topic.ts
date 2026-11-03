import type { Context } from "grammy";
import { getBookByThread, type StoredBookState } from "./progress.js";
import { buildTopicLink } from "../transcribe/topic.js";

export { buildTopicLink };

/**
 * Checks whether the message or callback query originates from a book topic.
 */
export function isBookTopicContext(ctx: Context): boolean {
  return Boolean(getBookFromContext(ctx));
}

/**
 * Resolves the StoredBookState for the current Telegram message or callback context.
 */
export function getBookFromContext(ctx: Context): StoredBookState | undefined {
  const chatId = ctx.chat?.id;
  if (chatId === undefined) {
    return undefined;
  }

  const threadId =
    ctx.message?.message_thread_id ?? ctx.callbackQuery?.message?.message_thread_id;
  if (threadId === undefined) {
    return undefined;
  }

  return getBookByThread(chatId, threadId);
}
