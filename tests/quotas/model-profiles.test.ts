import { describe, expect, it } from "vitest";
import { getQuotaProfile, resolveQuotaProfileModel } from "../../src/quotas/model-profiles.js";

describe("resolveQuotaProfileModel", () => {
  it("maps balanced profile tiers to the approved provider-qualified model IDs", () => {
    expect(resolveQuotaProfileModel("balanced", "S")).toEqual({
      providerID: "cliproxy",
      modelID: "gpt-6-luna",
    });
    expect(resolveQuotaProfileModel("balanced", "M")).toEqual({
      providerID: "cliproxy",
      modelID: "claude-haiku-5-5",
    });
    expect(resolveQuotaProfileModel("balanced", "L")).toEqual({
      providerID: "cliproxy",
      modelID: "gpt-6.3-astra",
    });
  });

  it("maps every tier in the two Claude and economy profiles", () => {
    expect(["S", "M", "L"].map((tier) => resolveQuotaProfileModel("claude-primary", tier as "S" | "M" | "L").modelID))
      .toEqual(["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"]);
    expect(["S", "M", "L"].map((tier) => resolveQuotaProfileModel("economy", tier as "S" | "M" | "L").modelID))
      .toEqual(["gpt-6-luna", "gpt-6-luna", "claude-haiku-5-5"]);
  });

  it("uses Astra for Claude L protection while retaining Codex choices", () => {
    expect(resolveQuotaProfileModel("claude-primary", "L", true)).toEqual({
      providerID: "cliproxy",
      modelID: "gpt-6.3-astra",
    });
    expect(resolveQuotaProfileModel("economy", "M", true)).toEqual({
      providerID: "cliproxy",
      modelID: "gpt-6-luna",
    });
  });

  it("defaults to balanced and applies Claude protection to the future tier only", () => {
    expect(getQuotaProfile(undefined).name).toBe("balanced");
    expect(resolveQuotaProfileModel("claude-primary", "M", true).modelID).toBe("gpt-6-luna");
    expect(resolveQuotaProfileModel("claude-primary", "M", true, true).modelID).toBe("claude-sonnet-5-5");
  });

  it("uses Luna for economy S and M, and Haiku for economy L", () => {
    expect(["S", "M", "L"].map((tier) => resolveQuotaProfileModel("economy", tier as "S" | "M" | "L").modelID))
      .toEqual(["gpt-6-luna", "gpt-6-luna", "claude-haiku-5-5"]);
  });
});
