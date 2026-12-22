import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Fake config target and fake Telegram sink only. No real chat IDs in tests.
const mocked = vi.hoisted(() => ({
  quotaRouting: { generalChatId: undefined as number | undefined, generalThreadId: undefined as number | undefined },
  load: vi.fn(),
}));

vi.mock("../../src/config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/config.js")>();
  return { ...actual, config: { ...actual.config, quotaRouting: mocked.quotaRouting } };
});

vi.mock("../../src/settings/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/manager.js")>();
  return { ...actual, loadClaudeQuotaEvidence: mocked.load };
});

import { __resetSettingsForTests, getQuotaRoutingState } from "../../src/settings/manager.js";
import {
  armClaudeQuotaRecoveryTimer,
  flushGeneralQuotaNotice,
  refreshClaudeQuotaProtection,
  setGeneralQuotaSender,
} from "../../src/quotas/protection-runtime.js";

function sink() {
  const sent: Array<{ chatId: number; threadId: number; text: string }> = [];
  const send = async (target: { chatId: number; threadId: number }, text: string) => {
    sent.push({ chatId: target.chatId, threadId: target.threadId, text });
  };
  return { sent, send };
}

const now = 1_000_000;
const known = (fetchedAt: number, remainingPercent: number, reset: number) => ({
  kind: "known" as const,
  fetchedAt,
  remainingPercent,
  windows: ["7d"],
  resetAt: { "7d": reset },
});

function resetState(): void {
  __resetSettingsForTests();
  setGeneralQuotaSender(undefined);
  mocked.quotaRouting.generalChatId = -100999;
  mocked.quotaRouting.generalThreadId = 1;
  mocked.load.mockReset();
}

describe("protection start reaches General once (fake Telegram)", () => {
  beforeEach(resetState);

  it("starts protection at <=30% and sends one notice; a repeat reading sends nothing", async () => {
    const out = sink();
    setGeneralQuotaSender(out.send);
    await refreshClaudeQuotaProtection(async () => known(now, 12, now + 500), now);
    expect(getQuotaRoutingState().protection?.active).toBe(true);
    await refreshClaudeQuotaProtection(async () => known(now + 1, 12, now + 500), now + 1);
    expect(out.sent).toHaveLength(1);
    expect(out.sent[0]).toMatchObject({ chatId: -100999, threadId: 1 });
    expect(out.sent[0].text).toContain("12");
  });

  it("notifies once with the unknown-protection text for unknown evidence", async () => {
    const out = sink();
    setGeneralQuotaSender(out.send);
    const unknown = async () => ({ kind: "unknown" as const, reason: "stale" as const });
    await refreshClaudeQuotaProtection(unknown, now);
    await refreshClaudeQuotaProtection(unknown, now + 1);
    expect(getQuotaRoutingState().protection?.active).toBe(true);
    expect(out.sent).toHaveLength(1);
  });

  it("fails closed: a throwing loader is treated as unknown and protection starts", async () => {
    const out = sink();
    setGeneralQuotaSender(out.send);
    await refreshClaudeQuotaProtection(async () => {
      throw new Error("boom");
    }, now);
    expect(getQuotaRoutingState().protection?.active).toBe(true);
    expect(out.sent).toHaveLength(1);
  });

  it("sends nothing and records target-unconfigured when the General target is unset", async () => {
    mocked.quotaRouting.generalChatId = undefined;
    const out = sink();
    setGeneralQuotaSender(out.send);
    await refreshClaudeQuotaProtection(async () => known(now, 12, now + 500), now);
    expect(out.sent).toHaveLength(0);
    expect(getQuotaRoutingState().lastNoticeStatus).toBe("target-unconfigured");
  });

  it("keeps the pending notice across restart and delivers it once once a sender exists", async () => {
    await refreshClaudeQuotaProtection(async () => known(now, 12, now + 500), now);
    expect(getQuotaRoutingState().pendingProtectionNotice?.kind).toBe("protection-started");
    const out = sink();
    setGeneralQuotaSender(out.send);
    await flushGeneralQuotaNotice();
    await flushGeneralQuotaNotice();
    expect(out.sent).toHaveLength(1);
  });
});

