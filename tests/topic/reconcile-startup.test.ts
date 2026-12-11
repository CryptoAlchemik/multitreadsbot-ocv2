import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  dir: "",
  restoreCalls: [] as unknown[],
  setBinding: vi.fn(),
}));

vi.mock("../../src/settings/topic-ledger.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/topic-ledger.js")>();
  return { ...actual, getTopicLedgerFilePath: () => path.join(mocked.dir, "topic-ledger.jsonl") };
});

import { appendTopicLedgerEntry, readTopicLedgerEntries } from "../../src/settings/topic-ledger.js";
import { seedMissingTopicBindings } from "../../src/topic/reconcile-startup.js";

beforeEach(async () => {
  mocked.dir = await fs.mkdtemp(path.join(os.tmpdir(), "reconcile-startup-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(mocked.dir, { recursive: true, force: true });
});

describe("automatic seed when the ledger is missing", () => {
  it("writes migrated events with source=settings for every existing binding", async () => {
    await seedMissingTopicBindings({
      listBindings: () => [
        { chatId: -1003920337238, threadId: 755, serverId: "default", sessionId: "ses_1", projectId: "p", projectWorktree: "/w", status: "active" },
      ],
    });

    const entries = await readTopicLedgerEntries(path.join(mocked.dir, "topic-ledger.jsonl"));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ event: "migrated", source: "settings", chatId: -1003920337238, threadId: 755, sessionId: "ses_1" });
  });

  it("journals only topics that have no ledger entry yet, leaving existing entries alone", async () => {
    const file = path.join(mocked.dir, "topic-ledger.jsonl");
    await appendTopicLedgerEntry({ event: "created", chatId: -100, threadId: 755, source: "runtime" }, file);
    const bindings = [
      { chatId: -100, threadId: 755, serverId: "default", sessionId: "ses_755", projectId: "p", status: "active" },
      { chatId: -100, threadId: 7, serverId: "default", sessionId: "ses_7", projectId: "p", status: "active" },
    ];

    const journaled = await seedMissingTopicBindings({ listBindings: () => bindings }, file);

    expect(journaled).toBe(1);
    const entries = await readTopicLedgerEntries(file);
    expect(entries).toHaveLength(2);
    expect(entries[1]).toMatchObject({ event: "migrated", threadId: 7, source: "settings" });
  });
});
