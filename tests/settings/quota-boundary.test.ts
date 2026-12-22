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

// Exact-30 boundary (M2). Fake evidence only. Each site is probed at 30 (protect) and 31 (no protect).
const NOW = 1_000_000;
const RESET = NOW + 10_000;

const known = (fetchedAt: number, remainingPercent: number, resetAt: number): ClaudeQuotaEvidence => ({
  kind: "known",
  fetchedAt,
  remainingPercent,
  windows: ["7d"],
  resetAt: { "7d": resetAt },
});

beforeEach(() => {
  __resetSettingsForTests();
});

describe("M2 boundary site manager.ts:357 isClaudeQuotaProtected", () => {
  it("30% is protected", () => {
    expect(isClaudeQuotaProtected(getQuotaRoutingState(), known(NOW, 30, RESET))).toBe(true);
  });

  it("31% is not protected", () => {
    expect(isClaudeQuotaProtected(getQuotaRoutingState(), known(NOW, 31, RESET))).toBe(false);
  });
});

describe("M2 boundary site manager.ts:3297 applyClaudeQuotaEvidence threshold", () => {
  it("30% activates protection with reason threshold", async () => {
    await applyClaudeQuotaEvidence(known(NOW, 30, RESET), NOW);
    expect(getQuotaRoutingState().protection).toMatchObject({ active: true, reason: "threshold" });
  });

  it("31% does not activate protection", async () => {
    await applyClaudeQuotaEvidence(known(NOW, 31, RESET), NOW);
    expect(getQuotaRoutingState().protection?.active ?? false).toBe(false);
  });
});

describe("M2 boundary site manager.ts:3348 reconcile restore", () => {
  it("a fresh 30% reading does not restore protection", async () => {
    await applyClaudeQuotaEvidence(known(NOW, 10, RESET), NOW);
    await reconcileClaudeQuotaProtection(() => Promise.resolve(known(RESET + 1, 30, RESET + 10_000)), RESET + 1);
    expect(getQuotaRoutingState().protection?.active).toBe(true);
  });

  it("a fresh 31% reading restores protection", async () => {
    await applyClaudeQuotaEvidence(known(NOW, 10, RESET), NOW);
    await reconcileClaudeQuotaProtection(() => Promise.resolve(known(RESET + 1, 31, RESET + 10_000)), RESET + 1);
    expect(getQuotaRoutingState().protection?.active).toBe(false);
  });
});

describe("M2 boundary site manager.ts:3445 dispatch-time restore", () => {
  it("a fresh 30% reading at dispatch does not restore protection", async () => {
    await applyClaudeQuotaEvidence(known(NOW, 10, RESET), NOW);
    await refreshClaudeQuotaProtection(() => Promise.resolve(known(RESET + 1, 30, RESET + 10_000)), RESET + 1);
    expect(getQuotaRoutingState().protection?.active).toBe(true);
  });

  it("a fresh 31% reading at dispatch restores protection", async () => {
    await applyClaudeQuotaEvidence(known(NOW, 10, RESET), NOW);
    await refreshClaudeQuotaProtection(() => Promise.resolve(known(RESET + 1, 31, RESET + 10_000)), RESET + 1);
    expect(getQuotaRoutingState().protection?.active).toBe(false);
  });
});
