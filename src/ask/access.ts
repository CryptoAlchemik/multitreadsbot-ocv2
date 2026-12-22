import { config } from "../config.js";
import { getAskStore } from "./store.js";

export type AskAccessMode = "open" | "allowed";

export function isMainAdmin(userId: number | undefined): boolean {
  return userId !== undefined && userId === config.telegram.allowedUserId;
}

/** The main admin from the bot config is always an ask admin; others are added at runtime. */
export function isAskAdmin(userId: number | undefined): boolean {
  if (userId === undefined) {
    return false;
  }
  return isMainAdmin(userId) || getAskStore().hasUser("ask_admins", userId);
}

export function getAskAccessMode(): AskAccessMode {
  const stored = getAskStore().getSetting("access_mode");
  return stored === "open" || stored === "allowed" ? stored : config.ask.accessMode;
}

export function getAskModel(): string {
  return getAskStore().getSetting("model") ?? config.ask.model;
}

export function isAskChatAllowed(chatId: number): boolean {
  return config.ask.allowedChatIds.length === 0 || config.ask.allowedChatIds.includes(chatId);
}

export function canUseAsk(userId: number | undefined, chatId: number): boolean {
  if (!config.ask.enabled || userId === undefined) {
    return false;
  }
  if (isAskAdmin(userId) || config.telegram.allowedUserIds.includes(userId)) {
    return true;
  }
  if (!isAskChatAllowed(chatId)) {
    return false;
  }
  if (getAskAccessMode() === "open") {
    return true;
  }
  return config.ask.allowedUserIds.includes(userId) || getAskStore().hasUser("ask_allowed_users", userId);
}
