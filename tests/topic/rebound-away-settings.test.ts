import fs from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { getSettingsFilePath, loadSettings } from "../../src/settings/manager.js";
import * as topicLedger from "../../src/settings/topic-ledger.js";

describe("rebound_away through the real settings layer", () => {
  it("records exactly one unbound for the old topic, with the destination", async () => {
    await fs.rm(getSettingsFilePath(), { force: true });
    await loadSettings();
    const record = vi.spyOn(topicLedger, "recordTopicLedgerEvent").mockImplementation(() => undefined);
    const { registerTopicSessionBinding } = await import("../../src/topic/manager.js");

    registerTopicSessionBinding({
      serverId: "server-a",
      scopeKey: "-100:11",
      chatId: -100,
      threadId: 11,
      sessionId: "ses-1",
      projectId: "p1",
      status: "active",
    });
    record.mockClear();

    registerTopicSessionBinding({
      serverId: "server-a",
      scopeKey: "-200:22",
      chatId: -200,
      threadId: 22,
      sessionId: "ses-1",
      projectId: "p2",
      status: "active",
    });

    const oldTopicEvents = record.mock.calls
      .map((call) => call[0])
      .filter((event) => event.chatId === -100);
    expect(oldTopicEvents).toHaveLength(1);
    expect(oldTopicEvents[0]).toMatchObject({
      event: "unbound",
      reason: "rebound_away",
      movedToChatId: -200,
      movedToThreadId: 22,
    });
  });
});
