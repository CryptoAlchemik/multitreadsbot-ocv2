import {
  GOOGLE_STT_MODELS,
  isGoogleSttMode,
  isGoogleSttModel,
  type GoogleSttMode,
  type GoogleSttModel,
} from "./google-selection.js";

export const STT_MODEL_IDS = ["small", "medium", "large-v3-turbo"] as const;

export type SttModelId = (typeof STT_MODEL_IDS)[number];

export const STT_PROVIDER_IDS = ["local", "google"] as const;

export type SttProviderId = (typeof STT_PROVIDER_IDS)[number];

export interface SttGoogleSettings {
  model: GoogleSttModel;
  mode: GoogleSttMode;
}

export interface SttSettings {
  provider: SttProviderId;
  model: SttModelId;
  prewarm: boolean;
  idleMinutes: number;
  google: SttGoogleSettings;
}

export const STT_IDLE_MINUTES_MIN = 0;
export const STT_IDLE_MINUTES_MAX = 1000;

export const DEFAULT_STT_GOOGLE_SETTINGS: SttGoogleSettings = {
  model: GOOGLE_STT_MODELS[0],
  mode: "verbatim",
};

export const DEFAULT_STT_SETTINGS: SttSettings = {
  provider: "local",
  model: "small",
  prewarm: false,
  idleMinutes: 100,
  google: DEFAULT_STT_GOOGLE_SETTINGS,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parses a persisted `stt` block; unknown or invalid google fields fall back to defaults. */
export function sanitizeSttSettingsValue(value: unknown): SttSettings | undefined {
  if (!isRecord(value) || !isSttModelId(value.model)) {
    return undefined;
  }
  const google = isRecord(value.google) ? value.google : {};

  return {
    provider: value.provider === "google" ? "google" : "local",
    model: value.model,
    prewarm: value.prewarm === true,
    idleMinutes: isValidSttIdleMinutes(value.idleMinutes)
      ? value.idleMinutes
      : DEFAULT_STT_SETTINGS.idleMinutes,
    google: {
      model: isGoogleSttModel(google.model) ? google.model : DEFAULT_STT_GOOGLE_SETTINGS.model,
      mode: isGoogleSttMode(google.mode) ? google.mode : DEFAULT_STT_GOOGLE_SETTINGS.mode,
    },
  };
}

export function isSttModelId(value: unknown): value is SttModelId {
  return typeof value === "string" && (STT_MODEL_IDS as readonly string[]).includes(value);
}

export function isValidSttIdleMinutes(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= STT_IDLE_MINUTES_MIN &&
    value <= STT_IDLE_MINUTES_MAX
  );
}

export function parseSttIdleMinutes(input: string): number | null {
  const trimmed = input.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const minutes = Number(trimmed);
  return isValidSttIdleMinutes(minutes) ? minutes : null;
}
