import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const run = promisify(execFile);
const SCRIPT = path.resolve("scripts/seed-topic-ledger.mjs");

function binding(sessionId: string, threadId: number) {
  return {
    scopeKey: `-100:${threadId}`,
    chatId: -100,
    threadId,
    serverId: "default",
    sessionId,
    projectId: "p",
    status: "active",
    createdAt: 1,
    updatedAt: 1,
  };
}

async function makeConfigDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "seed-ledger-"));
  // Current settings: topic 7 is bound. Backup only: topic 755 was bound before.
  const current = { settingsVersion: 2, groups: { "-100": { topics: { "7": { binding: binding("ses_now", 7) } } } } };
  const backup = {
    settingsVersion: 2,
    groups: { "-100": { topics: { "755": { binding: binding("ses_old", 755) } } } },
  };
  await fs.writeFile(path.join(dir, "settings.json"), JSON.stringify(current));
  await fs.writeFile(path.join(dir, "settings.json.bak-old"), JSON.stringify(backup));
  return dir;
}

async function readLedger(dir: string): Promise<Array<Record<string, unknown>>> {
  const content = await fs.readFile(path.join(dir, "topic-ledger.jsonl"), "utf8");
  return content.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("scripts/seed-topic-ledger.mjs", () => {
  it("dry-run by default: prints the plan and writes nothing", async () => {
    const dir = await makeConfigDir();
    const { stdout } = await run("node", [SCRIPT, "--dir", dir]);
    expect(stdout).toContain("dry-run");
    await expect(fs.access(path.join(dir, "topic-ledger.jsonl"))).rejects.toThrow();
  });

  it("--apply journals current bindings as migrated with source=settings.json", async () => {
    const dir = await makeConfigDir();
    await run("node", [SCRIPT, "--dir", dir, "--apply"]);
    const entries = await readLedger(dir);
    expect(entries).toContainEqual(
      expect.objectContaining({ v: 1, event: "migrated", chatId: -100, threadId: 7, sessionId: "ses_now", source: "settings.json" }),
    );
  });

  it("--apply journals a backup-only binding as historical with its file name, never as restorable", async () => {
    const dir = await makeConfigDir();
    await run("node", [SCRIPT, "--dir", dir, "--apply"]);
    const entries = await readLedger(dir);
    expect(entries).toContainEqual(
      expect.objectContaining({ event: "historical", threadId: 755, sessionId: "ses_old", source: "settings.json.bak-old" }),
    );
    expect(entries.some((entry) => entry.event === "migrated" && entry.threadId === 755)).toBe(false);
    expect(entries.filter((entry) => entry.threadId === 7)).toHaveLength(1);
  });

  it("refuses to --apply over an existing ledger", async () => {
    const dir = await makeConfigDir();
    await run("node", [SCRIPT, "--dir", dir, "--apply"]);
    await expect(run("node", [SCRIPT, "--dir", dir, "--apply"])).rejects.toThrow();
  });
});
