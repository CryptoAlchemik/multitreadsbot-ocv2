import { describe, expect, it } from "vitest";
import { sanitizeQuotaRoutingState } from "../../src/settings/manager.js";

// Round trip: the new protection and notice fields must survive load/save through the current
// sanitizer. Old-code compatibility is covered separately by the scratch rehearsal (release-rehearsal.md).
describe("quota routing state round trip (new fields survive sanitize)", () => {
  it("keeps pendingProtectionNotice and the protection kind across a save/load cycle", () => {
    const state = sanitizeQuotaRoutingState({
      configuredProfile: "economy",
      protection: { active: true, resetAt: { "7d": 1_000_500 }, latestOperatorProfile: "economy", reason: "threshold" },
      pendingProtectionNotice: { id: "1:protected", kind: "protection-started", from: "economy", to: "economy", percent: 12, resetAt: 1_000_500, reason: "threshold" },
      pendingNotification: { id: "2:balanced->economy", from: "balanced", to: "economy" },
    });
    expect(state.pendingProtectionNotice).toMatchObject({ id: "1:protected", kind: "protection-started", percent: 12, resetAt: 1_000_500 });
    expect(state.pendingNotification).toMatchObject({ id: "2:balanced->economy", from: "balanced", to: "economy" });
    expect(state.protection?.active).toBe(true);
  });

  it("drops a malformed kind but keeps the record, so an unknown future kind cannot break load", () => {
    const state = sanitizeQuotaRoutingState({
      configuredProfile: "balanced",
      pendingProtectionNotice: { id: "3:x", kind: "future-kind", from: "balanced", to: "balanced" },
    });
    expect(state.pendingProtectionNotice?.id).toBe("3:x");
    expect(state.pendingProtectionNotice?.kind).toBeUndefined();
  });
});
