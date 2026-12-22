import { beforeEach, describe, expect, it } from "vitest";
import {
  __resetSettingsForTests,
  applyClaudeQuotaEvidence,
  getQuotaRoutingState,
  reconcileClaudeQuotaProtection,
  selectQuotaProfile,
  setQuotaRoutingState,
} from "../../src/settings/manager.js";
import { deliverGeneralQuotaNotice } from "../../src/quotas/general-notice.js";

// Fake target and fake Telegram sink only. No real chat IDs in tests.
const FAKE_TARGET = { chatId: -100999, threadId: 1 };

function fakeSink() {
  const sent: Array<{ chatId: number; threadId: number; text: string }> = [];
  const send = async (target: { chatId: number; threadId: number }, text: string) => {
    sent.push({ chatId: target.chatId, threadId: target.threadId, text });
  };
  return { sent, send };
}

describe("quotas General notice (fake Telegram)", () => {
  beforeEach(() => __resetSettingsForTests());

  it("sends nothing and records target-unconfigured when no General target is set", async () => {
    await selectQuotaProfile("economy");
    const sink = fakeSink();
    const outcome = await deliverGeneralQuotaNotice({ target: undefined, send: sink.send, render: () => "x" });
    expect(outcome).toBe("target-unconfigured");
    expect(sink.sent).toHaveLength(0);
    expect(getQuotaRoutingState().lastNoticeStatus).toBe("target-unconfigured");
  });

  it("sends exactly one notice to the configured General thread for one transition", async () => {
    await selectQuotaProfile("economy");
    const sink = fakeSink();
    const first = await deliverGeneralQuotaNotice({ target: FAKE_TARGET, send: sink.send, render: () => "profile changed" });
    const second = await deliverGeneralQuotaNotice({ target: FAKE_TARGET, send: sink.send, render: () => "profile changed" });
    expect(first).toBe("sent");
    // Nothing pending after a successful send: the second call must not resend.
    expect(second).toBe("none");
    expect(sink.sent).toEqual([{ chatId: -100999, threadId: 1, text: "profile changed" }]);
  });

  it("deduplicates concurrent deliveries of the same transition", async () => {
    await selectQuotaProfile("economy");
    const sink = fakeSink();
    const outcomes = await Promise.all([
      deliverGeneralQuotaNotice({ target: FAKE_TARGET, send: sink.send, render: () => "n" }),
      deliverGeneralQuotaNotice({ target: FAKE_TARGET, send: sink.send, render: () => "n" }),
    ]);
    expect(sink.sent).toHaveLength(1);
    expect(outcomes.filter((o) => o === "sent")).toHaveLength(1);
  });

  it("does not resend a transition already delivered before a restart", async () => {
    await selectQuotaProfile("economy");
    const id = getQuotaRoutingState().pendingNotification!.id;
    await setQuotaRoutingState({ ...getQuotaRoutingState(), deliveredTransitionIds: [id] });
    const sink = fakeSink();
    const outcome = await deliverGeneralQuotaNotice({ target: FAKE_TARGET, send: sink.send, render: () => "n" });
    expect(outcome).toBe("duplicate");
    expect(sink.sent).toHaveLength(0);
  });

  it("records a delivery error as failed and keeps the pending notice, without rerouting", async () => {
    await selectQuotaProfile("economy");
    const failing = async () => {
      throw new Error("telegram down");
    };
    const outcome = await deliverGeneralQuotaNotice({ target: FAKE_TARGET, send: failing, render: () => "n" });
    expect(outcome).toBe("failed");
    const state = getQuotaRoutingState();
    expect(state.lastNoticeStatus).toBe("failed");
    expect(state.pendingNotification).toBeDefined();
    expect(state.deliveredTransitionIds ?? []).not.toContain(state.pendingNotification!.id);
  });
});

describe("quota recovery and startup reconcile (fake reading)", () => {
  beforeEach(() => __resetSettingsForTests());

  it("keeps protection on a stale or <=30% reading and clears it only on a fresh >30% reading", async () => {
    const now = 1_000_000;
    await applyClaudeQuotaEvidence({ kind: "known", fetchedAt: now - 1, remainingPercent: 10, windows: ["7d"], resetAt: { "7d": now - 5 } }, now);
    expect(getQuotaRoutingState().protection?.active).toBe(true);

    // Stale reading: protection stays.
    await reconcileClaudeQuotaProtection(
      async () => ({ kind: "known", fetchedAt: now - 99999, remainingPercent: 90, windows: ["7d"], resetAt: { "7d": now + 500 } }),
      now,
    );
    expect(getQuotaRoutingState().protection?.active).toBe(true);

    // Fresh but still <=30%: protection stays.
    await reconcileClaudeQuotaProtection(
      async () => ({ kind: "known", fetchedAt: now, remainingPercent: 20, windows: ["7d"], resetAt: { "7d": now + 500 } }),
      now,
    );
    expect(getQuotaRoutingState().protection?.active).toBe(true);

    // Fresh complete >30%: restored.
    await reconcileClaudeQuotaProtection(
      async () => ({ kind: "known", fetchedAt: now, remainingPercent: 80, windows: ["7d"], resetAt: { "7d": now + 500 } }),
      now,
    );
    expect(getQuotaRoutingState().protection?.active).toBe(false);
  });

  it("does not arm a recovery timer without active protection (live timer)", async () => {
    const { armClaudeQuotaRecoveryTimer } = await import("../../src/quotas/protection-runtime.js");
    expect(() => armClaudeQuotaRecoveryTimer(1_000)).not.toThrow();
  });
});
