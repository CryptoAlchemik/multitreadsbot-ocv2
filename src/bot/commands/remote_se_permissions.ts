import { logger } from "../../utils/logger.js";

type RemoteSeTelegramApi = {
  readonly getChat: (chatId: number) => Promise<{
    readonly type: string;
    readonly is_forum?: boolean;
  }>;
  readonly getChatMember: (chatId: number, userId: number) => Promise<{
    readonly status: string;
    readonly can_manage_topics?: boolean;
    readonly is_anonymous?: boolean;
  }>;
  readonly getMe: () => Promise<{ readonly id: number }>;
};

export type RemoteSePermissionsValidationResult =
  | { readonly kind: "valid" }
  | { readonly kind: "inaccessible" }
  | { readonly kind: "chat_not_found" }
  | { readonly kind: "not_forum" }
  | { readonly kind: "not_admin" }
  | { readonly kind: "missing_manage_topics" }
  | { readonly kind: "not_anonymous" };

export async function validateRemoteSePermissions(
  api: RemoteSeTelegramApi,
  targetChatId: number,
): Promise<RemoteSePermissionsValidationResult> {
  try {
    const chat = await api.getChat(targetChatId);
    if (chat.type !== "supergroup" || !chat.is_forum) {
      return { kind: "not_forum" };
    }
    const bot = await api.getMe();
    const membership = await api.getChatMember(targetChatId, bot.id);
    if (membership.status !== "creator") {
      if (membership.status !== "administrator") {
        return { kind: "not_admin" };
      }
      if (!membership.can_manage_topics) {
        return { kind: "missing_manage_topics" };
      }
    }
    // Anonymous admins post as the group itself; without it the bot name is shown.
    return membership.is_anonymous ? { kind: "valid" } : { kind: "not_anonymous" };
  } catch (error) {
    if (error instanceof Error && /chat not found/i.test(error.message)) {
      logger.warn("[RemoteSePermissions] Target chat was not found", { targetChatId });
      return { kind: "chat_not_found" };
    }
    logger.warn("[RemoteSePermissions] Target chat validation was inaccessible", {
      targetChatId,
      error,
    });
    return { kind: "inaccessible" };
  }
}
