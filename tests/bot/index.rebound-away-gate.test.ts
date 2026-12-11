import { describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { t } from "../../src/i18n/index.js";
import { BOT_I18N_KEY } from "../../src/bot/constants.js";

const mocked = vi.hoisted(() => ({
  lastEvent: undefined as undefined | Record<string, unknown>,
}));

vi.mock("../../src/settings/topic-ledger.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/topic-ledger.js")>();
  return { ...actual, getTopicLedgerLastEvent: vi.fn(() => mocked.lastEvent) };
});

describe("gate answer for a topic that was moved away", () => {
  it("uses the moved-away text with the destination when the ledger says rebound_away", async () => {
    mocked.lastEvent = {
      event: "unbound",
      reason: "rebound_away",
      movedToChatId: -200,
      movedToThreadId: 22,
    };
    const { __testing } = await import("../../src/bot/index.js");

    expect(__testing.unboundReplyKeyFor(-100, 11)).toBe(BOT_I18N_KEY.TOPIC_MOVED_AWAY);
    expect(t(BOT_I18N_KEY.TOPIC_MOVED_AWAY, { threadId: 22 })).toContain("22");
  });

  it("keeps the generic topic.unbound text for a plain unbound", async () => {
    mocked.lastEvent = { event: "unbound", reason: "end_command" };
    const { __testing } = await import("../../src/bot/index.js");

    expect(__testing.unboundReplyKeyFor(-100, 11)).toBe(BOT_I18N_KEY.TOPIC_UNBOUND);
  });

  it("keeps the normal topic.unbound reply for the new topic", async () => {
    mocked.lastEvent = undefined;
    const { __testing } = await import("../../src/bot/index.js");

    expect(__testing.unboundReplyKeyFor(-200, 22)).toBe(BOT_I18N_KEY.TOPIC_UNBOUND);
  });
});
