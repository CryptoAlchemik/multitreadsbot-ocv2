import { describe, expect, it } from "vitest";
import {
  filterSessionsByPeriod,
  parseSessionPeriod,
  SESSION_PERIODS,
  type SessionPeriod,
  type SessionPeriodCandidate,
} from "../../src/session/periods.js";

function makeSession(
  id: string,
  updatedAgoMs: number,
  options: {
    archived?: number;
    metadataArchived?: number;
    parentID?: string;
    directory?: string;
    title?: string;
  } = {},
  now = 1_000_000_000,
): SessionPeriodCandidate {
  const updated = now - updatedAgoMs;
  return {
    id,
    title: options.title ?? `Title ${id}`,
    parentID: options.parentID,
    location: { directory: options.directory ?? "/repo" },
    time: {
      created: updated - 1000,
      updated,
      ...(options.archived !== undefined ? { archived: options.archived } : {}),
    },
    metadata: options.metadataArchived !== undefined ? { archived: options.metadataArchived } : undefined,
  };
}

describe("session/periods", () => {
  const NOW = 2_000_000_000;
  const ONE_HOUR_MS = 60 * 60 * 1000;
  const THREE_HOURS_MS = 3 * ONE_HOUR_MS;
  const TWENTY_FOUR_HOURS_MS = 24 * ONE_HOUR_MS;

  describe("parseSessionPeriod", () => {
    it("parses valid periods", () => {
      expect(parseSessionPeriod("now")).toBe("now");
      expect(parseSessionPeriod("1h")).toBe("1h");
      expect(parseSessionPeriod("3h")).toBe("3h");
      expect(parseSessionPeriod("24h")).toBe("24h");
      expect(parseSessionPeriod(" 1H ")).toBe("1h");
    });

    it("returns null for invalid period strings", () => {
      expect(parseSessionPeriod("7d")).toBeNull();
      expect(parseSessionPeriod("")).toBeNull();
      expect(parseSessionPeriod(undefined)).toBeNull();
      expect(parseSessionPeriod("invalid")).toBeNull();
    });

    it("exports all allowed period constants", () => {
      expect(SESSION_PERIODS).toEqual(["now", "1h", "3h", "24h"]);
    });
  });

  describe("filterSessionsByPeriod", () => {
    it("excludes archived sessions regardless of period", () => {
      const active = makeSession("s-active", 60_000, {}, NOW);
      const archivedByTime = makeSession("s-arch-time", 60_000, { archived: NOW - 1000 }, NOW);
      const archivedByMeta = makeSession("s-arch-meta", 60_000, { metadataArchived: NOW - 1000 }, NOW);

      const result = filterSessionsByPeriod([active, archivedByTime, archivedByMeta], "24h", {
        now: NOW,
        activeSessionIds: new Set(),
      });

      expect(result.map((s) => s.id)).toEqual(["s-active"]);
    });

    it("excludes child sessions (parentID is present)", () => {
      const root = makeSession("s-root", 60_000, {}, NOW);
      const child = makeSession("s-child", 60_000, { parentID: "s-root" }, NOW);

      const result = filterSessionsByPeriod([root, child], "24h", {
        now: NOW,
        activeSessionIds: new Set(),
      });

      expect(result.map((s) => s.id)).toEqual(["s-root"]);
    });

    it("filters for period 'now': includes actively running sessions or sessions within recent 5 minutes", () => {
      const activeRunningOld = makeSession("s-running-old", 2 * ONE_HOUR_MS, {}, NOW);
      const recentSession = makeSession("s-recent", 2 * 60 * 1000, {}, NOW);
      const olderSession = makeSession("s-older", 10 * 60 * 1000, {}, NOW);

      const result = filterSessionsByPeriod(
        [activeRunningOld, recentSession, olderSession],
        "now",
        {
          now: NOW,
          activeSessionIds: new Set(["s-running-old"]),
        },
      );

      expect(result.map((s) => s.id)).toEqual(["s-recent", "s-running-old"]);
    });

    it("filters for period '1h': includes sessions within 1 hour and excludes older", () => {
      const s30m = makeSession("s-30m", 30 * 60 * 1000, {}, NOW);
      const s50m = makeSession("s-50m", 50 * 60 * 1000, {}, NOW);
      const s90m = makeSession("s-90m", 90 * 60 * 1000, {}, NOW);

      const result = filterSessionsByPeriod([s90m, s30m, s50m], "1h", {
        now: NOW,
        activeSessionIds: new Set(),
      });

      expect(result.map((s) => s.id)).toEqual(["s-30m", "s-50m"]);
    });

    it("filters for period '3h': includes sessions within 3 hours", () => {
      const s1h = makeSession("s-1h", ONE_HOUR_MS, {}, NOW);
      const s2h = makeSession("s-2h", 2 * ONE_HOUR_MS, {}, NOW);
      const s4h = makeSession("s-4h", 4 * ONE_HOUR_MS, {}, NOW);

      const result = filterSessionsByPeriod([s4h, s1h, s2h], "3h", {
        now: NOW,
        activeSessionIds: new Set(),
      });

      expect(result.map((s) => s.id)).toEqual(["s-1h", "s-2h"]);
    });

    it("filters for period '24h': includes sessions within 24 hours", () => {
      const s10h = makeSession("s-10h", 10 * ONE_HOUR_MS, {}, NOW);
      const s20h = makeSession("s-20h", 20 * ONE_HOUR_MS, {}, NOW);
      const s25h = makeSession("s-25h", 25 * ONE_HOUR_MS, {}, NOW);

      const result = filterSessionsByPeriod([s25h, s10h, s20h], "24h", {
        now: NOW,
        activeSessionIds: new Set(),
      });

      expect(result.map((s) => s.id)).toEqual(["s-10h", "s-20h"]);
    });

    it("sorts matching sessions newest first by updated time", () => {
      const s1 = makeSession("s-1", 30 * 60 * 1000, {}, NOW);
      const s2 = makeSession("s-2", 10 * 60 * 1000, {}, NOW);
      const s3 = makeSession("s-3", 20 * 60 * 1000, {}, NOW);

      const result = filterSessionsByPeriod([s1, s2, s3], "1h", {
        now: NOW,
        activeSessionIds: new Set(),
      });

      expect(result.map((s) => s.id)).toEqual(["s-2", "s-3", "s-1"]);
    });
  });
});
