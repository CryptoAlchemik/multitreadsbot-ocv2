import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OFFLINE_QUEUE_MAX_PER_THREAD,
  OFFLINE_QUEUE_MAX_TEXT_BYTES,
  OFFLINE_QUEUE_MAX_TOTAL,
  OFFLINE_QUEUE_TTL_MS,
  OfflinePromptQueue,
  type OfflineQueueInput,
} from "../../src/topic/offline-queue.js";
import { logger } from "../../src/utils/logger.js";

let dir: string;
let file: string;
let clock: number;

function input(overrides: Partial<OfflineQueueInput> = {}): OfflineQueueInput {
  return {
    chatId: -100500,
    threadId: 42,
    messageId: 1,
    userId: 777,
    serverId: "default",
    text: "hello",
    ...overrides,
  };
}

async function fresh(): Promise<OfflinePromptQueue> {
  const queue = new OfflinePromptQueue(file, { now: () => clock });
  await queue.load();
  return queue;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "offline-queue-"));
  file = path.join(dir, "offline-prompt-queue.json");
  clock = 1_000_000;
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("offline prompt queue store", () => {
  it("persists a queued entry atomically with mode 0600", async () => {
    const queue = await fresh();
    expect((await queue.enqueue(input())).status).toBe("queued");
    await queue.flush();

    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(parsed.v).toBe(1);
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.entries[0]).toMatchObject({ chatId: -100500, threadId: 42, messageId: 1, status: "queued", text: "hello" });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it("restart: a new instance reads entries and resets asking/sending to queued", async () => {
    const queue = await fresh();
    await queue.enqueue(input({ messageId: 1 }));
    await queue.enqueue(input({ messageId: 2 }));
    await queue.enqueue(input({ messageId: 3, threadId: 43 }));
    const ask = queue.beginAsk(-100500, 42);
    expect(ask?.entries).toHaveLength(2);
    queue.beginAsk(-100500, 43);
    queue.claimAsk(queue.list().find((entry) => entry.threadId === 43)!.askId!);
    await queue.flush();
    const statuses = JSON.parse(fs.readFileSync(file, "utf8")).entries.map((entry: { status: string }) => entry.status);
    expect(statuses.sort()).toEqual(["asking", "asking", "sending"]);

    const reloaded = await fresh();
    expect(reloaded.list()).toHaveLength(3);
    expect(reloaded.list().every((entry) => entry.status === "queued" && entry.askId === undefined)).toBe(true);
  });

  it("limits: text exactly at L-24 bytes is stored, one byte more is refused", async () => {
    const queue = await fresh();
    expect((await queue.enqueue(input({ messageId: 1, text: "a".repeat(OFFLINE_QUEUE_MAX_TEXT_BYTES) }))).status).toBe("queued");
    expect((await queue.enqueue(input({ messageId: 2, text: "a".repeat(OFFLINE_QUEUE_MAX_TEXT_BYTES + 1) }))).status).toBe("too_long");
    // Multi-byte: 4096 four-byte characters = 16384 bytes is the limit.
    expect((await queue.enqueue(input({ messageId: 3, threadId: 9, text: "😀".repeat(4096) }))).status).toBe("queued");
    expect((await queue.enqueue(input({ messageId: 4, threadId: 9, text: "😀".repeat(4096) + "a" }))).status).toBe("too_long");
  });

  it("limits: the L-25th entry in a thread is stored, the next one is refused and the file is unchanged", async () => {
    const queue = await fresh();
    for (let index = 1; index <= OFFLINE_QUEUE_MAX_PER_THREAD; index += 1) {
      expect((await queue.enqueue(input({ messageId: index }))).status).toBe("queued");
    }
    await queue.flush();
    const before = fs.readFileSync(file, "utf8");
    expect((await queue.enqueue(input({ messageId: 999 }))).status).toBe("thread_full");
    await queue.flush();
    expect(fs.readFileSync(file, "utf8")).toBe(before);
  });

  it("limits: the L-26th entry overall is stored, the next one is refused", async () => {
    const queue = await fresh();
    for (let index = 0; index < OFFLINE_QUEUE_MAX_TOTAL; index += 1) {
      const threadId = 100 + Math.floor(index / OFFLINE_QUEUE_MAX_PER_THREAD);
      expect((await queue.enqueue(input({ messageId: index + 1, threadId }))).status).toBe("queued");
    }
    expect((await queue.enqueue(input({ messageId: 5000, threadId: 7 }))).status).toBe("queue_full");
    expect(queue.list()).toHaveLength(OFFLINE_QUEUE_MAX_TOTAL);
  });

  it("idempotency: the same chat:thread:message id is stored once", async () => {
    const queue = await fresh();
    expect((await queue.enqueue(input())).status).toBe("queued");
    expect((await queue.enqueue(input({ text: "redelivered" }))).status).toBe("duplicate");
    expect(queue.list()).toHaveLength(1);
    expect(queue.list()[0]?.text).toBe("hello");
  });

  it("claimAsk is synchronous and single-use: a second claim of the same ask returns null", async () => {
    const queue = await fresh();
    await queue.enqueue(input({ messageId: 1 }));
    const ask = queue.beginAsk(-100500, 42)!;
    expect(ask.askId).toMatch(/^[0-9a-f]{12}$/);
    expect(queue.claimAsk(ask.askId)).toHaveLength(1);
    expect(queue.claimAsk(ask.askId)).toBeNull();
    expect(queue.claimAsk("")).toBeNull();
  });

  it("ttl: entries older than L-27 are taken out once", async () => {
    const queue = await fresh();
    await queue.enqueue(input({ messageId: 1 }));
    clock += OFFLINE_QUEUE_TTL_MS + 1;
    await queue.enqueue(input({ messageId: 2 }));
    const expired = queue.takeExpired("default");
    expect(expired.map((entry) => entry.messageId)).toEqual([1]);
    expect(queue.takeExpired("default")).toEqual([]);
    expect(queue.list().map((entry) => entry.messageId)).toEqual([2]);
  });

  it("corrupt: a non-JSON file is renamed to .corrupt-<ts>, the queue starts empty and a WARN is logged", async () => {
    fs.writeFileSync(file, "{not json");
    const warn = vi.spyOn(logger, "warn");
    const queue = await fresh();
    expect(queue.list()).toEqual([]);
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.readdirSync(dir).some((name) => name.startsWith("offline-prompt-queue.json.corrupt-"))).toBe(true);
    expect(warn).toHaveBeenCalled();
  });

  it("corrupt: a malformed entry is skipped with a WARN, valid ones survive", async () => {
    fs.writeFileSync(
      file,
      JSON.stringify({ v: 1, entries: [{ id: "x" }, { ...input(), id: "ok", ts: clock, status: "queued", alerted: true }], generalAlerts: {} }),
    );
    const warn = vi.spyOn(logger, "warn");
    const queue = await fresh();
    expect(queue.list().map((entry) => entry.id)).toEqual(["ok"]);
    expect(warn).toHaveBeenCalled();
  });

  it("serializes concurrent writes: the last state wins on disk", async () => {
    const queue = await fresh();
    for (let index = 1; index <= 5; index += 1) {
      await queue.enqueue(input({ messageId: index }));
    }
    queue.remove([queue.list()[0]!.id]);
    await queue.flush();
    expect(JSON.parse(fs.readFileSync(file, "utf8")).entries).toHaveLength(4);
  });

  it("durable: a failed write is not acknowledged as queued and the entry is rolled back", async () => {
    // A directory that does not exist makes the temp-file write fail for real (no spies).
    const broken = new OfflinePromptQueue(path.join(dir, "missing-dir", "offline-prompt-queue.json"), { now: () => clock });
    await broken.load();
    const result = await broken.enqueue(input({ messageId: 1 }));
    expect(result.status).toBe("persist_failed");
    expect(broken.list()).toHaveLength(0);
  });

  it("durable: a successful enqueue is on disk before the promise resolves", async () => {
    const queue = await fresh();
    const result = await queue.enqueue(input({ messageId: 1 }));
    expect(result.status).toBe("queued");
    expect(JSON.parse(fs.readFileSync(file, "utf8")).entries).toHaveLength(1);
  });

  it("remembers the General alert per server across restarts", async () => {
    const queue = await fresh();
    expect(queue.isGeneralAlerted("default")).toBe(false);
    queue.markGeneralAlerted("default");
    await queue.flush();
    const reloaded = await fresh();
    expect(reloaded.isGeneralAlerted("default")).toBe(true);
    reloaded.clearGeneralAlert("default");
    expect(reloaded.isGeneralAlerted("default")).toBe(false);
  });
});
