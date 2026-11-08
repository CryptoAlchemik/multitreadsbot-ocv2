export const GOOGLE_STT_MODELS = ["gemini-3.5-transcribe"] as const;

export type GoogleSttModel = (typeof GOOGLE_STT_MODELS)[number];

export const GOOGLE_STT_MODES = ["verbatim", "smart"] as const;

export type GoogleSttMode = (typeof GOOGLE_STT_MODES)[number];

export function isGoogleSttModel(value: unknown): value is GoogleSttModel {
  return typeof value === "string" && (GOOGLE_STT_MODELS as readonly string[]).includes(value);
}

export function isGoogleSttMode(value: unknown): value is GoogleSttMode {
  return typeof value === "string" && (GOOGLE_STT_MODES as readonly string[]).includes(value);
}
