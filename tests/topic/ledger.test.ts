import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  appendTopicLedgerEntry,
  readTopicLedgerEntries,
  type TopicLedgerEntry,
  type TopicLedgerEntryInput,
} from "../../src/settings/topic-ledger.js";
import {
  reconcileTopicBindings,
  type TopicBindingReconcileDeps,
} from "../../src/topic/ledger.js";
import { logger } from "../../src/utils/logger.js";

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "ledger-test-"));
  file = path.join(dir, "topic-ledger.jsonl");
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

function boundInput(overrides: Partial<TopicLedgerEntryInput> = {}): TopicLedgerEntryInput {
  return {
    event: "bound",
    chatId: -1003920337238,
    threadId: 755,
    serverId: "default",
    sessionId: "ses_1",
    projectId: "project-1",
    projectWorktree: "/repo",
    source: "runtime",
    ...overrides,
  } as TopicLedgerEntryInput;
}

function entry(overrides: Partial<TopicLedgerEntry> = {}): TopicLedgerEntry {
  return {
    v: 1,
    ts: 1,
    ...boundInput(),
    ...overrides,
  } as TopicLedgerEntry;
}

describe("topic ledger file", () => {
  it("appends versioned JSON lines in order", async () => {
    await appendTopicLedgerEntry(boundInput(), file);
    await appendTopicLedgerEntry(boundInput({ event: "rebound", sessionId: "ses_2" }), file);
    await appendTopicLedgerEntry(boundInput({ event: "unbound", reason: "end_command" }), file);

    const entries = await readTopicLedgerEntries(file);

    expect(entries.map((item) => item.event)).toEqual(["bound", "rebound", "unbound"]);
    expect(entries.every((item) => item.v === 1 && typeof item.ts === "number")).toBe(true);
    expect(entries[2]?.reason).toBe("end_command");
    const lines = (await fs.readFile(file, "utf8")).trim().split("\n");
    expect(lines).toHaveLength(3);
  });

  it("rejects an unbound entry without a reason", async () => {
    await expect(appendTopicLedgerEntry(boundInput({ event: "unbound" }), file)).rejects.toThrow(/reason/);
  });

  it("skips a corrupt line with a WARN that names the line number", async () => {
    const warn = vi.spyOn(logger, "warn");
    const valid = JSON.stringify({ ...entry(), v: 1 });
    await fs.writeFile(file, `${valid}\n{not json\n${valid}\n`, "utf8");

    const entries = await readTopicLedgerEntries(file);

    expect(entries).toHaveLength(2);
    expect(warn.mock.calls.some((call) => String(call[0]).includes("line 2"))).toBe(true);
  });

  it("returns an empty list when the ledger does not exist", async () => {
    await expect(readTopicLedgerEntries(file)).resolves.toEqual([]);
  });
});

describe("reconcileTopicBindings", () => {
  function makeDeps(overrides: Partial<TopicBindingReconcileDeps> = {}): TopicBindingReconcileDeps {
    return {
      getBinding: vi.fn(() => undefined),
      getScopedSessionId: vi.fn(() => ({ id: "ses_1", serverId: "default" })),
      getSessionBindingKey: vi.fn(() => undefined),
      isSessionAlive: vi.fn(async () => true),
      restoreBinding: vi.fn(),
      ...overrides,
    };
  }

  it("does nothing when the binding is present in settings", async () => {
    const deps = makeDeps({ getBinding: vi.fn(() => ({ sessionId: "ses_1" })) });

    const result = await reconcileTopicBindings([entry()], deps);

    expect(result).toEqual({ restored: [], lost: [] });
    expect(deps.restoreBinding).not.toHaveBeenCalled();
  });

  it("does nothing when the last ledger event is an unbound with a reason", async () => {
    const deps = makeDeps();

    const result = await reconcileTopicBindings(
      [entry(), entry({ event: "unbound", reason: "end_command", ts: 2 })],
      deps,
    );

    expect(result).toEqual({ restored: [], lost: [] });
    expect(deps.restoreBinding).not.toHaveBeenCalled();
  });

  it("restores a lost binding when the same session is alive", async () => {
    const deps = makeDeps();

    const result = await reconcileTopicBindings([entry()], deps);

    expect(result.restored).toEqual(["-1003920337238:755"]);
    expect(result.lost).toEqual([]);
    expect(deps.restoreBinding).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "ses_1" }));
  });

  it("marks the binding as lost when the scoped session differs", async () => {
    const deps = makeDeps({ getScopedSessionId: vi.fn(() => ({ id: "ses_other", serverId: "default" })) });

    const result = await reconcileTopicBindings([entry()], deps);

    expect(result).toEqual({ restored: [], lost: ["-1003920337238:755"] });
    expect(deps.restoreBinding).not.toHaveBeenCalled();
  });

  it("does not restore a session that is already bound to another topic", async () => {
    const deps = makeDeps({ getSessionBindingKey: vi.fn(() => "-1003342910268:19638") });

    const result = await reconcileTopicBindings([entry()], deps);

    expect(result).toEqual({ restored: [], lost: ["-1003920337238:755"] });
    expect(deps.restoreBinding).not.toHaveBeenCalled();
  });

  it("marks the binding as lost when the session is not alive", async () => {
    const deps = makeDeps({ isSessionAlive: vi.fn(async () => false) });

    const result = await reconcileTopicBindings([entry()], deps);

    expect(result).toEqual({ restored: [], lost: ["-1003920337238:755"] });
    expect(deps.restoreBinding).not.toHaveBeenCalled();
  });

  it("does nothing for a topic key with no ledger entries", async () => {
    const deps = makeDeps();

    const result = await reconcileTopicBindings([], deps);

    expect(result).toEqual({ restored: [], lost: [] });
    expect(deps.getBinding).not.toHaveBeenCalled();
  });
});

describe("rebound_away is an intentional unbind", () => {
  it("does not restore a topic whose last event is unbound(rebound_away) even if the session matches", async () => {
    const deps = {
      getBinding: vi.fn(() => undefined),
      getScopedSessionId: vi.fn(() => ({ id: "ses_1", serverId: "default" })),
      getSessionBindingKey: vi.fn(() => undefined),
      isSessionAlive: vi.fn(async () => true),
      restoreBinding: vi.fn(),
    };

    const result = await reconcileTopicBindings(
      [
        entry({ ts: 1 }),
        entry({ event: "unbound", reason: "rebound_away", movedToChatId: -200, movedToThreadId: 22, ts: 2 }),
      ],
      deps,
    );

    expect(result).toEqual({ restored: [], lost: [] });
    expect(deps.restoreBinding).not.toHaveBeenCalled();
  });
});
