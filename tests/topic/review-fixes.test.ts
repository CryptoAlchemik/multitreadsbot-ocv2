import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  appendTopicLedgerEntry,
  readTopicLedgerEntries,
  TOPIC_LEDGER_EVENT,
  type TopicLedgerEntry,
} from "../../src/settings/topic-ledger.js";
import { reconcileTopicBindings, type TopicBindingReconcileDeps } from "../../src/topic/ledger.js";

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "review-fixes-"));
  file = path.join(dir, "topic-ledger.jsonl");
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

const SESSION = "ses_e7e977083ffeNsepCvcveSqfwb";

function historicalEntry(): TopicLedgerEntry {
  return {
    v: 1,
    ts: 1,
    event: TOPIC_LEDGER_EVENT.HISTORICAL,
    chatId: -1003920337238,
    threadId: 755,
    serverId: "default",
    sessionId: SESSION,
    source: "settings.json.bak-old",
  } as TopicLedgerEntry;
}

function depsFor(isSessionAlive: TopicBindingReconcileDeps["isSessionAlive"]) {
  const restoreBinding = vi.fn();
  const deps: TopicBindingReconcileDeps = {
    getBinding: () => undefined,
    getScopedSessionId: () => ({ id: SESSION, serverId: "default" }),
    getSessionBindingKey: () => undefined,
    isSessionAlive,
    restoreBinding,
  };
  return { deps, restoreBinding };
}

// D-05: a backup-derived record must never restore a binding, even with a live session.
describe("D-05 historical records are never restorable", () => {
  it("the historical event type exists", () => {
    expect(TOPIC_LEDGER_EVENT.HISTORICAL).toBe("historical");
  });

  it("reconcile does not restore a historical entry whose session is alive", async () => {
    const { deps, restoreBinding } = depsFor(async () => true);

    const result = await reconcileTopicBindings([historicalEntry()], deps);

    expect(result.restored).toEqual([]);
    expect(restoreBinding).not.toHaveBeenCalled();
  });

  it("a backup-seeded historical record is written with event=historical", async () => {
    const { seedHistoricalTopicBindings } = await import("../../src/topic/reconcile-startup.js");
    await seedHistoricalTopicBindings(
      [{ chatId: -1003920337238, threadId: 755, serverId: "default", sessionId: SESSION, projectId: "p", status: "active" } as never],
      file,
      "settings.json.bak-old",
    );

    const entries = await readTopicLedgerEntries(file);
    expect(entries).toEqual([expect.objectContaining({ event: "historical", threadId: 755, source: "settings.json.bak-old" })]);
  });
});

// D-06: a server that cannot be reached is not evidence that the session is gone.
describe("D-06 unreachable server is unknown, not lost", () => {
  it("does not restore and does not mark lost when the liveness check is unknown", async () => {
    const { deps, restoreBinding } = depsFor(async () => "unknown");
    const entry = { ...historicalEntry(), event: TOPIC_LEDGER_EVENT.BOUND, source: "runtime" } as TopicLedgerEntry;

    const result = await reconcileTopicBindings([entry], deps);

    expect(result).toEqual({ restored: [], lost: [], unknown: ["-1003920337238:755"] });
    expect(restoreBinding).not.toHaveBeenCalled();
  });
});

// D-02 follow-up: the seed path must not depend on the ledger being writable first.
describe("D-04 snapshot loads even when seeding fails", () => {
  it("startup loads the snapshot after a failing seed", async () => {
    const { runTopicLedgerReconcileForTest } = await import("../../src/topic/reconcile-startup.js");
    const entries = [
      { v: 1, ts: 1, event: "unbound", chatId: -100, threadId: 9, source: "runtime", reason: "end_command" },
    ] as TopicLedgerEntry[];
    const { getTopicLedgerLastEvent } = await import("../../src/settings/topic-ledger.js");

    await runTopicLedgerReconcileForTest({
      seed: async () => {
        throw new Error("EACCES: simulated seed failure");
      },
      read: async () => entries,
    });

    expect(getTopicLedgerLastEvent(-100, 9)).toMatchObject({ event: "unbound", reason: "end_command" });
  });
});

// D-08: atomic write keeps mode and fsyncs the directory after rename.
describe("D-08 writeFileAtomically keeps mode and syncs the directory", () => {
  it("preserves the mode of an existing file", async () => {
    const { writeFileAtomically } = await import("../../src/settings/atomic-write.js");
    const target = path.join(dir, "settings.json");
    await fs.writeFile(target, "OLD", "utf8");
    await fs.chmod(target, 0o640);

    await writeFileAtomically(target, "NEW");

    expect((await fs.stat(target)).mode & 0o777).toBe(0o640);
  });

  it("fsyncs the directory after the rename", async () => {
    const { writeFileAtomically } = await import("../../src/settings/atomic-write.js");
    const target = path.join(dir, "settings.json");
    const calls: string[] = [];

    await writeFileAtomically(target, "NEW", {
      rename: async (from, to) => {
        calls.push("rename");
        await fs.rename(from, to);
      },
      syncDirectory: async () => {
        calls.push("syncDirectory");
      },
    });

    expect(calls).toEqual(["rename", "syncDirectory"]);
  });
});

void appendTopicLedgerEntry;
