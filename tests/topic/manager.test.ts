import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => {
  const bindings = new Map<string, Record<string, unknown>>();
  const origins = new Map<string, { serverId: string; sessionId: string; chatId: number; threadId: number | null }>();

  const findBySessionId = (sessionId: string) => {
    const matches = Array.from(bindings.values()).filter(
      (binding) => binding.sessionId === sessionId,
    );
    return matches.length === 1 ? matches[0] : undefined;
  };

  return {
    bindings,
    origins,
    getCurrentProjectMock: vi.fn(() => ({ id: "p1", worktree: "/repo" })),
    getScopedSessionsMock: vi.fn(() => ({})),
    getScopeFromKeyMock: vi.fn(() => null),
    getDeliveryOriginMock: vi.fn((serverId: string, sessionId: string) => mocked.origins.get(`${serverId}:${sessionId}`)),
    findBySessionId,
  };
});

vi.mock("../../src/settings/manager.js", () => ({
  TOPIC_SESSION_STATUS: {
    ACTIVE: "active",
    CLOSED: "closed",
    STALE: "stale",
    ABANDONED: "abandoned",
    ERROR: "error",
  },
  getDeliveryOrigin: mocked.getDeliveryOriginMock,
  persistDeliveryOrigin: vi.fn(async (origin: { serverId: string; sessionId: string; chatId: number; threadId: number | null }) => { mocked.origins.set(`${origin.serverId}:${origin.sessionId}`, origin); }),
  clearTopicSessionBinding: vi.fn((bindingKey: string) => {
    mocked.bindings.delete(bindingKey);
  }),
  getCurrentProject: mocked.getCurrentProjectMock,
  getScopedSessions: mocked.getScopedSessionsMock,
  findTopicSessionBindingByScopeKey: vi.fn((scopeKey: string) => {
    return Array.from(mocked.bindings.values()).find((binding) => binding.scopeKey === scopeKey);
  }),
  findTopicSessionBindingBySessionId: vi.fn((sessionId: string) =>
    mocked.findBySessionId(sessionId),
  ),
  findTopicSessionBindingByServerAndSessionId: vi.fn((serverId: string, sessionId: string) =>
    Array.from(mocked.bindings.values()).find(
      (binding) => binding.serverId === serverId && binding.sessionId === sessionId,
    ),
  ),
  getTopicSessionBinding: vi.fn((bindingKey: string) => mocked.bindings.get(bindingKey)),
  getTopicSessionBindings: vi.fn(() => Object.fromEntries(mocked.bindings.entries())),
  getTopicSessionBindingsByChat: vi.fn((chatId: number) =>
    Array.from(mocked.bindings.values()).filter((binding) => binding.chatId === chatId),
  ),
  setTopicSessionBinding: vi.fn((bindingKey: string, binding: unknown) => {
    mocked.bindings.set(bindingKey, binding);
  }),
  updateTopicSessionBindingStatus: vi.fn((bindingKey: string, status: string) => {
    const binding = mocked.bindings.get(bindingKey);
    if (binding) {
      mocked.bindings.set(bindingKey, { ...binding, status });
    }
  }),
}));

vi.mock("../../src/session/manager.js", () => ({
  getScopeForSession: vi.fn(() => null),
}));

vi.mock("../../src/bot/scope.js", () => ({
  SCOPE_CONTEXT: {
    DM: "dm",
    GROUP_GENERAL: "group-general",
    GROUP_TOPIC: "group-topic",
  },
  getScopeFromKey: mocked.getScopeFromKeyMock,
}));

import {
  createTopicBindingKey,
  getSessionRouteTarget,
  getSessionDeliveryOrigin,
  persistSessionDeliveryOrigin,
  registerTopicSessionBinding,
  updateTopicBindingProjectByScopeKey,
  updateTopicBindingStatusBySessionId,
} from "../../src/topic/manager.js";

