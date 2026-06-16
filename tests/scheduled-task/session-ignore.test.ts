import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  getIgnoresMock: vi.fn(),
  setIgnoresMock: vi.fn(),
}));

vi.mock("../../src/settings/manager.js", () => ({
  getScheduledTaskSessionIgnores: mocked.getIgnoresMock,
  setScheduledTaskSessionIgnores: mocked.setIgnoresMock,
}));

describe("scheduled-task/session-ignore", () => {
  beforeEach(() => {
    mocked.getIgnoresMock.mockReset();
    mocked.setIgnoresMock.mockReset();
    mocked.getIgnoresMock.mockReturnValue([]);
    mocked.setIgnoresMock.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    const { __resetScheduledTaskSessionIgnoreForTests } = await import(
      "../../src/scheduled-task/session-ignore.js"
    );
    __resetScheduledTaskSessionIgnoreForTests();
  });

  it("registers a session ignore and persists it to settings", async () => {
    const { registerScheduledTaskSessionIgnore } = await import(
      "../../src/scheduled-task/session-ignore.js"
    );

    const createdAt = new Date("2026-06-10T10:00:00.000Z");
    await registerScheduledTaskSessionIgnore("session-1", createdAt);

    expect(mocked.setIgnoresMock).toHaveBeenCalledWith([
      { sessionId: "session-1", createdAt: "2026-06-10T10:00:00.000Z" },
    ]);
  });

  it("isScheduledTaskSessionIgnored returns true for fresh ignores", async () => {
    const { isScheduledTaskSessionIgnored } = await import(
      "../../src/scheduled-task/session-ignore.js"
    );

    const now = new Date("2026-06-10T12:00:00.000Z");
    mocked.getIgnoresMock.mockReturnValue([
      { sessionId: "session-1", createdAt: "2026-06-10T10:00:00.000Z" },
    ]);

    expect(isScheduledTaskSessionIgnored("session-1", now)).toBe(true);
  });

  it("isScheduledTaskSessionIgnored returns false for expired ignores", async () => {
    const { isScheduledTaskSessionIgnored } = await import(
      "../../src/scheduled-task/session-ignore.js"
    );

    const now = new Date("2026-06-12T10:00:00.000Z");
    mocked.getIgnoresMock.mockReturnValue([
      { sessionId: "session-1", createdAt: "2026-06-10T10:00:00.000Z" },
    ]);

    expect(isScheduledTaskSessionIgnored("session-1", now)).toBe(false);
  });

  it("isScheduledTaskSessionIgnored returns false for unknown sessions", async () => {
    const { isScheduledTaskSessionIgnored } = await import(
      "../../src/scheduled-task/session-ignore.js"
    );

    mocked.getIgnoresMock.mockReturnValue([
      { sessionId: "session-1", createdAt: new Date().toISOString() },
    ]);

    expect(isScheduledTaskSessionIgnored("session-2")).toBe(false);
  });

  it("removeScheduledTaskSessionIgnore removes a session from ignores", async () => {
    const { removeScheduledTaskSessionIgnore } = await import(
      "../../src/scheduled-task/session-ignore.js"
    );

    mocked.getIgnoresMock.mockReturnValue([
      { sessionId: "session-1", createdAt: "2026-06-10T10:00:00.000Z" },
      { sessionId: "session-2", createdAt: "2026-06-10T11:00:00.000Z" },
    ]);

    await removeScheduledTaskSessionIgnore("session-1");

    expect(mocked.setIgnoresMock).toHaveBeenCalledWith([
      { sessionId: "session-2", createdAt: "2026-06-10T11:00:00.000Z" },
    ]);
  });

  it("cleanupScheduledTaskSessionIgnores removes expired entries and returns removed count", async () => {
    const { cleanupScheduledTaskSessionIgnores } = await import(
      "../../src/scheduled-task/session-ignore.js"
    );

    const now = new Date("2026-06-12T10:00:00.000Z");
    mocked.getIgnoresMock.mockReturnValue([
      { sessionId: "session-1", createdAt: "2026-06-10T10:00:00.000Z" },
      { sessionId: "session-2", createdAt: "2026-06-12T09:00:00.000Z" },
    ]);

    const removedCount = await cleanupScheduledTaskSessionIgnores(now);

    expect(removedCount).toBe(1);
    expect(mocked.setIgnoresMock).toHaveBeenCalledWith([
      { sessionId: "session-2", createdAt: "2026-06-12T09:00:00.000Z" },
    ]);
  });

  it("registerScheduledTaskSessionIgnore prunes expired entries during registration", async () => {
    const { registerScheduledTaskSessionIgnore } = await import(
      "../../src/scheduled-task/session-ignore.js"
    );

    const createdAt = new Date("2026-06-12T10:00:00.000Z");
    mocked.getIgnoresMock.mockReturnValue([
      { sessionId: "old-session", createdAt: "2026-06-10T10:00:00.000Z" },
      { sessionId: "fresh-session", createdAt: "2026-06-12T09:00:00.000Z" },
    ]);

    await registerScheduledTaskSessionIgnore("session-new", createdAt);

    expect(mocked.setIgnoresMock).toHaveBeenCalledWith([
      { sessionId: "fresh-session", createdAt: "2026-06-12T09:00:00.000Z" },
      { sessionId: "session-new", createdAt: "2026-06-12T10:00:00.000Z" },
    ]);
  });
});
