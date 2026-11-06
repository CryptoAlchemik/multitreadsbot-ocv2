import type { DevopsStatusResult, WatchdogCheckResult } from "./types.js";
import { renderStatusCard, esc } from "./formatter.js";
import { logger } from "../utils/logger.js";
import { t } from "../i18n/index.js";
import type { InlineKeyboard } from "grammy";

const TOPIC_ICON_COLOR = 0x6fb9f0;
const MAX_MESSAGE_LENGTH = 4000;
const MISSING_PINNED_MESSAGE_MARKERS = [
  "message to edit not found",
  "message not found",
  "thread not found",
  "message_id_invalid",
];

/** Minimal API surface consumed by DevopsTopicManager (subset of grammY Api). */
export interface DevopsApi {
  createForumTopic(
    chatId: number,
    name: string,
    extra?: { icon_color?: number },
  ): Promise<{ message_thread_id: number }>;
  sendMessage(
    chatId: number,
    text: string,
    extra?: { message_thread_id?: number; parse_mode?: string; reply_markup?: unknown },
  ): Promise<{ message_id: number }>;
  editMessageReplyMarkup(
    chatId: number,
    messageId: number,
    extra: { message_thread_id?: number; reply_markup?: InlineKeyboard },
  ): Promise<unknown>;
  pinChatMessage(chatId: number, messageId: number): Promise<unknown>;
  editMessageText(
    chatId: number,
    messageId: number,
    text: string,
    extra?: { parse_mode?: string },
  ): Promise<unknown>;
}

/** Minimal SettingsManager surface needed by DevopsTopicManager. */
export interface DevopsSettingsManager {
  getDevopsSettings(): { threadId?: number; pinnedMessageId?: number };
  setDevopsThreadId(threadId?: number): Promise<void>;
  setDevopsPinnedMessageId(messageId?: number): Promise<void>;
}

/**
 * Manages the DevOps forum topic and its pinned status card.
 */
export class DevopsTopicManager {
  private pendingTopicCreation: Promise<number> | null = null;

  constructor(
    private readonly api: DevopsApi,
    private readonly chatId: number,
    private readonly settings: DevopsSettingsManager,
  ) {}

  async ensureTopicExists(): Promise<number> {
    const stored = this.settings.getDevopsSettings().threadId;
    if (stored !== undefined) {
      return stored;
    }
    // Concurrent callers (manager start + command) must share one topic creation.
    this.pendingTopicCreation ??= this.createAndPersistTopic().finally(() => {
      this.pendingTopicCreation = null;
    });
    return this.pendingTopicCreation;
  }

  private async createAndPersistTopic(): Promise<number> {
    const topic = await this.api.createForumTopic(this.chatId, t("devops.topic_name"), {
      icon_color: TOPIC_ICON_COLOR,
    });
    const threadId = topic.message_thread_id;
    await this.settings.setDevopsThreadId(threadId);
    return threadId;
  }

  async ensureDevopsTopic(_chatId?: number): Promise<number | undefined> {
    return this.ensureTopicExists();
  }

  async recoverTopic(): Promise<number> {
    await this.settings.setDevopsThreadId(undefined);
    await this.settings.setDevopsPinnedMessageId(undefined);
    return this.createAndPersistTopic();
  }

  renderStatusCard(status: DevopsStatusResult, lastCheck?: WatchdogCheckResult): string {
    return renderStatusCard(status, lastCheck);
  }

  async updatePinnedCard(
    chatId: number,
    threadId: number,
    status: DevopsStatusResult,
    lastCheck?: WatchdogCheckResult,
  ): Promise<void> {
    const text = this.renderStatusCard(status, lastCheck);
    const stored = this.settings.getDevopsSettings().pinnedMessageId;

    if (stored !== undefined) {
      try {
        await this.api.editMessageText(chatId, stored, text, { parse_mode: "HTML" });
        return;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("message is not modified")) {
          return;
        }
        if (!MISSING_PINNED_MESSAGE_MARKERS.some((marker) => msg.toLowerCase().includes(marker))) {
          logger.warn("[DevopsTopic] Failed to edit pinned card, keeping pinned message id:", err);
          return;
        }
        await this.settings.setDevopsPinnedMessageId(undefined);
      }
    }

    try {
      const sent = await this.api.sendMessage(chatId, text, {
        message_thread_id: threadId,
        parse_mode: "HTML",
      });
      await this.api.pinChatMessage(chatId, sent.message_id);
      await this.settings.setDevopsPinnedMessageId(sent.message_id);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.includes("message thread not found") ||
        msg.includes("TOPIC_DELETED") ||
        msg.includes("thread not found")
      ) {
        const newThreadId = await this.recoverTopic();
        const sent = await this.api.sendMessage(chatId, text, {
          message_thread_id: newThreadId,
          parse_mode: "HTML",
        });
        await this.api.pinChatMessage(chatId, sent.message_id);
        await this.settings.setDevopsPinnedMessageId(sent.message_id);
        return;
      }
      throw err;
    }
  }

  async updatePinnedDashboard(
    status: DevopsStatusResult,
    lastCheck?: WatchdogCheckResult,
  ): Promise<void> {
    let threadId = await this.ensureTopicExists();
    try {
      await this.updatePinnedCard(this.chatId, threadId, status, lastCheck);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.includes("message thread not found") ||
        msg.includes("TOPIC_DELETED") ||
        msg.includes("thread not found")
      ) {
        threadId = await this.recoverTopic();
        await this.updatePinnedCard(this.chatId, threadId, status, lastCheck);
        return;
      }
      throw err;
    }
  }

  /** Sends an alert to the DevOps topic. `html` must already have dynamic parts escaped. */
  async sendAlert(html: string, keyboard?: InlineKeyboard, beforeKeyboard?: (message: { readonly messageId: number; readonly threadId: number }) => Promise<void>): Promise<{ messageId: number; threadId: number }> {
    const threadId = await this.ensureTopicExists();
    // Truncating HTML can break tags, so oversized alerts fall back to escaped plain text.
    const safeText =
      html.length > MAX_MESSAGE_LENGTH
        ? esc(html.slice(0, MAX_MESSAGE_LENGTH / 2)) + "\n" + t("devops.truncated")
        : html;

    try {
      const sent = await this.api.sendMessage(this.chatId, safeText, {
        message_thread_id: threadId,
        parse_mode: "HTML",
      });
      if (keyboard) {
        await beforeKeyboard?.({ messageId: sent.message_id, threadId });
        await this.api.editMessageReplyMarkup(this.chatId, sent.message_id, {
          message_thread_id: threadId,
          reply_markup: keyboard,
        });
      }
      return { messageId: sent.message_id, threadId };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.includes("message thread not found") ||
        msg.includes("TOPIC_DELETED") ||
        msg.includes("thread not found")
      ) {
        const newThreadId = await this.recoverTopic();
        const sent = await this.api.sendMessage(this.chatId, safeText, {
          message_thread_id: newThreadId,
          parse_mode: "HTML",
        });
        if (keyboard) {
          await beforeKeyboard?.({ messageId: sent.message_id, threadId: newThreadId });
          await this.api.editMessageReplyMarkup(this.chatId, sent.message_id, {
            message_thread_id: newThreadId,
            reply_markup: keyboard,
          });
        }
        return { messageId: sent.message_id, threadId: newThreadId };
      }
      throw err;
    }
  }
}
