import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => {
  const bindings = new Map<string, Record<string, unknown>>();

  return {
    bindings,
    findBySessionId: (sessionId: string) => {
      const matches = Array.from(bindings.values()).filter(
        (binding) => binding.sessionId === sessionId,
      );
      return matches.length === 1 ? matches[0] : undefined;
    },
  };
});

vi.mock("../../src/settings/manager.js", () => ({
  TOPIC_SESSION_STATUS: {
    ACTIVE: "active",
    CLOSED: "closed",
  },
  getDeliveryOrigin: vi.fn(() => undefined),
  clearTopicSessionBinding: vi.fn((key: string) => {
    mocked.bindings.delete(key);
  }),
  setTopicSessionBinding: vi.fn((key: string, data: Record<string, unknown>) => {
    mocked.bindings.set(key, data);
  }),
  findTopicSessionBindingByScopeKey: vi.fn((scopeKey: string) =>
    Array.from(mocked.bindings.values()).find((b) => b.scopeKey === scopeKey),
  ),
  findTopicSessionBindingBySessionId: vi.fn((sessionId: string) =>
    mocked.findBySessionId(sessionId),
  ),
  findTopicSessionBindingByServerAndSessionId: vi.fn((serverId: string, sessionId: string) =>
    Array.from(mocked.bindings.values()).find(
      (b) => b.serverId === serverId && b.sessionId === sessionId,
    ),
  ),
  getTopicSessionBinding: vi.fn((key: string) => mocked.bindings.get(key)),
  getTopicSessionBindings: vi.fn(() => Object.fromEntries(mocked.bindings.entries())),
  getTopicSessionBindingsByChat: vi.fn((chatId: number) =>
    Array.from(mocked.bindings.values()).filter((b) => b.chatId === chatId),
  ),
  getScopedSessions: vi.fn(() => ({})),
  getScopeForSession: vi.fn(() => null),
}));

import { summaryAggregator } from "../../src/summary/aggregator.js";
import {
  registerTopicSessionBinding,
  getSessionRouteTarget,
} from "../../src/topic/manager.js";
import { TOPIC_SESSION_STATUS } from "../../src/settings/manager.js";

describe("subagent live output routing", () => {
  const SERVER_ID = "staging";
  const ROOT_SESSION_ID = "root-session-1";
  const CHILD_SESSION_ID = "child-session-1";
  const CHAT_ID = 1001;
  const ROOT_THREAD_ID = 500;
  const CHILD_THREAD_ID = 600;

  beforeEach(() => {
    mocked.bindings.clear();
    summaryAggregator.clear();
  });

  it("routes child session output to the root topic when the child has no own topic binding", () => {
    // 1. Root session has a topic binding
    registerTopicSessionBinding({
      serverId: SERVER_ID,
      scopeKey: `${CHAT_ID}:${ROOT_THREAD_ID}`,
      chatId: CHAT_ID,
      threadId: ROOT_THREAD_ID,
      sessionId: ROOT_SESSION_ID,
      projectId: "proj-1",
      projectWorktree: "/repo",
      topicName: "Root Topic",
      status: TOPIC_SESSION_STATUS.ACTIVE,
    });

    // 2. Track child session under root in summaryAggregator
    summaryAggregator.setSession({ serverId: SERVER_ID, sessionId: ROOT_SESSION_ID });
    summaryAggregator.processEvent(
      {
        id: "child-created",
        created: Date.now(),
        type: "session.created",
        durable: { aggregateID: CHILD_SESSION_ID, seq: 1, version: 1 },
        data: { sessionID: CHILD_SESSION_ID, parentID: ROOT_SESSION_ID, title: "Child" },
      },
      { serverId: SERVER_ID },
    );

    // 3. Child has no own binding
    expect(getSessionRouteTarget(SERVER_ID, CHILD_SESSION_ID)).toBeNull();

    // 4. Root route resolves to root session route
    const rootRoute = summaryAggregator.getRootSessionRoute({
      serverId: SERVER_ID,
      sessionId: CHILD_SESSION_ID,
    });
    expect(rootRoute).toEqual({ serverId: SERVER_ID, sessionId: ROOT_SESSION_ID });

    // 5. Output target for child falls back to root topic
    const target =
      getSessionRouteTarget(SERVER_ID, CHILD_SESSION_ID) ??
      (rootRoute ? getSessionRouteTarget(rootRoute.serverId, rootRoute.sessionId) : null);

    expect(target).toEqual({
      chatId: CHAT_ID,
      threadId: ROOT_THREAD_ID,
      scopeKey: `${CHAT_ID}:${ROOT_THREAD_ID}`,
    });
  });

  it("routes child session output directly to its own bound topic when live topic view is opened", () => {
    // 1. Root session has a topic binding
    registerTopicSessionBinding({
      serverId: SERVER_ID,
      scopeKey: `${CHAT_ID}:${ROOT_THREAD_ID}`,
      chatId: CHAT_ID,
      threadId: ROOT_THREAD_ID,
      sessionId: ROOT_SESSION_ID,
      projectId: "proj-1",
      projectWorktree: "/repo",
      topicName: "Root Topic",
      status: TOPIC_SESSION_STATUS.ACTIVE,
    });

    // 2. Active child opens a live topic view, binding child session to CHILD_THREAD_ID
    registerTopicSessionBinding({
      serverId: SERVER_ID,
      scopeKey: `${CHAT_ID}:${CHILD_THREAD_ID}`,
      chatId: CHAT_ID,
      threadId: CHILD_THREAD_ID,
      sessionId: CHILD_SESSION_ID,
      projectId: "proj-1",
      projectWorktree: "/repo",
      topicName: "🤖 Child Worker",
      status: TOPIC_SESSION_STATUS.ACTIVE,
    });

    summaryAggregator.setSession({ serverId: SERVER_ID, sessionId: ROOT_SESSION_ID });
    summaryAggregator.processEvent(
      {
        id: "child-created-2",
        created: Date.now(),
        type: "session.created",
        durable: { aggregateID: CHILD_SESSION_ID, seq: 1, version: 1 },
        data: { sessionID: CHILD_SESSION_ID, parentID: ROOT_SESSION_ID, title: "Child" },
      },
      { serverId: SERVER_ID },
    );

    // 3. getSessionRouteTarget resolves directly to the child's own topic!
    const target = getSessionRouteTarget(SERVER_ID, CHILD_SESSION_ID);

    expect(target).toEqual({
      chatId: CHAT_ID,
      threadId: CHILD_THREAD_ID,
      scopeKey: `${CHAT_ID}:${CHILD_THREAD_ID}`,
    });
  });
});
