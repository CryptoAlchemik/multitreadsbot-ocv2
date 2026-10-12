import { Context, NextFunction } from "grammy";
import { config } from "../../config.js";
import { logger } from "../../utils/logger.js";
import { getGroupAllowedUserIds, getTopicSessionBindings } from "../../settings/manager.js";
import { getScopeFromContext } from "../scope.js";

export async function authMiddleware(ctx: Context, next: NextFunction): Promise<void> {
  const userId = ctx.from?.id;

  logger.debug(
    `[Auth] Checking access: userId=${userId}, allowedUserIds=${config.telegram.allowedUserIds.join(",")}, hasCallbackQuery=${!!ctx.callbackQuery}, hasMessage=${!!ctx.message}`,
  );

  if (userId && config.telegram.allowedUserIds.includes(userId)) {
    logger.debug(`[Auth] Access granted for userId=${userId}`);
    await next();
    return;
  }

  const scope = getScopeFromContext(ctx);
  if (userId && scope && scope.chatId < 0) {
    const bindings = getTopicSessionBindings();
    const remoteBindings = Object.values(bindings).filter(
      (candidate) => candidate.chatId === scope.chatId && candidate.isRemote,
    );
    const isGroupUser =
      getGroupAllowedUserIds(scope.chatId).includes(userId) ||
      remoteBindings.some((candidate) => candidate.allowedUserIds?.includes(userId));
    if (isGroupUser) {
      const isGeneral = scope.threadId === null || scope.threadId === 1;
      const command = ctx.message?.text?.trim().split(/\s+/)[0]?.split("@")[0].toLowerCase();
      if (!isGeneral || command === "/new" || command === "/status") {
        logger.debug(
          `[Auth] Group access granted for userId=${userId}, chatId=${scope.chatId}, threadId=${scope.threadId}`,
        );
        await next();
        return;
      }
      logger.debug(
        `[Auth] Ignoring General message from group user: userId=${userId}, chatId=${scope.chatId}`,
      );
      return;
    }
  }

  // Silently ignore unauthorized users
  logger.warn(`Unauthorized access attempt from user ID: ${userId}, chatId=${ctx.chat?.id ?? "none"}`);

  // Actively hide commands for unauthorized users by setting empty command list
  // Only do this if the chat is NOT the authorized user's chat
  // (to avoid resetting commands when forwarded messages are received)
  // Never in groups: a chat-scoped empty list would hide the menu from authorized members too.
  if (
    ctx.chat?.type === "private" &&
    ctx.chat.id &&
    !config.telegram.allowedUserIds.includes(ctx.chat.id)
  ) {
    try {
      // Set empty commands for this specific chat (more reliable than deleteMyCommands)
      await ctx.api.setMyCommands([], {
        scope: { type: "chat", chat_id: ctx.chat.id },
      });
      logger.debug(`[Auth] Set empty commands for unauthorized chat_id=${ctx.chat.id}`);
    } catch (err) {
      // Ignore errors
      logger.debug(`[Auth] Could not set empty commands: ${err}`);
    }
  }
}
