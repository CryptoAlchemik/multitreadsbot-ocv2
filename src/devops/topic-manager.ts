import type { DevopsStatusResult, WatchdogCheckResult } from "./types.js";
import { renderStatusCard } from "./formatter.js";

const TOPIC_NAME = "🛠 DevOps & System Health";
const TOPIC_ICON_COLOR = 0x6fb9f0;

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
    extra?: { message_thread_id?: number; parse_mode?: string },
  ): Promise<{ message_id: number }>;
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
  setDevopsThreadId(threadId: number): Promise<void>;
  setDevopsPinnedMessageId(messageId: number): Promise<void>;
}

/**
 * Manages the DevOps forum topic and its pinned status card.
 */
export class DevopsTopicManager {
  constructor(
    private readonly api: DevopsApi,
    private readonly chatId: number,
    private readonly settings: DevopsSettingsManager,
  ) {}

  /**
   * Ensures the DevOps forum topic exists. Creates it if not stored in settings.
   * Returns the thread ID.
   */
  async ensureTopicExists(): Promise<number> {
    const stored = this.settings.getDevopsSettings().threadId;
    if (stored !== undefined) {
      return stored;
    }
    const topic = await this.api.createForumTopic(this.chatId, TOPIC_NAME, {
      icon_color: TOPIC_ICON_COLOR,
    });
    const threadId = topic.message_thread_id;
    await this.settings.setDevopsThreadId(threadId);
    return threadId;
  }

  /**
   * Alias matching EXPECTED OUTCOME interface: ensureDevopsTopic(chatId).
   * The chatId param is accepted for API compatibility but the instance chatId is used.
   */
  async ensureDevopsTopic(_chatId: number): Promise<number | undefined> {
    return this.ensureTopicExists();
  }

  /**
   * Renders the pinned status card HTML string.
   * Delegates to formatter; keeps method on the class per EXPECTED OUTCOME.
   */
  renderStatusCard(status: DevopsStatusResult, lastCheck?: WatchdogCheckResult): string {
    return renderStatusCard(status, lastCheck);
  }

  /**
   * Updates the pinned card in the DevOps topic.
   * Edits the existing message if pinnedMessageId is stored; otherwise sends a new one and pins it.
   */
  async updatePinnedCard(
    chatId: number,
    threadId: number,
    status: DevopsStatusResult,
    lastCheck?: WatchdogCheckResult,
  ): Promise<void> {
    const text = this.renderStatusCard(status, lastCheck);
    const stored = this.settings.getDevopsSettings().pinnedMessageId;

    if (stored !== undefined) {
      await this.api.editMessageText(chatId, stored, text, { parse_mode: "HTML" });
      return;
    }

    const sent = await this.api.sendMessage(chatId, text, {
      message_thread_id: threadId,
      parse_mode: "HTML",
    });
    await this.api.pinChatMessage(chatId, sent.message_id);
    await this.settings.setDevopsPinnedMessageId(sent.message_id);
  }

  /**
   * Alias matching brief interface: updatePinnedDashboard.
   */
  async updatePinnedDashboard(
    status: DevopsStatusResult,
    lastCheck?: WatchdogCheckResult,
  ): Promise<void> {
    const threadId = await this.ensureTopicExists();
    await this.updatePinnedCard(this.chatId, threadId, status, lastCheck);
  }

  /**
   * Sends an alert message into the DevOps topic thread.
   */
  async sendAlert(text: string): Promise<void> {
    const threadId = await this.ensureTopicExists();
    await this.api.sendMessage(this.chatId, text, {
      message_thread_id: threadId,
      parse_mode: "HTML",
    });
  }
}
