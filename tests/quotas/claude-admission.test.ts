import { beforeEach, describe, expect, it } from "vitest";
import {
  __resetSettingsForTests,
  applyClaudeQuotaEvidence,
  getQuotaRoutingState,
  isClaudeQuotaProtected,
  reconcileClaudeQuotaProtection,
  refreshClaudeQuotaProtection,
  type ClaudeQuotaEvidence,
} from "../../src/settings/manager.js";
import { resolveQuotaProfileModel } from "../../src/quotas/model-profiles.js";

// Fake quota evidence only. No live account, no network, no model requests.
const NOW = 1_000_000;
const RESET = NOW + 10_000;

const known = (fetchedAt: number, remainingPercent: number, resetAt: number): ClaudeQuotaEvidence => ({
  kind: "known",
  fetchedAt,
  remainingPercent,
  windows: ["7d"],
  resetAt: { "7d": resetAt },
});

const unknownEvidence: ClaudeQuotaEvidence = { kind: "unknown", reason: "stale" };

beforeEach(() => {
  __resetSettingsForTests();
});

describe("AC-5 threshold tier routing (unit)", () => {
  it("at or below 30% S and M go to Luna and L goes to Astra, with no Claude fallback", async () => {
    await applyClaudeQuotaEvidence(known(NOW, 30, RESET), NOW);
    const protectedNow = isClaudeQuotaProtected(getQuotaRoutingState());
    expect(protectedNow).toBe(true);
    expect(resolveQuotaProfileModel("balanced", "S", protectedNow).modelID).toBe("gpt-6-luna");
    expect(resolveQuotaProfileModel("balanced", "M", protectedNow).modelID).toBe("gpt-6-luna");
    expect(resolveQuotaProfileModel("balanced", "L", protectedNow).modelID).toBe("gpt-6.3-astra");
  });

  it("above 30% the selected profile is used unchanged", async () => {
    await applyClaudeQuotaEvidence(known(NOW, 31, RESET), NOW);
    const protectedNow = isClaudeQuotaProtected(getQuotaRoutingState());
    expect(protectedNow).toBe(false);
    expect(resolveQuotaProfileModel("balanced", "M", protectedNow).modelID).toBe("claude-haiku-5-5");
  });
});

describe("AC-6 unknown quota is protected, never healthy (unit)", () => {
  it("an unknown reading protects and maps to strict Codex tiers", async () => {
    await applyClaudeQuotaEvidence(unknownEvidence, NOW);
    const protectedNow = isClaudeQuotaProtected(getQuotaRoutingState(), unknownEvidence);
    expect(protectedNow).toBe(true);
    expect(resolveQuotaProfileModel("claude-primary", "L", protectedNow).modelID).toBe("gpt-6.3-astra");
  });

  it("a stale or malformed known reading (future fetchedAt, out-of-range percent) is unknown", async () => {
    await applyClaudeQuotaEvidence(known(NOW + 5, 90, RESET), NOW);
    expect(getQuotaRoutingState().protection?.active).toBe(true);
    await __resetSettingsForTests();
    await applyClaudeQuotaEvidence(known(NOW, 150, RESET), NOW);
    expect(getQuotaRoutingState().protection?.active).toBe(true);
  });

  it("unknown with no prior protection record still protects (fail closed)", () => {
    expect(isClaudeQuotaProtected(getQuotaRoutingState(), unknownEvidence)).toBe(true);
  });
});

describe("M1 transient unknown keeps the recorded reset (unit)", () => {
  it("an unknown read during threshold protection keeps resetAt so the recovery timer stays armed", async () => {
    await applyClaudeQuotaEvidence(known(NOW, 10, RESET), NOW);
    await applyClaudeQuotaEvidence(unknownEvidence, NOW + 1);
    const protection = getQuotaRoutingState().protection;
    expect(protection?.active).toBe(true);
    expect(protection?.resetAt).toEqual({ "7d": RESET });
  });

  it("unknown-only protection does not clear on a healthy reading before a reset is due (AC-7 policy)", async () => {
    await applyClaudeQuotaEvidence(unknownEvidence, NOW);
    // Spec AC-7: recovery needs a known reset that has passed plus a fresh >30% reading. A reading alone is not enough.
    await applyClaudeQuotaEvidence(known(NOW + 1, 80, RESET), NOW + 1);
    expect(getQuotaRoutingState().protection?.active).toBe(true);
  });
});

describe("AC-7 recovery needs fresh >30% evidence after the reset (unit)", () => {
  it("a reset time alone does not clear protection", async () => {
    await applyClaudeQuotaEvidence(known(NOW, 10, RESET), NOW);
    await reconcileClaudeQuotaProtection(() => Promise.resolve(known(RESET - 1, 90, RESET)), RESET + 1);
    expect(getQuotaRoutingState().protection?.active).toBe(true);
  });

  it("fresh complete >30% evidence at or after the reset clears protection", async () => {
    await applyClaudeQuotaEvidence(known(NOW, 10, RESET), NOW);
    // A fresh reading reports the next reset window (later than now), not the one that just passed.
    await reconcileClaudeQuotaProtection(() => Promise.resolve(known(RESET + 1, 80, RESET + 10_000)), RESET + 1);
    expect(getQuotaRoutingState().protection?.active).toBe(false);
    expect(isClaudeQuotaProtected(getQuotaRoutingState())).toBe(false);
  });

  it("refresh with a throwing loader fails closed as unknown", async () => {
    await applyClaudeQuotaEvidence(known(NOW, 10, RESET), NOW);
    await refreshClaudeQuotaProtection(() => Promise.reject(new Error("boom")), RESET + 1);
    expect(getQuotaRoutingState().protection?.active).toBe(true);
  });
});