describe("topic/manager", () => {
  beforeEach(() => {
    mocked.bindings.clear();
    mocked.origins.clear();
    mocked.getDeliveryOriginMock.mockClear();
    mocked.getCurrentProjectMock.mockClear();
    mocked.getScopedSessionsMock.mockReturnValue({});
    mocked.getScopeFromKeyMock.mockReturnValue(null);
  });

  it("rebinds the same server session to a new topic instead of throwing", () => {
    mocked.bindings.set(createTopicBindingKey(-100, 11), {
      serverId: "server-a",
      scopeKey: "-100:11",
      chatId: -100,
      threadId: 11,
      sessionId: "ses-1",
      projectId: "p1",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
    });

    registerTopicSessionBinding({
      serverId: "server-a",
      scopeKey: "-200:22",
      chatId: -200,
      threadId: 22,
      sessionId: "ses-1",
      projectId: "p2",
      status: "active",
    });

    expect(mocked.bindings.get(createTopicBindingKey(-100, 11))).toBeUndefined();
    expect(mocked.bindings.get(createTopicBindingKey(-200, 22))).toMatchObject({
      sessionId: "ses-1",
      scopeKey: "-200:22",
    });
  });

  it("updates the binding project and worktree by scope key", () => {
    mocked.bindings.set(createTopicBindingKey(-100, 11), {
      serverId: "server-a",
      scopeKey: "-100:11",
      chatId: -100,
      threadId: 11,
      sessionId: "ses-1",
      projectId: "p1",
      projectWorktree: "/old",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
    });

    updateTopicBindingProjectByScopeKey("-100:11", "p2", "/new");

    expect(mocked.bindings.get(createTopicBindingKey(-100, 11))).toMatchObject({
      sessionId: "ses-1",
      projectId: "p2",
      projectWorktree: "/new",
    });
  });

  it("returns route target from binding when available", () => {
    mocked.bindings.set(createTopicBindingKey(-300, 33), {
      serverId: "server-a",
      scopeKey: "-300:33",
      chatId: -300,
      threadId: 33,
      sessionId: "ses-2",
      projectId: "p1",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
    });

    const target = getSessionRouteTarget("server-a", "ses-2");

    expect(target).toEqual({
      scopeKey: "-300:33",
      chatId: -300,
      threadId: 33,
    });
  });

  it("restores non-topic delivery origins by server and session", async () => {
    // Given: the same session ID in two private/forum origins on distinct servers.
    await persistSessionDeliveryOrigin({ serverId: "server-a", sessionId: "private-session", chatId: 55, threadId: null });
    await persistSessionDeliveryOrigin({ serverId: "server-b", sessionId: "private-session", chatId: 66, threadId: 1 });
    // When: each server-scoped session is restored.
    expect(getSessionRouteTarget("server-a", "private-session")).toEqual({
      scopeKey: "", chatId: 55, threadId: null,
    });
    expect(getSessionRouteTarget("server-b", "private-session")?.chatId).toBe(66);
    // Then: routes remain independent and preserve nullable thread IDs.
    expect(getSessionDeliveryOrigin("server-b", "private-session")?.chatId).toBe(66);
  });

  it("fails closed when a persisted origin scope cannot be resolved", async () => {
    await persistSessionDeliveryOrigin({ serverId: "server-a", sessionId: "bad-scope", chatId: 55, threadId: null, scopeKey: "not-a-scope" });

    expect(getSessionRouteTarget("server-a", "bad-scope")).toBeNull();
  });

  it("keeps same session IDs on different servers in their respective topics", () => {
    registerTopicSessionBinding({
      serverId: "server-a",
      scopeKey: "-100:11",
      chatId: -100,
      threadId: 11,
      sessionId: "ses-collision",
      projectId: "project-a",
      status: "active",
    });
    registerTopicSessionBinding({
      serverId: "server-b",
      scopeKey: "-200:22",
      chatId: -200,
      threadId: 22,
      sessionId: "ses-collision",
      projectId: "project-b",
      status: "active",
    });

    expect(getSessionRouteTarget("server-a", "ses-collision")).toEqual({
      scopeKey: "-100:11",
      chatId: -100,
      threadId: 11,
    });
    expect(getSessionRouteTarget("server-b", "ses-collision")).toEqual({
      scopeKey: "-200:22",
      chatId: -200,
      threadId: 22,
    });
  });

  it("returns no compatibility route for a session ID bound on multiple servers", () => {
    mocked.bindings.set(createTopicBindingKey(-100, 11), {
      serverId: "server-a",
      scopeKey: "-100:11",
      chatId: -100,
      threadId: 11,
      sessionId: "ses-collision",
      projectId: "project-a",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
    });
    mocked.bindings.set(createTopicBindingKey(-200, 22), {
      serverId: "server-b",
      scopeKey: "-200:22",
      chatId: -200,
      threadId: 22,
      sessionId: "ses-collision",
      projectId: "project-b",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
    });

    expect(getSessionRouteTarget("ses-collision")).toBeNull();
  });

  it("updates only the requested server binding when session IDs collide", () => {
    // Given two topic bindings with the same session ID on different servers.
    registerTopicSessionBinding({
      serverId: "server-a",
      scopeKey: "-100:11",
      chatId: -100,
      threadId: 11,
      sessionId: "ses-collision",
      projectId: "project-a",
      status: "active",
    });
    registerTopicSessionBinding({
      serverId: "server-b",
      scopeKey: "-200:22",
      chatId: -200,
      threadId: 22,
      sessionId: "ses-collision",
      projectId: "project-b",
      status: "active",
    });

    // When the abort path marks server-b's session abandoned.
    updateTopicBindingStatusBySessionId("server-b", "ses-collision", "abandoned");

    // Then server-a remains active while only server-b changes status.
    expect(mocked.bindings.get(createTopicBindingKey(-100, 11))?.status).toBe("active");
    expect(mocked.bindings.get(createTopicBindingKey(-200, 22))?.status).toBe("abandoned");
  });

  it("reactivates abandoned binding when the same session registers without status", () => {
    // Given a live topic session whose persisted binding was left abandoned.
    mocked.bindings.set(createTopicBindingKey(-100, 7019), {
      serverId: "server-a",
      scopeKey: "-100:7019",
      chatId: -100,
      threadId: 7019,
      sessionId: "ses-live",
      projectId: "p1",
      status: "abandoned",
      createdAt: 1,
      updatedAt: 1,
    });

    // When the same session is registered again by an active topic flow.
    registerTopicSessionBinding({
      serverId: "server-a",
      scopeKey: "-100:7019",
      chatId: -100,
      threadId: 7019,
      sessionId: "ses-live",
      projectId: "p1",
    });

    // Then the stale abandoned status no longer shadows the active session lane.
    expect(mocked.bindings.get(createTopicBindingKey(-100, 7019))?.status).toBe("active");
  });

  it("reactivates abandoned binding when hydrating the same scoped session", async () => {
    // Given persisted state has both the scoped topic session and an abandoned binding.
    mocked.getScopedSessionsMock.mockReturnValue({
      "-100:7019": {
        serverId: "server-a",
        id: "ses-live",
        title: "Live session",
        directory: "/repo",
      },
    });
    mocked.getScopeFromKeyMock.mockReturnValue({
      key: "-100:7019",
      chatId: -100,
      threadId: 7019,
      context: "group-topic",
    });
    mocked.bindings.set(createTopicBindingKey(-100, 7019), {
      serverId: "server-a",
      scopeKey: "-100:7019",
      chatId: -100,
      threadId: 7019,
      sessionId: "ses-live",
      projectId: "p1",
      status: "abandoned",
      createdAt: 1,
      updatedAt: 1,
    });

    // When a fresh process hydrates topic bindings on first access.
    vi.resetModules();
    const freshManager = await import("../../src/topic/manager.js");
    freshManager.getTopicBinding(-100, 7019);

    // Then the live scoped session heals its persisted topic binding.
    expect(mocked.bindings.get(createTopicBindingKey(-100, 7019))?.status).toBe("active");
  });
});
