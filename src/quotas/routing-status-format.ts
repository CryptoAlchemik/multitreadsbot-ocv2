import { getQuotaProfile, type QuotaProfileName } from "./model-profiles.js";
import type { EffectiveQuotaRoutingStatus, QuotaRoutingState } from "../settings/manager.js";

export function formatQuotaRoutingStatus(
  status: EffectiveQuotaRoutingStatus,
  state: QuotaRoutingState,
): string {
  const selected = getQuotaProfile(status.configuredProfile);
  const model = (tier: "S" | "M" | "L"): string => {
    const ref = status.modelByTier[tier];
    return `${ref.providerID}/${ref.modelID}`;
  };
  const resets = Object.entries(status.resetAt)
    .map(([window, at]) => `${window}: ${new Date(at).toISOString()}`)
    .join(", ") || "none";
  const confirmed = state.protection?.confirmedAt
    ? new Date(state.protection.confirmedAt).toISOString()
    : "not confirmed";
  return `\n\nProfile: configured ${status.configuredProfile}; effective ${status.effectiveProfile}${status.protected ? " (quota protection active)" : ""}\nS: ${model("S")} · M: ${model("M")} · L: ${model("L")}\nSelected: ${selected.name} (${selected.tiers.S.modelID}, ${selected.tiers.M.modelID}, ${selected.tiers.L.modelID})\nReset: ${resets}; recovery confirmed: ${confirmed}`;
}

export function profileFromQuotaChoice(value: string): QuotaProfileName | undefined {
  switch (value) {
    case "1": return "claude-primary";
    case "2": return "balanced";
    case "3": return "economy";
    default: return undefined;
  }
}
