import { describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  last: undefined as undefined | Record<string, unknown>,
  restore: vi.fn(async (): Promise<string> => "restored"),
}));

vi.mock("../../src/settings/topic-ledger.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/topic-ledger.js")>();
  return { ...actual, getTopicLedgerLastEvent: vi.fn(() => mocked.last) };
});

vi.mock("../../src/topic/reconcile-startup.js", () => ({
  restoreLostTopicBinding: mocked.restore,
}));

import { decideUnboundTopic } from "../../src/topic/unbound-gate.js";

describe("decideUnboundTopic: the four ledger branches", () => {
  it("no ledger entry is silent and never tries to restore", async () => {
    mocked.last = undefined;
    expect(await decideUnboundTopic(-100, 7)).toBe("silent");
    expect(mocked.restore).not.toHaveBeenCalled();
  });

  it("an intentional unbound with a reason gets the generic reply", async () => {
    mocked.last = { event: "unbound", reason: "end_command", chatId: -100, threadId: 7 };
    expect(await decideUnboundTopic(-100, 7)).toBe("unbound");
    expect(mocked.restore).not.toHaveBeenCalled();
  });

  it("rebound_away with a destination gets the moved-away reply", async () => {
    mocked.last = { event: "unbound", reason: "rebound_away", chatId: -100, threadId: 7, movedToThreadId: 9 };
    expect(await decideUnboundTopic(-100, 7)).toBe("moved_away");
    expect(mocked.restore).not.toHaveBeenCalled();
  });

  it("a lost binding is restored when the session is alive", async () => {
    mocked.last = { event: "bound", chatId: -100, threadId: 7, sessionId: "ses_1", serverId: "default" };
    mocked.restore.mockResolvedValueOnce("restored");
    expect(await decideUnboundTopic(-100, 7)).toBe("restored");
    expect(mocked.restore).toHaveBeenCalledWith(-100, 7);
  });

  it("a lost binding that cannot be restored falls back to the generic reply", async () => {
    mocked.last = { event: "bound", chatId: -100, threadId: 7, sessionId: "ses_1", serverId: "default" };
    mocked.restore.mockResolvedValueOnce("lost");
    expect(await decideUnboundTopic(-100, 7)).toBe("unbound");
  });

  it("a topic that was only created keeps the generic reply as before", async () => {
    mocked.last = { event: "created", chatId: -100, threadId: 7 };
    expect(await decideUnboundTopic(-100, 7)).toBe("unbound");
  });

  it("D-06: unknown liveness neither restores nor says unbound", async () => {
    mocked.last = { event: "bound", chatId: -100, threadId: 7, sessionId: "ses_1", serverId: "default" };
    mocked.restore.mockResolvedValueOnce("unknown");
    expect(await decideUnboundTopic(-100, 7)).toBe("unavailable");
  });
});
