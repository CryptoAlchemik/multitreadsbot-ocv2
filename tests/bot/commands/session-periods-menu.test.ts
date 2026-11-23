import { describe, expect, it, vi } from "vitest";
import {
  buildPeriodCallback,
  buildServerSessionsKeyboard,
  loadServerSessionsForPeriod,
  parsePeriodCallback,
  type ServerSessionsPage,
} from "../../../src/bot/commands/session-periods-menu.js";
import type { SessionPeriod } from "../../../src/session/periods.js";

describe("bot/commands/session-periods-menu", () => {
  const NOW = 2_000_000_000;

  describe("parsePeriodCallback & buildPeriodCallback", () => {
    it("builds and parses period callback data with page", () => {
      const cb = buildPeriodCallback("1h", 2);
      expect(cb).toBe("session:period:1h:2");
      expect(parsePeriodCallback(cb)).toEqual({ period: "1h", page: 2 });
    });

    it("parses period callback without page default to 0", () => {
      expect(parsePeriodCallback("session:period:now")).toEqual({ period: "now", page: 0 });
      expect(parsePeriodCallback("session:period:24h")).toEqual({ period: "24h", page: 0 });
    });

    it("returns null for non-period callbacks", () => {
      expect(parsePeriodCallback("session:session-1")).toBeNull();
      expect(parsePeriodCallback("session:page:1")).toBeNull();
      expect(parsePeriodCallback("session:archived:0")).toBeNull();
      expect(parsePeriodCallback("session:period:7d:0")).toBeNull();
    });
  });

  describe("buildServerSessionsKeyboard", () => {
    it("renders period selector row with active period highlighted", () => {
      const pageData: ServerSessionsPage = {
        sessions: [
          {
            id: "s-1",
            title: "Task 1",
            directory: "/repo/a",
            time: { created: NOW - 60_000, updated: NOW - 30_000 },
          },
        ],
        period: "1h",
        page: 0,
        hasNext: false,
        totalMatching: 1,
      };

      const keyboard = buildServerSessionsKeyboard(pageData, 10);
      const rows = keyboard.inline_keyboard;

      // First row: 4 period buttons
      expect(rows[0]?.length).toBe(4);
      expect(rows[0]?.[0]?.callback_data).toBe("session:period:now:0");
      expect(rows[0]?.[1]?.callback_data).toBe("session:period:1h:0");
      expect(rows[0]?.[1]?.text).toContain("1h");
      // Selected period text has indicator
      expect(rows[0]?.[1]?.text).toMatch(/•|\[/);

      // Second row: the session button
      expect(rows[1]?.[0]?.callback_data).toBe("session:s-1");
      expect(rows[1]?.[0]?.text).toContain("Task 1");

      // Last row: Cancel
      const lastRow = rows[rows.length - 1];
      expect(lastRow?.[0]?.callback_data).toBe("inline:cancel:session");
    });
  });

  describe("loadServerSessionsForPeriod", () => {
    it("lists sessions across all projects (omitting directory) and filters by period", async () => {
      const mockList = vi.fn().mockResolvedValue({
        data: [
          {
            id: "s-active",
            title: "Running session in project A",
            location: { directory: "/repo/a" },
            time: { created: NOW - 100_000, updated: NOW - 10_000 },
          },
          {
            id: "s-archived",
            title: "Archived session in project B",
            location: { directory: "/repo/b" },
            time: { created: NOW - 50_000, updated: NOW - 5_000, archived: NOW - 1000 },
          },
          {
            id: "s-old",
            title: "Old session in project C",
            location: { directory: "/repo/c" },
            time: { created: NOW - 10_000_000, updated: NOW - 10_000_000 },
          },
        ],
        cursor: { next: null },
      });

      const mockActive = vi.fn().mockResolvedValue({
        "s-active": { type: "running" },
      });

      const client = {
        session: {
          list: mockList,
          active: mockActive,
        },
      };

      const result = await loadServerSessionsForPeriod(client as never, "now", 0, 10, NOW);

      // Verifies list was called WITHOUT directory
      expect(mockList).toHaveBeenCalledWith({
        parentID: null,
        limit: 100,
      });

      // Excludes archived and old, keeps s-active
      expect(result.sessions.map((s) => s.id)).toEqual(["s-active"]);
      expect(result.period).toBe("now");
      expect(result.page).toBe(0);
    });
  });
});