describe("restore only on a fresh >30% reading at/after the due reset (fake Telegram)", () => {
  beforeEach(resetState);

  it("does not restore on a reading taken before the due reset, then restores once on a fresh one", async () => {
    const out = sink();
    setGeneralQuotaSender(out.send);
    await refreshClaudeQuotaProtection(async () => known(now, 12, now + 500), now);
    out.sent.length = 0;
    const dueAt = now + 600;

    await refreshClaudeQuotaProtection(async () => known(now, 80, now + 500), dueAt + 1);
    expect(getQuotaRoutingState().protection?.active).toBe(true);
    expect(out.sent).toHaveLength(0);

    const fresh = async () => known(dueAt + 1, 80, dueAt + 9999);
    await refreshClaudeQuotaProtection(fresh, dueAt + 1);
    expect(getQuotaRoutingState().protection?.active).toBe(false);
    expect(out.sent).toHaveLength(1);
    expect(out.sent[0].text).toContain("80");

    await refreshClaudeQuotaProtection(fresh, dueAt + 2);
    expect(out.sent).toHaveLength(1);
  });
});

describe("recovery timer is armed, replaced and fires a recheck (fake timers)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now });
    resetState();
    mocked.load.mockResolvedValue({ kind: "unknown", reason: "missing_account" });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("arms no timer without active protection", () => {
    armClaudeQuotaRecoveryTimer();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("L1: a reset beyond Node's max timer delay does not recheck early (delay is capped and re-armed)", async () => {
    // Node's setTimeout resets any delay above 2147483647 ms to 1 ms (nodejs.org/api/timers.html), so an
    // uncapped far reset would fire a recheck immediately. The timer must re-arm instead of firing early.
    const MAX_TIMEOUT_MS = 2_147_483_647;
    const farReset = now + MAX_TIMEOUT_MS + 60_000;
    await refreshClaudeQuotaProtection(async () => known(Date.now(), 12, farReset), Date.now());
    mocked.load.mockClear();
    await vi.advanceTimersByTimeAsync(10);
    expect(mocked.load).not.toHaveBeenCalled();
    // The first capped step ends at the cap; the recheck waits for the real reset, 60s later.
    await vi.advanceTimersByTimeAsync(MAX_TIMEOUT_MS);
    expect(mocked.load).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocked.load).toHaveBeenCalledTimes(1);
  });

  it("keeps exactly one timer when re-armed", async () => {
    await refreshClaudeQuotaProtection(async () => known(Date.now(), 12, Date.now() + 5000), Date.now());
    expect(vi.getTimerCount()).toBe(1);
    armClaudeQuotaRecoveryTimer();
    armClaudeQuotaRecoveryTimer();
    expect(vi.getTimerCount()).toBe(1);
  });

  it("M3: removed dead recovery and notification helpers are no longer exported from the manager", async () => {
    const settings = await import("../../src/settings/manager.js");
    expect("scheduleClaudeQuotaRecovery" in settings).toBe(false);
    expect("updateQuotaRoutingNotification" in settings).toBe(false);
    expect("persistQuotaRoutingNotificationOrigin" in settings).toBe(false);
    expect("getPendingQuotaRoutingNotificationOrigin" in settings).toBe(false);
  });

  it("fires at the recorded reset, rechecks through the loader, and stays at one timer", async () => {
    await refreshClaudeQuotaProtection(async () => known(Date.now(), 12, Date.now() + 5000), Date.now());
    mocked.load.mockClear();
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocked.load).toHaveBeenCalledTimes(1);
    // One-shot: the fired timer clears itself; no second timer is left behind by the fire alone.
    expect(vi.getTimerCount()).toBe(0);
  });
});
