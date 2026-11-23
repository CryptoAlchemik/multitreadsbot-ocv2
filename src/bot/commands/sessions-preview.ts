import type { Context } from "grammy";
import {
  loadLastVisibleTurn,
  loadLastAssistantMessage,
  truncateText,
  type SessionHistoryClient,
  type SessionHistoryItem,
} from "../../session/history.js";
import { t } from "../../i18n/index.js";
import { logger } from "../../utils/logger.js";
import { getThreadSendOptions } from "../scope.js";

type SessionPreviewItem = SessionHistoryItem;

export type SessionPreviewRequest = {
  readonly api: Context["api"];
  readonly chatId: number;
  readonly threadId: number | null;
  readonly messageId: number | null;
  readonly sessionId: string;
  readonly directory: string;
  readonly client: SessionHistoryClient;
};

const PREVIEW_ITEM_MAX_LENGTH = 420;
const TELEGRAM_MESSAGE_LIMIT = 4096;

function formatHistoryLabel(item: SessionPreviewItem): string {
  return item.role === "user" ? t("sessions.preview.you") : t("sessions.preview.agent");
}

function formatSessionResume(item: SessionPreviewItem | null, prefersAssistant: boolean): string {
  if (!item) return t("sessions.preview.empty");
  const title = prefersAssistant ? t("sessions.resume.assistant_title") : t("sessions.resume.last_turn_title");
  return truncateText(`${title}\n\n${formatHistoryLabel(item)} ${truncateText(item.text, PREVIEW_ITEM_MAX_LENGTH)}`, TELEGRAM_MESSAGE_LIMIT);
}

export async function sendSessionPreview(request: SessionPreviewRequest): Promise<void> {
  const { api, chatId, threadId, messageId, sessionId, directory, client } = request;
  const assistantItem = await loadLastAssistantMessage(sessionId, directory, client);
  const fallbackItem = assistantItem ?? (await loadLastVisibleTurn(sessionId, directory, client));
  const finalText = formatSessionResume(fallbackItem, Boolean(assistantItem));
  if (messageId) {
    try {
      await api.editMessageText(chatId, messageId, finalText);
      return;
    } catch (error) {
      logger.warn("[Sessions] Failed to edit preview message, sending new one:", error);
    }
  }
  try {
    await api.sendMessage(chatId, finalText, getThreadSendOptions(threadId));
  } catch (error) {
    logger.error("[Sessions] Failed to send session preview message:", error);
  }
}
