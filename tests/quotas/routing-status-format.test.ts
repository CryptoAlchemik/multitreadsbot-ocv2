import { beforeEach, describe, expect, it, vi } from "vitest";
import { __resetSettingsForTests } from "../../src/settings/manager.js";
import { formatQuotaRoutingStatus } from "../../src/quotas/routing-status-format.js";
import type { EffectiveQuotaRoutingStatus, QuotaRoutingState } from "../../src/settings/manager.js";


describe("quota routing status formatter", () => {
  beforeEach(() => {
    __resetSettingsForTests();
  });

  it("renders the effective tier models and actual reset and confirmation timestamps", () => {
    const status: EffectiveQuotaRoutingStatus = {
      configuredProfile: "economy",
      effectiveProfile: "balanced",
      protectedProfile: "economy",
      protected: true,
      resetAt: { "5h": Date.parse("2026-12-16T18:00:00.000Z") },
      transitionId: "protected",
      modelByTier: {
        S: { providerID: "cliproxy", modelID: "gpt-6-luna" },
        M: { providerID: "cliproxy", modelID: "gpt-6-luna" },
        L: { providerID: "cliproxy", modelID: "gpt-6.3-astra" },
      },
    };
    const state: QuotaRoutingState = {
      configuredProfile: "economy",
      protection: {
        active: true,
        resetAt: status.resetAt,
        latestOperatorProfile: "economy",
        confirmedAt: Date.parse("2026-12-16T17:00:00.000Z"),
      },
    };

    const result = formatQuotaRoutingStatus(status, state);

    expect(result).toContain("configured economy; effective balanced");
    expect(result).toContain("Reset: 5h: 2026-12-16T18:00:00.000Z");
    expect(result).toContain("recovery confirmed: 2026-12-16T17:00:00.000Z");
    expect(result).toContain("L: cliproxy/gpt-6.3-astra");
  });
});
