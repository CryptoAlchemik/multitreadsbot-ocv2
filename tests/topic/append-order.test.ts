import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  flushTopicLedgerWrites,
  getTopicLedgerFilePath,
  readTopicLedgerEntries,
  recordTopicLedgerEvent,
} from "../../src/settings/topic-ledger.js";

let dir = "";
let previousHome: string | undefined;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "append-order-"));
  previousHome = process.env.OPENCODE_TELEGRAM_HOME;
  process.env.OPENCODE_TELEGRAM_HOME = dir;
});

afterEach(async () => {
  process.env.OPENCODE_TELEGRAM_HOME = previousHome;
  await fs.rm(dir, { recursive: true, force: true });
});

// D-03: the gate reads the in-memory last event, so the file must keep the same order
// as recordTopicLedgerEvent calls. Otherwise a restart would load a stale last event.
describe("D-03 append order through recordTopicLedgerEvent", () => {
  it("events recorded back to back are written in call order", async () => {
    recordTopicLedgerEvent({ event: "bound", chatId: -100, threadId: 1, source: "runtime" });
    recordTopicLedgerEvent({ event: "unbound", chatId: -100, threadId: 1, source: "runtime", reason: "end_command" });
    recordTopicLedgerEvent({ event: "bound", chatId: -100, threadId: 1, source: "runtime" });
    await flushTopicLedgerWrites();

    const entries = await readTopicLedgerEntries(getTopicLedgerFilePath());
    expect(entries.map((entry) => entry.event)).toEqual(["bound", "unbound", "bound"]);
  });
});
