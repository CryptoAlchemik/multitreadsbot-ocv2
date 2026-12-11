import type { Context } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  getCurrentProject: vi.fn(),
  getTopicBindingByScopeKey: vi.fn(),
}));

vi.mock("../../src/settings/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/manager.js")>();
  return { ...actual, getCurrentProject: mocked.getCurrentProject };
});

vi.mock("../../src/topic/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/topic/manager.js")>();
  return { ...actual, getTopicBindingByScopeKey: mocked.getTopicBindingByScopeKey };
});

describe("bot unconfigured forum chats", () => {
  beforeEach(() => {
    mocked.getCurrentProject.mockReturnValue(undefined);
    mocked.getTopicBindingByScopeKey.mockReturnValue(undefined);
  });

  it("does not rename the General topic", async () => {
    const editGeneralForumTopic = vi.fn().mockResolvedValue(true);
    const ctx = {
      chat: { id: -100222, type: "supergroup", is_forum: true },
      message: { text: "hello", message_thread_id: 1, is_topic_message: true },
      api: { editGeneralForumTopic },
    } as unknown as Context;
    const { __testing } = await import("../../src/bot/index.js");

    await __testing.ensureGeneralTopicName(ctx);

    expect(editGeneralForumTopic).not.toHaveBeenCalled();
  }, 15_000);

  it("does not treat an unconfigured General topic as the control lane", async () => {
    const ctx = {
      chat: { id: -100222, type: "supergroup", is_forum: true },
      message: { text: "hello", message_thread_id: 1, is_topic_message: true },
    } as unknown as Context;
    const { __testing } = await import("../../src/bot/index.js");

    expect(__testing.isGroupGeneralControlScope(ctx)).toBe(false);
    expect(__testing.isUnconfiguredGroupScope(ctx)).toBe(true);
  });

  it("silently classifies configured General prompt messages", async () => {
    mocked.getCurrentProject.mockReturnValue({
      id: "project-id",
      name: "Project",
      worktree: "/repo/project",
    });
    const ctx = {
      chat: { id: -100222, type: "supergroup", is_forum: true },
      message: { text: "hello", message_thread_id: 1, is_topic_message: true },
    } as unknown as Context;
    const { __testing } = await import("../../src/bot/index.js");

    expect(__testing.shouldSilentlyIgnoreGroupGeneralPrompt(ctx)).toBe(true);
  });

  it("silently classifies unbound session topics before General prompt restrictions", async () => {
    mocked.getCurrentProject.mockReturnValue({
      id: "project-id",
      name: "Project",
      worktree: "/repo/project",
    });
    const ctx = {
      chat: { id: -100222, type: "supergroup", is_forum: true },
      message: { text: "hello", message_thread_id: 42, is_topic_message: true },
    } as unknown as Context;
    const { __testing } = await import("../../src/bot/index.js");

    expect(__testing.isUnboundGroupTopicScope(ctx)).toBe(true);
    expect(__testing.isGroupGeneralControlScope(ctx)).toBe(false);
  });

  it("answers an unbound topic with the unbound hint when the ledger recorded an intentional unbound", async () => {
    const { recordTopicLedgerEvent } = await import("../../src/settings/topic-ledger.js");
    recordTopicLedgerEvent({
      event: "unbound",
      chatId: -1003449530108,
      threadId: 1718,
      source: "runtime",
      reason: "end_command",
    });
    const reply = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      chat: { id: -1003449530108, type: "supergroup", is_forum: true },
      message: { text: "hello", message_thread_id: 1718, is_topic_message: true },
      reply,
    } as unknown as Context;
    const { __testing } = await import("../../src/bot/index.js");

    const handled = await __testing.handleUnboundGroupTopic(ctx);

    expect(handled).toBe(true);
    expect(reply).toHaveBeenCalledWith(expect.stringContaining("not linked"), expect.objectContaining({ message_thread_id: 1718 }));
  });

  it("stays silent for an unbound topic with no ledger entry", async () => {
    const reply = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      chat: { id: -1003449530108, type: "supergroup", is_forum: true },
      message: { text: "hello", message_thread_id: 1719, is_topic_message: true },
      reply,
    } as unknown as Context;
    const { __testing } = await import("../../src/bot/index.js");

    const handled = await __testing.handleUnboundGroupTopic(ctx);

    expect(handled).toBe(true);
    expect(reply).not.toHaveBeenCalled();
  });

  it("keeps bound session topics eligible for prompt handling", async () => {
    mocked.getCurrentProject.mockReturnValue({
      id: "project-id",
      name: "Project",
      worktree: "/repo/project",
    });
    mocked.getTopicBindingByScopeKey.mockReturnValue({
      serverId: "default",
      scopeKey: "-100222:42",
      chatId: -100222,
      threadId: 42,
      sessionId: "ses_123",
      projectId: "project-id",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
    });
    const ctx = {
      chat: { id: -100222, type: "supergroup", is_forum: true },
      message: { text: "hello", message_thread_id: 42, is_topic_message: true },
    } as unknown as Context;
    const { __testing } = await import("../../src/bot/index.js");

    expect(__testing.isUnboundGroupTopicScope(ctx)).toBe(false);
    expect(__testing.isGroupGeneralControlScope(ctx)).toBe(false);
  });
});
