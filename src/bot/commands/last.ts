import { CommandContext, Context } from "grammy";
import { getCurrentProject } from "../../settings/manager.js";
import { getCurrentSession } from "../../session/manager.js";
import { questionManager } from "../../question/manager.js";
import {
  loadSessionHistoryItems,
  type SessionHistoryItem,
  truncateText,
} from "../../session/history.js";
import { logger } from "../../utils/logger.js";
import { t } from "../../i18n/index.js";
import { getScopeFromContext, getScopeKeyFromContext, getThreadSendOptions } from "../scope.js";
import { showCurrentQuestion } from "../handlers/question.js";
import { createTtsReplyKeyboard } from "../handlers/tts-actions.js";
import { getClientForServer } from "../../server/client-scope.js";
import { formatServerLabel } from "../../server/labels.js";
import {
  getLastCommandCursor,
  setLastCommandCursor,
  type LastCursor,
  type LastRole,
} from "./last-cursors.js";

const TELEGRAM_MESSAGE_MAX_LENGTH = 4096;
const LAST_FRAGMENT_SEPARATOR = "\n\n---\n\n";
const LAST_REQUEST_PREVIEW_MAX_LENGTH = 200;

function findRelatedUserRequest(
  historyItems: SessionHistoryItem[],
  assistantItem: SessionHistoryItem,
): SessionHistoryItem | null {
  return (
    historyItems
      .filter((item) => item.role === "user" && item.created <= assistantItem.created)
      .sort((left, right) => right.created - left.created)[0] ?? null
  );
}

function calculateWindow(text: string, offset: number, availableLength: number, role: LastRole) {
  const windowLength = Math.max(0, availableLength);

  if (role === "assistant") {
    const end = offset > 0 ? Math.min(offset, text.length) : text.length;
    const start = Math.max(0, end - windowLength);
    return { fragment: text.slice(start, end), nextOffset: start, completed: start === 0 };
  }

  const start = Math.min(offset, text.length);
  const end = Math.min(text.length, start + windowLength);
  return { fragment: text.slice(start, end), nextOffset: end, completed: end >= text.length };
}

function truncateContext(text: string, maxLength: number): string {
  if (maxLength <= 0) {
    return "";
  }

  return truncateText(text, maxLength);
}

function buildAssistantHeader(
  item: SessionHistoryItem,
  request: SessionHistoryItem | null,
): string {
  const requestText = request
    ? truncateContext(request.text, LAST_REQUEST_PREVIEW_MAX_LENGTH)
    : t("last.request_unknown");
  return `${t("last.assistant_fragment_title")}\n\n${t("last.request_label")} ${requestText}`;
}

function buildUserHeader(): string {
  return t("last.user_fragment_title");
}

function formatLastWindow(
  item: SessionHistoryItem,
  historyItems: SessionHistoryItem[],
  role: LastRole,
  cursor: LastCursor,
  reservedLength: number,
): { text: string; nextCursor: LastCursor } {
  const header =
    role === "assistant"
      ? buildAssistantHeader(item, findRelatedUserRequest(historyItems, item))
      : buildUserHeader();
  const availableLength =
    TELEGRAM_MESSAGE_MAX_LENGTH - header.length - LAST_FRAGMENT_SEPARATOR.length - reservedLength;
  const window = calculateWindow(item.text, cursor.offset, availableLength, role);
  const text = `${header}${LAST_FRAGMENT_SEPARATOR}${window.fragment}`;
  const nextCursor = window.completed
    ? { itemIndex: cursor.itemIndex + 1, offset: 0 }
    : { itemIndex: cursor.itemIndex, offset: window.nextOffset };

  return { text, nextCursor };
}

async function lastRoleCommand(ctx: CommandContext<Context>, role: LastRole): Promise<void> {
  try {
    const scopeKey = getScopeKeyFromContext(ctx);
    const scope = getScopeFromContext(ctx);
    const sendOptions = getThreadSendOptions(scope?.threadId ?? null);

    if (
      questionManager.isActive(scopeKey) &&
      questionManager.getActiveMessageId(scopeKey) === null
    ) {
      await showCurrentQuestion(ctx.api, ctx.chat!.id, scopeKey, scope?.threadId ?? null);
      return;
    }

    const currentProject = getCurrentProject(scopeKey);
    if (!currentProject) {
      await ctx.reply(t("bot.project_not_selected"), sendOptions);
      return;
    }

    const currentSession = getCurrentSession(scopeKey);
    if (!currentSession) {
      await ctx.reply(t("last.session_not_selected"), sendOptions);
      return;
    }

    const scopedClient = await getClientForServer(currentSession.serverId ?? "default");
    const historyClient = scopedClient.client;
    const historyItems = await loadSessionHistoryItems(
      currentSession.id,
      currentSession.directory,
      undefined,
      historyClient,
    );
    const roleItems = historyItems.filter((item) => item.role === role);
    if (roleItems.length === 0) {
      await ctx.reply(t("last.empty"), sendOptions);
      return;
    }

    const currentCursor = getLastCommandCursor(scopeKey, currentSession.id, role) ?? {
      itemIndex: 0,
      offset: 0,
    };
    const cursor =
      currentCursor.itemIndex >= roleItems.length ? { itemIndex: 0, offset: 0 } : currentCursor;
    const item = roleItems[cursor.itemIndex]!;
    const serverFooter = `\n\n${formatServerLabel(scopedClient.server)}`;
    const { text, nextCursor } = formatLastWindow(
      item,
      historyItems,
      role,
      cursor,
      serverFooter.length,
    );
    setLastCommandCursor(
      scopeKey,
      currentSession.id,
      role,
      nextCursor.itemIndex >= roleItems.length ? { itemIndex: 0, offset: 0 } : nextCursor,
    );

    // Only assistant replies get voice buttons; the whole reply is voiced, not just the shown window.
    const ttsKeyboard =
      role === "assistant"
        ? createTtsReplyKeyboard({
            route: { serverId: currentSession.serverId ?? "default", sessionId: currentSession.id },
            chatId: ctx.chat!.id,
            threadId: scope?.threadId ?? null,
            text: item.text,
          })
        : null;

    await ctx.reply(
      `${text}${serverFooter}`,
      ttsKeyboard ? { ...sendOptions, reply_markup: ttsKeyboard } : sendOptions,
    );
  } catch (error) {
    logger.error("[Last] Error loading latest session message:", error);
    const scope = getScopeFromContext(ctx);
    await ctx.reply(t("last.fetch_error"), getThreadSendOptions(scope?.threadId ?? null));
  }
}

function formatLastMessage(role: "user" | "assistant", text: string): string {
  const title = t("last.title");
  const label = role === "user" ? t("sessions.preview.you") : t("sessions.preview.agent");
  return `${title}\n\n${label} ${text}`;
}

export async function lastCommand(ctx: CommandContext<Context>): Promise<void> {
  await lastRoleCommand(ctx, "assistant");
}

export async function lastUserCommand(ctx: CommandContext<Context>): Promise<void> {
  await lastRoleCommand(ctx, "user");
}

export const __test = { formatLastMessage };
