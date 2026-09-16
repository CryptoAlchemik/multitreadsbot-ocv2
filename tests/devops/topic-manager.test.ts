import { describe, it, expect, vi, beforeEach } from "vitest";
import { DevopsTopicManager } from "../../src/devops/topic-manager.js";
import type { DevopsStatusResult, WatchdogCheckResult } from "../../src/devops/types.js";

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
      trackedRepositoriesCount: 3,
      watchdogActive: true,
      rawOutput: "ok",
    };
    const card = topicManager.renderStatusCard(status);
    expect(typeof card).toBe("string");
    expect(card.length).toBeGreaterThan(0);
  });

  it("renderStatusCard includes watchdog info from lastCheck", () => {
    const status: DevopsStatusResult = {
      trackedRepositoriesCount: 2,
      watchdogActive: true,
      rawOutput: "ok",
    };
    const lastCheck: WatchdogCheckResult = {
      healthy: false,
      timestamp: "2026-09-16T00:00:00.000Z",
      hungProcesses: [
        { pid: 1234, comm: "node", rssMb: 500, cpuPercent: 99.9, hungReason: "hung 300s" },
      ],
      stalledPrompts: [],
      rawOutput: "PID 1234: node (RSS: 500MB, CPU: 99.9%) - hung 300s",
    };
    const card = topicManager.renderStatusCard(status, lastCheck);
    expect(card).toContain("node");
  });

  it("renderStatusCard truncates to 4000 chars", () => {
    const status: DevopsStatusResult = {
      trackedRepositoriesCount: 0,
      watchdogActive: false,
      rawOutput: "x".repeat(10000),
      lastReportTimestamp: new Date().toISOString(),
    };
    const card = topicManager.renderStatusCard(status);
    expect(card.length).toBeLessThanOrEqual(4000);
  });

  // --- updatePinnedCard / updatePinnedDashboard ---

  it("updatePinnedCard sends message and pins it when no existing pin", async () => {
    const status: DevopsStatusResult = {
      trackedRepositoriesCount: 1,
      watchdogActive: true,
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
      trackedRepositoriesCount: 1,
      watchdogActive: true,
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
      trackedRepositoriesCount: 1,
      watchdogActive: true,
      rawOutput: "ok",
    };
    await topicManager.updatePinnedCard(CHAT_ID, 888, status);
    expect(mockSettingsManager.setDevopsPinnedMessageId).toHaveBeenCalledWith(undefined);
    expect(mockApi.sendMessage).toHaveBeenCalledTimes(1);
    expect(mockApi.pinChatMessage).toHaveBeenCalledWith(CHAT_ID, 101);
    expect(mockSettingsManager.setDevopsPinnedMessageId).toHaveBeenCalledWith(101);
  });

  it("recovers topic when message thread not found error occurs", async () => {
    mockSettingsManager.getDevopsSettings.mockReturnValue({
      threadId: 888,
    });
    mockApi.sendMessage.mockRejectedValueOnce(new Error("Bad Request: message thread not found"));
    const status: DevopsStatusResult = {
      trackedRepositoriesCount: 1,
      watchdogActive: true,
      rawOutput: "ok",
    };
    await topicManager.updatePinnedDashboard(status);
    expect(mockApi.createForumTopic).toHaveBeenCalledTimes(1);
    expect(mockSettingsManager.setDevopsThreadId).toHaveBeenCalledWith(888);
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
