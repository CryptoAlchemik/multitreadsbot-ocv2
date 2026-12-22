import { logger } from "../utils/logger.js";
import { redactErrorForLog } from "../utils/log-redact.js";
import {
  type ClaudeQuotaEvidence,
  getQuotaRoutingState,
  loadClaudeQuotaEvidence,
  recordProtectionNoticeOutcome,
  recordQuotaNoticeOutcome,
  refreshClaudeQuotaProtection as refreshProtectionState,
} from "../settings/manager.js";
import { getGeneralQuotaTarget } from "./general-notice-wiring.js";
import type { GeneralQuotaTarget } from "./general-notice.js";
import { renderProtectionNotice } from "./general-notice-render.js";

export type GeneralQuotaSend = (target: GeneralQuotaTarget, text: string) => Promise<void>;

let activeSender: GeneralQuotaSend | undefined;
let recoveryTimer: ReturnType<typeof setTimeout> | undefined;
/** Largest delay Node's setTimeout honors (2^31 - 1 ms). Larger values fire after 1 ms. */
const MAX_TIMEOUT_MS = 2_147_483_647;

/** Installs the Telegram sender used by the protection path. Tests pass a fake sink. */
export function setGeneralQuotaSender(send: GeneralQuotaSend | undefined): void {
  activeSender = send;
}

/**
 * Delivers the pending protection notice once through the explicit General target. Same
 * claim/record semantics as profile notices: no target records target-unconfigured and sends nothing.
 */
export async function flushGeneralQuotaNotice(): Promise<void> {
  const target = getGeneralQuotaTarget();
  if (!target) {
    // Unconfigured target: record it and keep the pending notice, so nothing is sent or rerouted.
    await recordQuotaNoticeOutcome({ status: "target-unconfigured" });
    return;
  }
  if (!activeSender) return;
  const claim = await recordProtectionNoticeOutcome({ claim: true });
  if (claim.kind !== "claimed") return;
  try {
    await activeSender(target, renderProtectionNotice(claim.pending));
  } catch (error) {
    logger.warn("[Quota] General protection notice failed; not rerouted", redactErrorForLog(error));
    await recordProtectionNoticeOutcome({ status: "failed" });
    return;
  }
  await recordProtectionNoticeOutcome({ status: "sent", deliveredId: claim.pending.id });
}

/**
 * Dispatch-time refresh: applies a fresh reading (or fail-closed unknown), then delivers any new
 * protection notice and re-arms the single recovery timer for the current reset.
 */
export async function refreshClaudeQuotaProtection(
  loadEvidence: () => Promise<ClaudeQuotaEvidence> = loadClaudeQuotaEvidence,
  now: number = Date.now(),
): Promise<void> {
  await refreshProtectionState(loadEvidence, now);
  await flushGeneralQuotaNotice();
  armClaudeQuotaRecoveryTimer(now);
}

/**
 * Keeps exactly one recovery timer, armed at the earliest recorded reset of active protection.
 * Re-arming cancels the previous timer, so repeated calls never stack. The timer fires a fresh
 * reading through the adapter; restoration still needs a complete >30% reading (AC-7).
 */
export function armClaudeQuotaRecoveryTimer(now: number = Date.now()): void {
  if (recoveryTimer) {
    clearTimeout(recoveryTimer);
    recoveryTimer = undefined;
  }
  const protection = getQuotaRoutingState().protection;
  if (!protection?.active) return;
  const resets = Object.values(protection.resetAt).filter((resetAt) => resetAt > now);
  if (resets.length === 0) return;
  const delayMs = Math.max(0, Math.min(...resets) - now);
  // L1: Node resets delays above MAX_TIMEOUT_MS to 1 ms, so a far reset is reached in capped steps.
  // Source: nodejs.org/api/timers.html (setTimeout). Registered in wiki safety-limits as L-23.
  const stepMs = Math.min(delayMs, MAX_TIMEOUT_MS);
  recoveryTimer = setTimeout(() => {
    recoveryTimer = undefined;
    if (stepMs < delayMs) {
      armClaudeQuotaRecoveryTimer(Date.now());
      return;
    }
    void refreshClaudeQuotaProtection(loadClaudeQuotaEvidence, Date.now()).catch((error: unknown) => {
      logger.warn("[Quota] Timed recovery recheck failed; protection stays", redactErrorForLog(error));
    });
  }, stepMs);
}
