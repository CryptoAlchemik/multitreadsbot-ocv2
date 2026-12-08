import fs, { appendFile, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AlertOutboxConsumer, type AlertOutboxEvent } from "../../src/devops/alert-outbox.js";
import { logger } from "../../src/utils/logger.js";

const event: AlertOutboxEvent = {
  id: "0123456789abcdef".repeat(4),
  created_at: "2026-12-01T00:00:00Z",
  host: "host-<one>",
  kind: "watchdog",
  action: "publish",
  pid: 42,
  error_class: "gh_issue_create_failed",
  message: "exit code 1",
};

describe("AlertOutboxConsumer", () => {
  let directory = "";

  afterEach(async () => {
    vi.restoreAllMocks();
    if (directory) await rm(directory, { recursive: true, force: true });
    directory = "";
  });

  async function readCursorFile(cursorPath: string): Promise<Record<string, unknown>> {
    return JSON.parse(await readFile(cursorPath, "utf8")) as Record<string, unknown>;
  }

  async function setup(): Promise<{
    readonly consumer: AlertOutboxConsumer;
    readonly outboxPath: string;
    readonly sendAlert: ReturnType<typeof vi.fn>;
    readonly cursorPath: string;
  }> {
    directory = await mkdtemp(path.join(os.tmpdir(), "alert-outbox-"));
    const outboxPath = path.join(directory, "outbox.jsonl");
    const cursorPath = path.join(directory, "cursor.json");
    const sendAlert = vi.fn(async (_html: string): Promise<void> => {});
    await writeFile(cursorPath, JSON.stringify({ offset: 0, deliveredIds: [] }), { mode: 0o600 });
    return {
      consumer: new AlertOutboxConsumer({ sendAlert }, { outboxPath, cursorPath }),
      outboxPath,
      sendAlert,
      cursorPath,
    };
  }

  it("sends a valid event once and does not resend it on a second tick", async () => {
    const { consumer, outboxPath, sendAlert, cursorPath } = await setup();
    await writeFile(outboxPath, `${JSON.stringify(event)}\n`);

    await consumer.tick();
    await consumer.tick();

    expect(sendAlert).toHaveBeenCalledTimes(1);
    expect((await stat(cursorPath)).mode & 0o777).toBe(0o600);
  });

  it("caps persisted delivered ids at 200", async () => {
    const { consumer, outboxPath, cursorPath } = await setup();
    const events = Array.from({ length: 201 }, (_, index) => ({
      ...event,
      id: index.toString(16).padStart(64, "0"),
    }));
    await writeFile(outboxPath, `${events.map((item) => JSON.stringify(item)).join("\n")}\n`);

    for (let tick = 0; tick < 21; tick += 1) await consumer.tick();

    const cursor: unknown = JSON.parse(await readFile(cursorPath, "utf8"));
    const deliveredIds = typeof cursor === "object" && cursor !== null ? Reflect.get(cursor, "deliveredIds") : undefined;
    expect(deliveredIds).toHaveLength(200);
    expect(deliveredIds).not.toContain(events[0]?.id);
    expect(deliveredIds).toContain(events[1]?.id);
    expect(deliveredIds).toContain(events[200]?.id);
  });

  it.each([
    "0".repeat(32),
    "0".repeat(63),
    "A".repeat(64),
    `${"0".repeat(63)}g`,
  ])("rejects an event id that is not 64 lowercase hex characters: %s", async (id) => {
    const { consumer, outboxPath, sendAlert } = await setup();
    await writeFile(outboxPath, `${JSON.stringify({ ...event, id })}\n`);

    await consumer.tick();

    expect(sendAlert).not.toHaveBeenCalled();
  });

  it.each([1, 4_194_304])("accepts pid at the bounds of the range: %s", async (pid) => {
    const { consumer, outboxPath, sendAlert } = await setup();
    await writeFile(outboxPath, `${JSON.stringify({ ...event, pid })}\n`);

    await consumer.tick();

    expect(sendAlert).toHaveBeenCalledTimes(1);
  });

  it.each(["2026-12-01T00:00:00Z", "2026-12-01T00:00:00.123Z"])("accepts strict RFC 3339 UTC timestamp: %s", async (created_at) => {
    const { consumer, outboxPath, sendAlert } = await setup();
    await writeFile(outboxPath, `${JSON.stringify({ ...event, created_at })}\n`);

    await consumer.tick();

    expect(sendAlert).toHaveBeenCalledTimes(1);
  });

  it("accepts a watchdog_finding error_class", async () => {
    const { consumer, outboxPath, sendAlert } = await setup();
    await writeFile(outboxPath, `${JSON.stringify({ ...event, error_class: "watchdog_finding" })}\n`);

    await consumer.tick();

    expect(sendAlert).toHaveBeenCalledTimes(1);
  });

  it("ignores a stale cursor temp file left by a crashed process", async () => {
    const { consumer, outboxPath, cursorPath } = await setup();
    await writeFile(outboxPath, `${JSON.stringify(event)}\n`);
    const temporaryPath = `${cursorPath}.${process.pid}.tmp`;
    await writeFile(temporaryPath, "stale", { mode: 0o666 });

    await expect(consumer.tick()).resolves.toBeUndefined();
    expect((await readCursorFile(cursorPath)).offset).toBe((await stat(outboxPath)).size);
  });

  it("syncs the cursor temp file before renaming it into place", async () => {
    const { consumer, outboxPath } = await setup();
    await writeFile(outboxPath, `${JSON.stringify(event)}\n`);
    const order: string[] = [];
    const originalOpen = fs.open.bind(fs);
    const originalRename = fs.rename.bind(fs);
    vi.spyOn(fs, "open").mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      const handle = await originalOpen(...args);
      const originalSync = handle.sync.bind(handle);
      handle.sync = async () => {
        order.push("sync");
        await originalSync();
      };
      return handle;
    });
    vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
      order.push("rename");
      await originalRename(from, to);
    });

    await consumer.tick();

    expect(order).toEqual(["sync", "rename"]);
  });

  it("keeps byte offsets intact when a line contains invalid UTF-8", async () => {
    const { consumer, outboxPath, sendAlert, cursorPath } = await setup();
    const invalidLine = Buffer.from([0x62, 0x61, 0x64, 0xff, 0x0a]);
    const validLine = Buffer.from(`${JSON.stringify(event)}\n`);
    await writeFile(outboxPath, Buffer.concat([invalidLine, validLine]));

    await consumer.tick();

    expect(sendAlert).toHaveBeenCalledTimes(1);
    expect((await readCursorFile(cursorPath)).offset).toBe(invalidLine.length + validLine.length);
  });

  it("initializes a missing cursor at end of file without delivering existing rows", async () => {
    const { consumer, outboxPath, sendAlert, cursorPath } = await setup();
    await rm(cursorPath);
    await writeFile(outboxPath, `${JSON.stringify(event)}\n`);
    const warning = vi.spyOn(logger, "warn");

    await consumer.tick();

    expect(sendAlert).not.toHaveBeenCalled();
    expect((await readCursorFile(cursorPath)).offset).toBe((await stat(outboxPath)).size);
    expect(warning).toHaveBeenCalledTimes(1);
  });

  it("delivers rows appended after a missing cursor was initialized", async () => {
    const { consumer, outboxPath, sendAlert, cursorPath } = await setup();
    await rm(cursorPath);
    await writeFile(outboxPath, `${JSON.stringify(event)}\n`);
    await consumer.tick();

    await appendFile(outboxPath, `${JSON.stringify({ ...event, id: "f".repeat(64) })}\n`);
    await consumer.tick();

    expect(sendAlert).toHaveBeenCalledTimes(1);
  });

  it("does not replay history when the cursor offset is past the end of the outbox", async () => {
    const { consumer, outboxPath, sendAlert, cursorPath } = await setup();
    await writeFile(outboxPath, `${JSON.stringify(event)}\n`);
    await writeFile(cursorPath, JSON.stringify({ offset: 10_000, deliveredIds: [] }), { mode: 0o600 });
    const warning = vi.spyOn(logger, "warn");

    await consumer.tick();

    expect(sendAlert).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalled();
    expect((await readCursorFile(cursorPath)).offset).toBe((await stat(outboxPath)).size);
  });

  it("moves a corrupt cursor aside, treats it as missing, and delivers only later rows", async () => {
    const { consumer, outboxPath, sendAlert, cursorPath } = await setup();
    await writeFile(outboxPath, `${JSON.stringify(event)}\n`);
    await writeFile(cursorPath, "{not json");
    const warning = vi.spyOn(logger, "warn");

    await consumer.tick();

    expect(await readFile(`${cursorPath}.corrupt`, "utf8")).toBe("{not json");
    expect(warning).toHaveBeenCalled();
    expect(sendAlert).not.toHaveBeenCalled();
    await appendFile(outboxPath, `${JSON.stringify({ ...event, id: "f".repeat(64) })}\n`);
    await consumer.tick();
    expect(sendAlert).toHaveBeenCalledTimes(1);
  });

  it("delivers every pending alert in one tick", async () => {
    const { consumer, outboxPath, sendAlert } = await setup();
    const events = Array.from({ length: 12 }, (_, index) => ({
      ...event,
      id: index.toString(16).padStart(64, "0"),
    }));
    await writeFile(outboxPath, `${events.map((item) => JSON.stringify(item)).join("\n")}\n`);

    await consumer.tick();
    expect(sendAlert).toHaveBeenCalledTimes(12);
  });

  it("stops on a failed send and retries the same row on the next tick", async () => {
    const { consumer, outboxPath, sendAlert } = await setup();
    const events = Array.from({ length: 3 }, (_, index) => ({
      ...event,
      id: index.toString(16).padStart(64, "0"),
    }));
    await writeFile(outboxPath, `${events.map((item) => JSON.stringify(item)).join("\n")}\n`);
    sendAlert.mockRejectedValueOnce(new Error("Too Many Requests"));

    await expect(consumer.tick()).rejects.toThrow("Too Many Requests");
    await consumer.tick();

    expect(sendAlert).toHaveBeenCalledTimes(4);
    expect(sendAlert.mock.calls[1]?.[0]).toBe(sendAlert.mock.calls[0]?.[0]);
  });

  it("renders a hyphen placeholder when pid is null", async () => {
    const { consumer, outboxPath, sendAlert } = await setup();
    await writeFile(outboxPath, `${JSON.stringify({ ...event, pid: null })}\n`);

    await consumer.tick();

    const message = sendAlert.mock.calls[0]?.[0] ?? "";
    expect(message).toContain("<code>-</code>");
    expect(message).not.toContain("—");
  });

  it.each([
    "2026-12-01 00:00:00Z",
    "2026-12-01T00:00Z",
    "2026-02-30T00:00:00Z",
    "2026-12-01T00:00:00",
    "2026-12-01T00:00:00+00:00junk",
    "2026-12-01T00:00:00+00:00",
    "2026-12-01T00:00:00.Z",
  ])("rejects a non-strict ISO 8601 timestamp: %s", async (created_at) => {
    const { consumer, outboxPath, sendAlert } = await setup();
    await writeFile(outboxPath, `${JSON.stringify({ ...event, created_at })}\n`);

    await consumer.tick();

    expect(sendAlert).not.toHaveBeenCalled();
  });

  it.each([0, -1, 4_194_305, 1.5])("rejects pid outside the bounded positive integer range: %s", async (pid) => {
    const { consumer, outboxPath, sendAlert } = await setup();
    await writeFile(outboxPath, `${JSON.stringify({ ...event, pid })}\n`);

    await consumer.tick();

    expect(sendAlert).not.toHaveBeenCalled();
  });

  it("ignores a trailing partial line until its newline arrives", async () => {
    const { consumer, outboxPath, sendAlert } = await setup();
    await writeFile(outboxPath, JSON.stringify(event));

    await consumer.tick();
    expect(sendAlert).not.toHaveBeenCalled();
    await writeFile(outboxPath, `${JSON.stringify(event)}\n`);
    await consumer.tick();
    expect(sendAlert).toHaveBeenCalledTimes(1);
  });

  it("skips invalid JSON and continues to later events", async () => {
    const { consumer, outboxPath, sendAlert } = await setup();
    await writeFile(outboxPath, `not json\n${JSON.stringify(event)}\n`);
    const warning = vi.spyOn(logger, "warn");

    await consumer.tick();

    expect(sendAlert).toHaveBeenCalledTimes(1);
    expect(warning).toHaveBeenCalled();
    warning.mockRestore();
  });

  it.each([
    { ...event, extra: true },
    (({ message: _message, ...rest }) => rest)(event),
  ])("rejects an event with an invalid key set", async (invalid) => {
    const { consumer, outboxPath, sendAlert } = await setup();
    await writeFile(outboxPath, `${JSON.stringify(invalid)}\n${JSON.stringify(event)}\n`);

    await consumer.tick();

    expect(sendAlert).toHaveBeenCalledTimes(1);
  });

  it("rejects messages longer than the schema limit", async () => {
    const { consumer, outboxPath, sendAlert } = await setup();
    await writeFile(outboxPath, `${JSON.stringify({ ...event, message: "x".repeat(201) })}\n`);

    await consumer.tick();

    expect(sendAlert).not.toHaveBeenCalled();
  });

  it("rejects hosts, kinds, actions, and messages over their schema limits", async () => {
    const { consumer, outboxPath, sendAlert } = await setup();
    const invalidEvents = [
      { ...event, host: "h".repeat(65) },
      { ...event, kind: "k".repeat(65) },
      { ...event, action: "a".repeat(65) },
      { ...event, message: "m".repeat(201) },
    ];
    await writeFile(outboxPath, `${invalidEvents.map((item) => JSON.stringify(item)).join("\n")}\n`);

    await consumer.tick();

    expect(sendAlert).not.toHaveBeenCalled();
  });

  it("does not persist offset or id when sendAlert fails", async () => {
    const { consumer, outboxPath, sendAlert, cursorPath } = await setup();
    sendAlert.mockRejectedValueOnce(new Error("send failed"));
    await writeFile(outboxPath, `${JSON.stringify(event)}\n`);

    await expect(consumer.tick()).rejects.toThrow("send failed");

    expect((await readCursorFile(cursorPath)).offset).toBe(0);
    sendAlert.mockResolvedValueOnce();
    await consumer.tick();
    expect(sendAlert).toHaveBeenCalledTimes(2);
  });

  it("treats a missing outbox file as a no-op", async () => {
    const { consumer, sendAlert } = await setup();
    await expect(consumer.tick()).resolves.toBeUndefined();
    expect(sendAlert).not.toHaveBeenCalled();
  });

  it("renders only escaped metadata and omits issue body text", async () => {
    const { consumer, outboxPath, sendAlert } = await setup();
    await writeFile(outboxPath, `${JSON.stringify({ ...event, message: "failure <details>" })}\n`);

    await consumer.tick();

    const message = sendAlert.mock.calls[0]?.[0] ?? "";
    expect(message).toContain("host-&lt;one&gt;");
    expect(message).toContain("failure &lt;details&gt;");
    expect(message).not.toContain("issue body");
  });
});
