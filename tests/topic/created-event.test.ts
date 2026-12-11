import { describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";

const mocked = vi.hoisted(() => ({ record: vi.fn() }));

vi.mock("../../src/settings/topic-ledger.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/topic-ledger.js")>();
  return { ...actual, recordTopicLedgerEvent: mocked.record };
});

describe("forum_topic_created ledger event", () => {
  it("records a created event for the new topic thread", async () => {
    const { __testing } = await import("../../src/bot/index.js");
    const ctx = {
      chat: { id: -100222, type: "supergroup", is_forum: true },
      message: { message_thread_id: 77, forum_topic_created: { name: "x" } },
    } as unknown as Context;

    __testing.recordForumTopicCreated(ctx);

    expect(mocked.record).toHaveBeenCalledWith(
      expect.objectContaining({ event: "created", chatId: -100222, threadId: 77, source: "telegram" }),
    );
  });
});
