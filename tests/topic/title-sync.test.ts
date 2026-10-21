import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  bindings: [] as Array<Record<string, unknown>>,
  tags: new Map<string, string>(),
  updateNameMock: vi.fn(),
  sessionGetMock: vi.fn(),
}));

vi.mock("../../src/settings/manager.js", () => ({
  TOPIC_SESSION_STATUS: { ACTIVE: "active", CLOSED: "closed" },
  getProjectTag: (serverId: string | undefined, worktree: string) =>
    mocked.tags.get(`${serverId ?? "default"}:${worktree}`),
}));

vi.mock("../../src/topic/manager.js", () => ({
  getTopicBindingBySessionId: (serverId: string, sessionId: string) =>
    mocked.bindings.find((b) => b.serverId === serverId && b.sessionId === sessionId),
  listAllTopicBindings: () => mocked.bindings,
  updateTopicBindingNameBySessionId: mocked.updateNameMock,
}));

vi.mock("../../src/server/client-scope.js", () => ({
  getClientForServer: vi.fn(async () => ({
    client: { session: { get: mocked.sessionGetMock } },
  })),
}));

vi.mock("../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { retagProjectTopics, syncTopicTitleForSession } from "../../src/topic/title-sync.js";

function createBinding(overrides: Record<string, unknown> = {}) {
  return {
    serverId: "srv",
    chatId: -100,
    threadId: 5,
    sessionId: "s1",
    projectWorktree: "/repo",
    topicName: "Old title",
    status: "active",
    ...overrides,
  };
}

describe("topic/title-sync", () => {
  beforeEach(() => {
    mocked.bindings.length = 0;
    mocked.tags.clear();
    mocked.updateNameMock.mockReset();
    mocked.sessionGetMock.mockReset();
  });

  it("keeps the project tag when a session is renamed", async () => {
    mocked.tags.set("srv:/repo", "❤️");
    mocked.bindings.push(createBinding());
    const api = { editForumTopic: vi.fn().mockResolvedValue(true) };

    await expect(syncTopicTitleForSession(api, "srv", "s1", "New title")).resolves.toBe(true);

    expect(api.editForumTopic).toHaveBeenCalledWith(-100, 5, { name: "❤️: New title" });
    expect(mocked.updateNameMock).toHaveBeenCalledWith("srv", "s1", "❤️: New title");
  });

  it("retags active topics of a project using the session title", async () => {
    mocked.bindings.push(
      createBinding(),
      createBinding({ sessionId: "s2", threadId: 6, projectWorktree: "/other" }),
      createBinding({ sessionId: "s3", threadId: 7, status: "closed" }),
    );
    mocked.sessionGetMock.mockResolvedValue({ title: "Real title" });
    const api = { editForumTopic: vi.fn().mockResolvedValue(true) };

    const result = await retagProjectTopics(api, "srv", "/repo", undefined, "🔥");

    expect(result).toEqual({ updated: 1, failed: 0 });
    expect(api.editForumTopic).toHaveBeenCalledTimes(1);
    expect(api.editForumTopic).toHaveBeenCalledWith(-100, 5, { name: "🔥: Real title" });
  });

  it("falls back to stripping the previous tag when the session cannot be loaded", async () => {
    mocked.bindings.push(createBinding({ topicName: "❤️: Saved title" }));
    mocked.sessionGetMock.mockRejectedValue(new Error("offline"));
    const api = { editForumTopic: vi.fn().mockResolvedValue(true) };

    await retagProjectTopics(api, "srv", "/repo", "❤️", undefined);

    expect(api.editForumTopic).toHaveBeenCalledWith(-100, 5, { name: "Saved title" });
  });

  it("gives up after repeated rate limits instead of retrying forever", async () => {
    vi.useFakeTimers();
    try {
      mocked.bindings.push(createBinding());
      mocked.sessionGetMock.mockResolvedValue({ title: "Real title" });
      const rateLimit = Object.assign(new Error("Too Many Requests"), {
        error_code: 429,
        parameters: { retry_after: 1 },
      });
      const api = { editForumTopic: vi.fn().mockRejectedValue(rateLimit) };

      const pending = retagProjectTopics(api, "srv", "/repo", undefined, "🔥");
      await vi.runAllTimersAsync();

      await expect(pending).resolves.toEqual({ updated: 0, failed: 1 });
      expect(api.editForumTopic).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not wait for a hanging session lookup", async () => {
    vi.useFakeTimers();
    try {
      mocked.bindings.push(createBinding({ topicName: "❤️: Saved title" }));
      mocked.sessionGetMock.mockReturnValue(new Promise(() => {}));
      const api = { editForumTopic: vi.fn().mockResolvedValue(true) };

      const pending = retagProjectTopics(api, "srv", "/repo", "❤️", "🔥");
      await vi.advanceTimersByTimeAsync(6000);

      await expect(pending).resolves.toEqual({ updated: 1, failed: 0 });
      expect(api.editForumTopic).toHaveBeenCalledWith(-100, 5, { name: "🔥: Saved title" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts topics that fail to rename", async () => {
    mocked.bindings.push(createBinding());
    mocked.sessionGetMock.mockResolvedValue({ title: "Real title" });
    const api = { editForumTopic: vi.fn().mockRejectedValue(new Error("boom")) };

    const result = await retagProjectTopics(api, "srv", "/repo", undefined, "🔥");

    expect(result).toEqual({ updated: 0, failed: 1 });
  });
});
