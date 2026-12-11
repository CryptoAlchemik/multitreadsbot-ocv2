import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  recordTopicLedgerEvent: vi.fn(),
  bindings: new Map<string, Record<string, unknown>>(),
}));

vi.mock("../../src/settings/topic-ledger.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/topic-ledger.js")>();
  return { ...actual, recordTopicLedgerEvent: mocked.recordTopicLedgerEvent };
});

vi.mock("../../src/settings/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/manager.js")>();
  return {
    ...actual,
    clearTopicSessionBinding: vi.fn((bindingKey: string) => {
      mocked.bindings.delete(bindingKey);
    }),
    setTopicSessionBinding: vi.fn((bindingKey: string, binding: Record<string, unknown>) => {
      mocked.bindings.set(bindingKey, binding);
      mocked.recordTopicLedgerEvent({
        event: "bound",
        chatId: binding.chatId,
        threadId: binding.threadId,
        sessionId: binding.sessionId,
        source: "runtime",
      });
    }),
    getTopicSessionBinding: vi.fn((bindingKey: string) => mocked.bindings.get(bindingKey)),
    findTopicSessionBindingByServerAndSessionId: vi.fn((serverId: string, sessionId: string) =>
      Array.from(mocked.bindings.values()).find(
        (binding) => binding.serverId === serverId && binding.sessionId === sessionId,
      ),
    ),
    getScopedSessions: vi.fn(() => ({})),
    getCurrentProject: vi.fn(() => ({ id: "p1", worktree: "/repo" })),
  };
});

describe("rebound_away ledger events", () => {
  beforeEach(() => {
    mocked.bindings.clear();
    mocked.recordTopicLedgerEvent.mockClear();
  });

  it("writes unbound(rebound_away) for the old topic and bound for the new one", async () => {
    const { registerTopicSessionBinding, createTopicBindingKey } = await import("../../src/topic/manager.js");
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

    expect(mocked.recordTopicLedgerEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "unbound",
        chatId: -100,
        threadId: 11,
        sessionId: "ses-1",
        reason: "rebound_away",
        movedToChatId: -200,
        movedToThreadId: 22,
      }),
    );
    expect(mocked.recordTopicLedgerEvent).toHaveBeenCalledWith(
      expect.objectContaining({ event: "bound", chatId: -200, threadId: 22, sessionId: "ses-1" }),
    );
    expect(mocked.recordTopicLedgerEvent.mock.calls.map((call) => call[0].event)).toEqual([
      "unbound",
      "bound",
    ]);
  });
});
