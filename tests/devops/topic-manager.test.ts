import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { DevopsTopicManager } from "../../src/devops/topic-manager.js";
import type { DevopsStatusResult, WatchdogCheckResult } from "../../src/devops/types.js";
import { resetRuntimeLocale, setRuntimeLocale } from "../../src/i18n/index.js";

describe("DevopsTopicManager", () => {
  let mockApi: {
    createForumTopic: ReturnType<typeof vi.fn>;
    sendMessage: ReturnType<typeof vi.fn>;
    pinChatMessage: ReturnType<typeof vi.fn>;
    editMessageText: ReturnType<typeof vi.fn>;
  };
  let mockSettingsManager: {
    getDevopsSettings: ReturnType<typeof vi.fn>;
    setDevopsThreadId: ReturnType<typeof vi.fn>;
    setDevopsPinnedMessageId: ReturnType<typeof vi.fn>;
  };
  let topicManager: DevopsTopicManager;

  const CHAT_ID = -100123456789;

  beforeEach(() => {
    setRuntimeLocale("en");
    mockApi = {
      createForumTopic: vi.fn().mockResolvedValue({ message_thread_id: 888 }),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 101 }),
      pinChatMessage: vi.fn().mockResolvedValue(true),
      editMessageText: vi.fn().mockResolvedValue(true),
    };
    mockSettingsManager = {
      getDevopsSettings: vi
        .fn()
        .mockReturnValue({ threadId: undefined, pinnedMessageId: undefined }),
      setDevopsThreadId: vi.fn().mockResolvedValue(undefined),
      setDevopsPinnedMessageId: vi.fn().mockResolvedValue(undefined),
    };
    topicManager = new DevopsTopicManager(mockApi, CHAT_ID, mockSettingsManager);
  });

  afterEach(() => {
    resetRuntimeLocale();
  });

  // --- ensureTopicExists (brief name) / ensureDevopsTopic (expected outcome name) ---

  it("creates forum topic when none stored", async () => {
    const threadId = await topicManager.ensureTopicExists();
    expect(threadId).toBe(888);
    expect(mockApi.createForumTopic).toHaveBeenCalledWith(
      CHAT_ID,
      "🛠 DevOps & System Health",
      expect.objectContaining({ icon_color: 0x6fb9f0 }),
    );
    expect(mockSettingsManager.setDevopsThreadId).toHaveBeenCalledWith(888);
  });

  it("creates only one topic for concurrent callers", async () => {
    const [first, second] = await Promise.all([
      topicManager.ensureTopicExists(),
      topicManager.ensureTopicExists(),
    ]);
    expect(first).toBe(888);
    expect(second).toBe(888);
    expect(mockApi.createForumTopic).toHaveBeenCalledTimes(1);
  });

  it("reuses existing threadId from settings", async () => {
    mockSettingsManager.getDevopsSettings.mockReturnValue({
      threadId: 999,
      pinnedMessageId: undefined,
    });
    const threadId = await topicManager.ensureTopicExists();
    expect(threadId).toBe(999);
    expect(mockApi.createForumTopic).not.toHaveBeenCalled();
    expect(mockSettingsManager.setDevopsThreadId).not.toHaveBeenCalled();
  });

  it("ensureDevopsTopic(chatId) delegates correctly and returns threadId", async () => {
    const threadId = await topicManager.ensureDevopsTopic(CHAT_ID);
    expect(threadId).toBe(888);
    expect(mockApi.createForumTopic).toHaveBeenCalledTimes(1);
  });

  // --- renderStatusCard ---

  it("renderStatusCard returns non-empty string", () => {
    const status: DevopsStatusResult = {
      projects: 3,
      tasks: 0,
      blocked: 0,
      watchdogConfigPresent: true,
      rawOutput: "ok",
    };
    const card = topicManager.renderStatusCard(status);
    expect(typeof card).toBe("string");
    expect(card.length).toBeGreaterThan(0);
  });

  it("renderStatusCard includes watchdog info from lastCheck", () => {
    const status: DevopsStatusResult = {
      projects: 2,
      tasks: 0,
      blocked: 0,
      watchdogConfigPresent: true,
      rawOutput: "ok",
    };
    const lastCheck: WatchdogCheckResult = {
      healthy: false,
      timestamp: "2026-09-16T00:00:00.000Z",
      checked: 10,
      targets: 2,
      events: [{ action: "degraded", kind: "node", pid: 1234, reasons: ["cpu", "rss"] }],
      rawOutput: "degraded: node pid=1234 reasons=cpu,rss",
    };
    const card = topicManager.renderStatusCard(status, lastCheck);
    expect(card).toContain("<code>node</code>");
    expect(card).toContain("cpu, rss");
  });

  it("renderStatusCard uses the runtime locale", () => {
    setRuntimeLocale("ru");
    try {
      const status: DevopsStatusResult = {
        projects: 2,
        tasks: 1,
        blocked: 0,
        watchdogConfigPresent: true,
        rawOutput: "ok",
      };
      const card = topicManager.renderStatusCard(status);
      expect(card).toContain("Проекты: <b>2</b>");
      expect(card).toContain("<b>🛠 DevOps и состояние системы</b>");
    } finally {
      resetRuntimeLocale();
    }
  });

  it("renderStatusCard truncates to 4000 chars", () => {
    const status: DevopsStatusResult = {
      projects: 0,
      tasks: 0,
      blocked: 0,
      watchdogConfigPresent: false,
      rawOutput: "x".repeat(10000),
    };
    const card = topicManager.renderStatusCard(status);
    expect(card.length).toBeLessThanOrEqual(4000);
  });

  // --- updatePinnedCard / updatePinnedDashboard ---

  it("updatePinnedCard sends message and pins it when no existing pin", async () => {
    const status: DevopsStatusResult = {
      projects: 1,
      tasks: 0,
      blocked: 0,
      watchdogConfigPresent: true,
      rawOutput: "ok",
    };
    await topicManager.updatePinnedCard(CHAT_ID, 888, status);
    expect(mockApi.sendMessage).toHaveBeenCalledTimes(1);
    expect(mockApi.pinChatMessage).toHaveBeenCalledWith(CHAT_ID, 101);
    expect(mockSettingsManager.setDevopsPinnedMessageId).toHaveBeenCalledWith(101);
  });

  it("updatePinnedCard edits existing pinned message", async () => {
    mockSettingsManager.getDevopsSettings.mockReturnValue({
      threadId: 888,
      pinnedMessageId: 200,
    });
    const status: DevopsStatusResult = {
      projects: 1,
      tasks: 0,
      blocked: 0,
      watchdogConfigPresent: true,
      rawOutput: "ok",
    };
    await topicManager.updatePinnedCard(CHAT_ID, 888, status);
    expect(mockApi.editMessageText).toHaveBeenCalledTimes(1);
    expect(mockApi.sendMessage).not.toHaveBeenCalled();
  });

  it("updatePinnedCard recovers when editMessageText fails", async () => {
    mockSettingsManager.getDevopsSettings.mockReturnValue({
      threadId: 888,
      pinnedMessageId: 200,
    });
    mockApi.editMessageText.mockRejectedValueOnce(new Error("Bad Request: message to edit not found"));
    const status: DevopsStatusResult = {
      projects: 1,
      tasks: 0,
      blocked: 0,
      watchdogConfigPresent: true,
      rawOutput: "ok",
    };
    await topicManager.updatePinnedCard(CHAT_ID, 888, status);
    expect(mockSettingsManager.setDevopsPinnedMessageId).toHaveBeenCalledWith(undefined);
    expect(mockApi.sendMessage).toHaveBeenCalledTimes(1);
    expect(mockApi.pinChatMessage).toHaveBeenCalledWith(CHAT_ID, 101);
    expect(mockSettingsManager.setDevopsPinnedMessageId).toHaveBeenCalledWith(101);
  });

  it("updatePinnedCard treats 'message is not modified' as success", async () => {
    mockSettingsManager.getDevopsSettings.mockReturnValue({
      threadId: 888,
      pinnedMessageId: 200,
    });
    mockApi.editMessageText.mockRejectedValueOnce(
      new Error("Bad Request: message is not modified"),
    );
    const status: DevopsStatusResult = {
      projects: 1,
      tasks: 0,
      blocked: 0,
      watchdogConfigPresent: true,
      rawOutput: "ok",
    };
    await topicManager.updatePinnedCard(CHAT_ID, 888, status);
    expect(mockApi.sendMessage).not.toHaveBeenCalled();
    expect(mockSettingsManager.setDevopsPinnedMessageId).not.toHaveBeenCalled();
  });

  it("updatePinnedCard keeps pinned message id on unrelated edit errors", async () => {
    mockSettingsManager.getDevopsSettings.mockReturnValue({
      threadId: 888,
      pinnedMessageId: 200,
    });
    mockApi.editMessageText.mockRejectedValueOnce(new Error("Too Many Requests: retry later"));
    const status: DevopsStatusResult = {
      projects: 1,
      tasks: 0,
      blocked: 0,
      watchdogConfigPresent: true,
      rawOutput: "ok",
    };
    await topicManager.updatePinnedCard(CHAT_ID, 888, status);
    expect(mockSettingsManager.setDevopsPinnedMessageId).not.toHaveBeenCalled();
    expect(mockApi.sendMessage).not.toHaveBeenCalled();
  });

  it("updatePinnedCard recreates card on MESSAGE_ID_INVALID", async () => {
    mockSettingsManager.getDevopsSettings.mockReturnValue({
      threadId: 888,
      pinnedMessageId: 200,
    });
    mockApi.editMessageText.mockRejectedValueOnce(new Error("Bad Request: MESSAGE_ID_INVALID"));
    const status: DevopsStatusResult = {
      projects: 1,
      tasks: 0,
      blocked: 0,
      watchdogConfigPresent: true,
      rawOutput: "ok",
    };
    await topicManager.updatePinnedCard(CHAT_ID, 888, status);
    expect(mockSettingsManager.setDevopsPinnedMessageId).toHaveBeenCalledWith(undefined);
    expect(mockApi.sendMessage).toHaveBeenCalledTimes(1);
    expect(mockSettingsManager.setDevopsPinnedMessageId).toHaveBeenCalledWith(101);
  });

  it("recovers topic when message thread not found error occurs", async () => {
    mockSettingsManager.getDevopsSettings.mockReturnValue({
      threadId: 888,
    });
    mockApi.sendMessage.mockRejectedValueOnce(new Error("Bad Request: message thread not found"));
    const status: DevopsStatusResult = {
      projects: 1,
      tasks: 0,
      blocked: 0,
      watchdogConfigPresent: true,
      rawOutput: "ok",
    };
    await topicManager.updatePinnedDashboard(status);
    expect(mockApi.createForumTopic).toHaveBeenCalledTimes(1);
    expect(mockSettingsManager.setDevopsThreadId).toHaveBeenCalledWith(888);
  });

  it("sendAlert keeps pre-formatted HTML for short alerts", async () => {
    mockSettingsManager.getDevopsSettings.mockReturnValue({ threadId: 888 });
    await topicManager.sendAlert("<b>Alert</b>");
    expect(mockApi.sendMessage.mock.calls[0][1]).toBe("<b>Alert</b>");
  });

  it("sendAlert escapes HTML and truncates long text", async () => {
    mockSettingsManager.getDevopsSettings.mockReturnValue({
      threadId: 888,
    });
    const dangerousText = "<script>alert('test')</script> & " + "a".repeat(5000);
    await topicManager.sendAlert(dangerousText);
    expect(mockApi.sendMessage).toHaveBeenCalledTimes(1);
    const sentText = mockApi.sendMessage.mock.calls[0][1];
    expect(sentText).toContain("&lt;script&gt;");
    expect(sentText.length).toBeLessThanOrEqual(4000);
  });
});
