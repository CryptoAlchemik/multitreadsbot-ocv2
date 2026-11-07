export const STT_MODEL_IDS = ["small", "medium", "large-v3-turbo"] as const;

export type SttModelId = (typeof STT_MODEL_IDS)[number];

export interface SttSettings {
  model: SttModelId;
  prewarm: boolean;
  idleMinutes: number;
}

export const STT_IDLE_MINUTES_MIN = 0;
export const STT_IDLE_MINUTES_MAX = 1000;

export const DEFAULT_STT_SETTINGS: SttSettings = {
  model: "small",
  prewarm: false,
  idleMinutes: 100,
};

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
