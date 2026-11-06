import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import fs from "fs";
import os from "os";
import path from "path";
import { aggregateUsage, parseWindow, readUsage, startOfToday } from "../../src/quotas/usage.js";
import type { UsageRow } from "../../src/quotas/types.js";

const HOUR = 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

function row(overrides: Partial<UsageRow>): UsageRow {
  return {
    provider: "cliproxy",
    model: "claude-sonnet-5-5",
    directory: "/work/app",
    messages: 1,
    input: 0,
    output: 0,
    reasoning: 0,
    cacheRead: 0,
    cacheWrite: 0,
    quotaErrors: 0,
    lastQuotaAt: null,
    ...overrides,
  };
}

describe("parseWindow", () => {
  it("defaults to 24h when no argument is given", () => {
    expect(parseWindow()).toBe(24 * HOUR);
    expect(parseWindow("")).toBe(24 * HOUR);
  });

  it("parses minutes, hours and days", () => {
    expect(parseWindow("30m")).toBe(30 * 60 * 1000);
    expect(parseWindow("1h")).toBe(HOUR);
    expect(parseWindow("24h")).toBe(24 * HOUR);
    expect(parseWindow("7d")).toBe(7 * 24 * HOUR);
    expect(parseWindow(" 7D ")).toBe(7 * 24 * HOUR);
  });

  it.each(["0h", "-1h", "abc", "1w", "1.5h", "h", "10"])("rejects invalid window %s", (value) => {
    expect(() => parseWindow(value)).toThrow(/Invalid quota window/);
  });
});

describe("startOfToday", () => {
  it("uses midnight in the configured timezone rather than a rolling 24-hour window", () => {
    const now = new Date("2026-11-05T15:25:17.274Z").getTime();

    expect(startOfToday(now, "Europe/Berlin")).toBe(
      new Date("2026-11-04T23:00:00.000Z").getTime(),
    );
  });

  it("uses the correct midnight offset across a daylight-saving transition", () => {
    const now = new Date("2026-03-29T12:00:00.000Z").getTime();

    expect(startOfToday(now, "Europe/Berlin")).toBe(
      new Date("2026-03-28T23:00:00.000Z").getTime(),
    );
  });

  it("returns a 25-hour day across the autumn DST transition", () => {
    const now = new Date("2026-10-25T12:00:00.000Z").getTime();

    expect(startOfToday(now, "Europe/Berlin")).toBe(
      new Date("2026-10-24T22:00:00.000Z").getTime(),
    );
  });

  it("falls back to UTC for a missing or invalid timezone", () => {
    const now = new Date("2026-03-29T12:00:00.000Z").getTime();

    expect(startOfToday(now, undefined)).toBe(new Date("2026-03-29T00:00:00.000Z").getTime());
    expect(startOfToday(now, "Not/AZone")).toBe(new Date("2026-03-29T00:00:00.000Z").getTime());
  });
});

describe("aggregateUsage", () => {
  it("computes total as fresh input+output+reasoning and reports cache separately", () => {
    const result = aggregateUsage([
      row({ input: 2, output: 469, reasoning: 1, cacheRead: 130824, cacheWrite: 1820 }),
    ]);
    expect(result.totals.total).toBe(2 + 469 + 1);
    expect(result.totals.cacheRead).toBe(130824);
    expect(result.totals.cacheWrite).toBe(1820);
    expect(result.totals.messages).toBe(1);
  });

  it("sorts rows by total descending", () => {
    const result = aggregateUsage([
      row({ model: "small", input: 10 }),
      row({ model: "big", input: 1000 }),
      row({ model: "mid", output: 100 }),
    ]);
    expect(result.rows.map((r) => r.model)).toEqual(["big", "mid", "small"]);
  });

  it("groups by model and by project, both sorted by total", () => {
    const result = aggregateUsage([
      row({ provider: "a", model: "m1", directory: "/p/one", input: 100, quotaErrors: 2 }),
      row({ provider: "a", model: "m1", directory: "/p/two", input: 50 }),
      row({ provider: "b", model: "m2", directory: "/p/one", input: 300 }),
    ]);
    expect(result.byModel.map((m) => `${m.provider}/${m.model}:${m.total}`)).toEqual([
      "b/m2:300",
      "a/m1:150",
    ]);
    expect(result.byModel[1]?.quotaErrors).toBe(2);
    expect(result.byProject.map((p) => `${p.directory}:${p.total}`)).toEqual([
      "/p/one:400",
      "/p/two:50",
    ]);
  });

  it("returns zeroed totals for no rows", () => {
    const result = aggregateUsage([]);
    expect(result.totals.total).toBe(0);
    expect(result.byModel).toEqual([]);
    expect(result.byProject).toEqual([]);
  });
});

