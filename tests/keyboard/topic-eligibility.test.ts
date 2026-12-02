import { afterEach, describe, expect, it, vi } from "vitest";
import { keyboardManager } from "../../src/keyboard/manager.js";
import { isScopeEligibleForReplyKeyboard } from "../../src/keyboard/topic-eligibility.js";
import {
  setOrchestratorSettings,
  setTranscribeTopic,
  setDevopsChatId,
  setDevopsThreadId,
  setScheduledTaskTopics,
} from "../../src/settings/manager.js";
import { saveBook } from "../../src/book/progress.js";
import { registerTopicSessionBinding } from "../../src/topic/manager.js";

const chatId = -100123;

describe("reply keyboard topic eligibility", () => {
  afterEach(() => {
    keyboardManager.clear(`${chatId}:7999`);
    vi.restoreAllMocks();
  });

  it("allows Orchestrator and a bound regular session, but excludes utility topics", async () => {
    await setOrchestratorSettings({ chatId, threadId: 7000 });
    await setDevopsChatId(chatId);
    await setDevopsThreadId(7001);
    await setTranscribeTopic(chatId, 7002);
    await setScheduledTaskTopics([{ chatId, threadId: 7003 }]);
    saveBook({
      id: "book-test",
      chatId,
      threadId: 7004,
      userId: 1,
      title: "",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      status: "awaiting_file",
      sessionId: "ses-book",
      serverId: "local",
      updatedAt: Date.now(),
    });
    await registerTopicSessionBinding({
      serverId: "local",
      scopeKey: `${chatId}:7999`,
      chatId,
      threadId: 7999,
      sessionId: "ses-7999",
      projectId: "project",
      projectWorktree: "/repo",
      topicName: "Session",
      status: "active",
    });

    expect(isScopeEligibleForReplyKeyboard(`${chatId}:7000`)).toBe(true);
    expect(isScopeEligibleForReplyKeyboard(`${chatId}:7999`)).toBe(true);
    expect(isScopeEligibleForReplyKeyboard(`chat:${chatId}`)).toBe(true);
    expect(isScopeEligibleForReplyKeyboard("dm:12345")).toBe(true);
    for (const threadId of [7001, 7002, 7003, 7004]) {
      expect(isScopeEligibleForReplyKeyboard(`${chatId}:${threadId}`)).toBe(false);
    }
  });

  it("does not initialize or return a keyboard for utility topics", () => {
    keyboardManager.initialize({} as never, chatId, `${chatId}:7001`);
    expect(keyboardManager.isInitialized(`${chatId}:7001`)).toBe(false);
    expect(keyboardManager.getKeyboard(`${chatId}:7001`)).toBeUndefined();
  });
});
