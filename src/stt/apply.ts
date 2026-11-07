import type { SttSettings } from "./model.js";

export type SttApplyResult = { ok: true } | { ok: false; reason: string };

/**
 * Applies STT settings to the whisper-stt service. The bot calls it only after the user
 * confirmed the change. Implementations must not change anything on failure.
 */
export interface SttApplyAdapter {
  apply(settings: SttSettings): Promise<SttApplyResult>;
}

/** Stays false until a real adapter is wired and approved. While false, the menu hides Apply. */
export const STT_APPLY_AVAILABLE = false;

/**
 * Default adapter until the production `stt.env` + service restart contract is approved.
 * It never writes files or restarts services.
 */
export const unavailableSttApplyAdapter: SttApplyAdapter = {
  apply: async () => ({ ok: false, reason: "whisper-stt apply adapter is not connected" }),
};