describe("readUsage", () => {
  let dir: string;
  let dbPath: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "quotas-usage-"));
    dbPath = path.join(dir, "opencode.db");
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE session_v2 (id TEXT PRIMARY KEY, directory TEXT NOT NULL);
      CREATE TABLE session_message (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL, type TEXT NOT NULL,
        seq INTEGER NOT NULL, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX session_message_time_created ON session_message(time_created);
      INSERT INTO session_v2 (id, directory) VALUES ('s1', '/work/app'), ('s2', '/work/other');
    `);
    const insert = db.prepare(
      "INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    const assistant = (tokens: object, error?: object) =>
      JSON.stringify({
        model: { id: "claude-sonnet-5-5", providerID: "cliproxy", variant: "default" },
        tokens,
        cost: 0,
        ...(error ? { error } : {}),
      });
    insert.run(
      "m1",
      "s1",
      "assistant",
      1,
      NOW - HOUR,
      NOW - HOUR,
      assistant({ input: 2, output: 469, reasoning: 0, cache: { read: 130824, write: 1820 } }),
    );
    insert.run(
      "m2",
      "s2",
      "assistant",
      2,
      NOW - 2 * HOUR,
      NOW - 2 * HOUR,
      assistant(
        { input: 10, output: 20, reasoning: 0, cache: { read: 0, write: 0 } },
        {
          type: "provider.quota",
          message: "All credentials for model gpt-5.6-terra are cooling down",
          status: 429,
        },
      ),
    );
    insert.run(
      "m3-old",
      "s1",
      "assistant",
      3,
      NOW - 48 * HOUR,
      NOW - 48 * HOUR,
      assistant({ input: 999999, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }),
    );
    insert.run("u1", "s1", "user", 4, NOW - HOUR, NOW - HOUR, JSON.stringify({ text: "hi" }));
    db.close();
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("aggregates assistant rows inside the window and joins project directories", () => {
    const report = readUsage(dbPath, NOW - 24 * HOUR, NOW);

    expect(report.since).toBe(NOW - 24 * HOUR);
    expect(report.until).toBe(NOW);
    expect(report.totals.messages).toBe(2);
    expect(report.totals.input).toBe(12);
    expect(report.totals.output).toBe(489);
    expect(report.totals.cacheRead).toBe(130824);
    expect(report.byProject.map((p) => p.directory)).toEqual(["/work/app", "/work/other"]);
  });

  it("excludes rows older than the window and non-assistant rows", () => {
    const report = readUsage(dbPath, NOW - 24 * HOUR, NOW);
    expect(report.totals.input).toBe(12);
    expect(report.totals.messages).toBe(2);
  });

  it("reports quota errors with last time and message per model", () => {
    const report = readUsage(dbPath, NOW - 24 * HOUR, NOW);

    expect(report.totals.quotaErrors).toBe(1);
    expect(report.quotaHits).toEqual([
      {
        provider: "cliproxy",
        model: "claude-sonnet-5-5",
        count: 1,
        lastAt: NOW - 2 * HOUR,
        lastMessage: "All credentials for model gpt-5.6-terra are cooling down",
      },
    ]);
  });

  it("opens the DB read-only and fails for a missing file", () => {
    expect(() => readUsage(path.join(dir, "missing.db"), 0, NOW)).toThrow();
    const report = readUsage(dbPath, 0, NOW);
    expect(report.totals.messages).toBe(3);
  });
});
