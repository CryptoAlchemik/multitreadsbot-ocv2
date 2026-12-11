import { beforeEach, describe, expect, it, vi } from "vitest";
import { recordTopicLedgerEvent, loadTopicLedgerSnapshot } from "../../src/settings/topic-ledger.js";
import { answerTopicWithoutSession } from "../../src/topic/unbound-gate.js";

vi.mock("../../src/settings/topic-ledger.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/topic-ledger.js")>();
  return { ...actual, recordTopicLedgerEvent: vi.fn(actual.recordTopicLedgerEvent) };
});

beforeEach(() => {
  loadTopicLedgerSnapshot([]);
});

describe("D-11 binding without an attached session", () => {
  it("stays silent when the ledger has no entry for the topic", async () => {
    const reply = vi.fn().mockResolvedValue(undefined);

    await answerTopicWithoutSession(-100, 42, reply);

    expect(reply).not.toHaveBeenCalled();
  });

  it("answers with the unbound hint when the ledger recorded an intentional unbind", async () => {
    recordTopicLedgerEvent({ event: "unbound", chatId: -100, threadId: 42, source: "runtime", reason: "end_command" });
    const reply = vi.fn().mockResolvedValue(undefined);

    await answerTopicWithoutSession(-100, 42, reply);

    expect(reply).toHaveBeenCalledTimes(1);
  });
});
