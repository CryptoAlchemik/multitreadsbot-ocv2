import { beforeEach, describe, expect, it } from "vitest";
import {
  QUOTA_PROFILES,
  getQuotaProfile,
  isQuotaProfileName,
  resolveQuotaProfileModel,
} from "../../src/quotas/model-profiles.js";
import {
  __resetSettingsForTests,
  applyClaudeQuotaEvidence,
  getEffectiveQuotaRoutingStatus,
  getQuotaRoutingState,
  selectQuotaProfile,
} from "../../src/settings/manager.js";

// Fake evidence only. No live account, no network, no model requests.
const NOW = 1_000_000;
const RESET = NOW + 10_000;

beforeEach(() => {
  __resetSettingsForTests();
});

describe("AC-1 approved profile matrix (unit)", () => {
  it("maps each profile to its exact S/M/L model IDs", () => {
    expect(QUOTA_PROFILES["claude-primary"].tiers).toMatchObject({
      S: { providerID: "cliproxy", modelID: "claude-haiku-5-5" },
      M: { providerID: "cliproxy", modelID: "claude-sonnet-5-5" },
      L: { providerID: "cliproxy", modelID: "claude-opus-5-5" },
    });
    expect(QUOTA_PROFILES.balanced.tiers).toMatchObject({
      S: { providerID: "cliproxy", modelID: "gpt-6-luna" },
      M: { providerID: "cliproxy", modelID: "claude-haiku-5-5" },
      L: { providerID: "cliproxy", modelID: "gpt-6.3-astra" },
    });
    expect(QUOTA_PROFILES.economy.tiers).toMatchObject({
      S: { modelID: "gpt-6-luna" },
      M: { modelID: "gpt-6-luna" },
      L: { modelID: "claude-haiku-5-5" },
    });
  });

  it("defaults to balanced (mode 2) when no profile is stored", () => {
    expect(getQuotaProfile(undefined).name).toBe("balanced");
  });

  it("rejects unknown profile names (fail closed)", () => {
    expect(isQuotaProfileName("balanced")).toBe(true);
    expect(isQuotaProfileName("Balanced")).toBe(false);
    expect(isQuotaProfileName("premium")).toBe(false);
    expect(isQuotaProfileName("")).toBe(false);
    expect(isQuotaProfileName(undefined)).toBe(false);
    expect(isQuotaProfileName(2)).toBe(false);
  });

  it("protection maps S/M to Luna and L to Astra for every profile without a pin", () => {
    for (const name of ["claude-primary", "balanced", "economy"] as const) {
      expect(resolveQuotaProfileModel(name, "S", true).modelID).toBe("gpt-6-luna");
      expect(resolveQuotaProfileModel(name, "M", true).modelID).toBe("gpt-6-luna");
      expect(resolveQuotaProfileModel(name, "L", true).modelID).toBe("gpt-6.3-astra");
    }
  });

  it("an explicit pin keeps the profile's own model during protection", () => {
    expect(resolveQuotaProfileModel("balanced", "M", true, true).modelID).toBe("claude-haiku-5-5");
    expect(resolveQuotaProfileModel("claude-primary", "L", true, true).modelID).toBe("claude-opus-5-5");
  });
});

describe("AC-8 configured profile vs effective profile during protection (unit)", () => {
  it("a manual profile change during protection updates configured but stays protected", async () => {
    await applyClaudeQuotaEvidence({ kind: "known", fetchedAt: NOW, remainingPercent: 10, windows: ["7d"], resetAt: { "7d": RESET } }, NOW);
    expect(getEffectiveQuotaRoutingStatus().protected).toBe(true);

    await selectQuotaProfile("economy");
    const status = getEffectiveQuotaRoutingStatus();
    expect(getQuotaRoutingState().configuredProfile).toBe("economy");
    expect(status.configuredProfile).toBe("economy");
    expect(status.protected).toBe(true);
    expect(status.modelByTier.L.modelID).toBe("gpt-6.3-astra");
  });

  it("with no protection, the effective profile is the configured one", async () => {
    await selectQuotaProfile("claude-primary");
    const status = getEffectiveQuotaRoutingStatus();
    expect(status.protected).toBe(false);
    expect(status.effectiveProfile).toBe("claude-primary");
    expect(status.modelByTier.M.modelID).toBe("claude-sonnet-5-5");
  });

  it("selecting the already configured profile is a no-op", async () => {
    expect(await selectQuotaProfile("balanced")).toBe(false);
    expect(getQuotaRoutingState().transitionId).toBeUndefined();
  });
});
