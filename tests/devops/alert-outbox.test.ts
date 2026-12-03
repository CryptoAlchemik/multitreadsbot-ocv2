import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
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
    if (directory) await rm(directory, { recursive: true, force: true });
    directory = "";
  });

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

    await consumer.tick();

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

  it("does not reuse a pre-existing cursor temp file", async () => {
    const { consumer, outboxPath, cursorPath } = await setup();
    await writeFile(outboxPath, `${JSON.stringify(event)}\n`);
    const temporaryPath = `${cursorPath}.${process.pid}.tmp`;
    await writeFile(temporaryPath, "unsafe", { mode: 0o666 });

    await expect(consumer.tick()).rejects.toMatchObject({ code: "EEXIST" });
    expect(await readFile(temporaryPath, "utf8")).toBe("unsafe");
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

    await expect(readFile(cursorPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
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
