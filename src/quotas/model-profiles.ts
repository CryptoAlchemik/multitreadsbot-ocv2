export const QUOTA_PROFILE_NAMES = ["claude-primary", "balanced", "economy"] as const;
export type QuotaProfileName = (typeof QUOTA_PROFILE_NAMES)[number];
export const QUOTA_TIERS = ["S", "M", "L"] as const;
export type QuotaTier = (typeof QUOTA_TIERS)[number];
export interface ModelRef { readonly providerID: string; readonly modelID: string }
export interface QuotaProfile { readonly name: QuotaProfileName; readonly tiers: Readonly<Record<QuotaTier, ModelRef>> }

const MODEL = {
  haiku: { providerID: "cliproxy", modelID: "claude-haiku-5-5" },
  sonnet: { providerID: "cliproxy", modelID: "claude-sonnet-5-5" },
  opus: { providerID: "cliproxy", modelID: "claude-opus-5-5" },
  luna: { providerID: "cliproxy", modelID: "gpt-6-luna" },
  astra: { providerID: "cliproxy", modelID: "gpt-6.3-astra" },
} as const satisfies Record<string, ModelRef>;

export const QUOTA_PROFILES: Readonly<Record<QuotaProfileName, QuotaProfile>> = {
  "claude-primary": { name: "claude-primary", tiers: { S: MODEL.haiku, M: MODEL.sonnet, L: MODEL.opus } },
  balanced: { name: "balanced", tiers: { S: MODEL.luna, M: MODEL.haiku, L: MODEL.astra } },
  economy: { name: "economy", tiers: { S: MODEL.luna, M: MODEL.luna, L: MODEL.haiku } },
};

export function getQuotaProfile(name: QuotaProfileName | undefined): QuotaProfile {
  return QUOTA_PROFILES[name ?? "balanced"];
}

export function resolveQuotaProfileModel(
  name: QuotaProfileName,
  tier: QuotaTier,
  protectedMode = false,
  explicitPin = false,
): ModelRef {
  const model = QUOTA_PROFILES[name].tiers[tier];
  if (!protectedMode || explicitPin || model.modelID === MODEL.luna.modelID) return model;
  return tier === "L" ? MODEL.astra : MODEL.luna;
}

export function isQuotaProfileName(value: unknown): value is QuotaProfileName {
  return typeof value === "string" && QUOTA_PROFILE_NAMES.some((name) => name === value);
}
