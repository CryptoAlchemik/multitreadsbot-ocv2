import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({ dir: "" }));

vi.mock("../../src/runtime/paths.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/runtime/paths.js")>();
  return {
    ...actual,
    getRuntimePaths: () => ({ ...actual.getRuntimePaths(), settingsFilePath: path.join(mocked.dir, "settings.json") }),
  };
});

import { flushTopicLedgerWrites, readTopicLedgerEntries } from "../../src/settings/topic-ledger.js";
import { logger } from "../../src/utils/logger.js";
import { loadSettings, getTopicSessionBinding } from "../../src/settings/manager.js";

beforeEach(async () => {
  mocked.dir = await fs.mkdtemp(path.join(os.tmpdir(), "sanitize-drop-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(mocked.dir, { recursive: true, force: true });
});

describe("sanitizeTopicSessionBinding drop", () => {
  it("logs a WARN and records unbound(sanitize_drop) when a stored binding is invalid", async () => {
    const warn = vi.spyOn(logger, "warn");
    // Invalid: scopeKey does not match chatId/threadId, so sanitize drops it.
    const settings = {
      settingsVersion: 2,
      global: {},
      groups: {
        "-100": {
          topics: {
            "7": {
              binding: {
                scopeKey: "-999:1",
                chatId: -100,
                threadId: 7,
                sessionId: "ses_bad",
                projectId: "p",
                status: "active",
                createdAt: 1,
                updatedAt: 1,
              },
            },
          },
        },
      },
    };
    await fs.writeFile(path.join(mocked.dir, "settings.json"), JSON.stringify(settings), "utf8");

    await loadSettings();

    expect(getTopicSessionBinding("-100:7")).toBeUndefined();
    expect(warn.mock.calls.some((call) => String(call[0]).includes("sanitize"))).toBe(true);
    await flushTopicLedgerWrites();
    const entries = await readTopicLedgerEntries(path.join(mocked.dir, "topic-ledger.jsonl"));
    expect(entries).toContainEqual(expect.objectContaining({ event: "unbound", reason: "sanitize_drop", chatId: -100, threadId: 7, sessionId: "ses_bad" }));
  });
});
