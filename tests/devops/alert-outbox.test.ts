import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AlertOutboxConsumer, type AlertOutboxEvent } from "../../src/devops/alert-outbox.js";
import { logger } from "../../src/utils/logger.js";

const event: AlertOutboxEvent = {
  id: "0123456789abcdef0123456789abcdef",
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
    directory = await mkdtemp(path.join("/dev/shm", "alert-outbox-"));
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
