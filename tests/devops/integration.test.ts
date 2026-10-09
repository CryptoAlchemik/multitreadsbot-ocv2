import { describe, it, expect, vi, beforeEach } from "vitest";
import { DevopsManager } from "../../src/devops/manager.js";

describe("DevopsManager Integration", () => {
  let mockApi: any;
  let mockSettings: any;
  let manager: DevopsManager;

  beforeEach(() => {
    mockApi = {
      createForumTopic: vi.fn().mockResolvedValue({ message_thread_id: 888 }),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 101 }),
      pinChatMessage: vi.fn().mockResolvedValue(true),
      editMessageText: vi.fn().mockResolvedValue(true),
    };
    mockSettings = {
      getDevopsSettings: vi.fn().mockReturnValue({ threadId: undefined, pinnedMessageId: undefined }),
      setDevopsThreadId: vi.fn().mockResolvedValue(undefined),
      setDevopsPinnedMessageId: vi.fn().mockResolvedValue(undefined),
    };
    manager = new DevopsManager(mockApi, 12345, mockSettings, { checkIntervalMinutes: 10 });
  });

  it("initializes subcomponents and starts watchdog scheduler", async () => {
    await manager.start();
    expect(mockApi.createForumTopic).toHaveBeenCalled();
    manager.stop();
  });
});
