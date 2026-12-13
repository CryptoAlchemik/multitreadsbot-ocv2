import { logger } from "../utils/logger.js";
import { withTimeout } from "../utils/with-timeout.js";

// L-28: first probe interval, doubled after each failure up to the max. pending-user.
export const RECOVERY_PROBE_INITIAL_INTERVAL_MS = 10_000;
export const RECOVERY_PROBE_MAX_INTERVAL_MS = 60_000;
// L-29: timeout of one probe; a hung probe counts as a failure. pending-user.
export const RECOVERY_PROBE_TIMEOUT_MS = 5_000;
// L-30: consecutive successful probes that declare recovery. pending-user.
export const RECOVERY_SUCCESS_THRESHOLD = 2;
// L-27: an outage with an empty queue is closed after this long without new entries. pending-user.
export const RECOVERY_IDLE_OUTAGE_TTL_MS = 24 * 60 * 60 * 1000;

export interface RecoveryMonitorDeps {
  probe: (serverId: string) => Promise<boolean>;
  hasPending: (serverId: string) => boolean;
  onRecovered: (serverId: string) => Promise<void>;
  /** Called when an outage with an empty queue ends by the idle TTL, without a recovery. */
  onIdleClosed?: (serverId: string) => void;
  now?: () => number;
}

export interface RecoveryMonitor {
  noteOutage(serverId: string): void;
  isOutageOpen(serverId: string): boolean;
  checkNow(serverId: string): Promise<void>;
  /** SSE `server.connected`: only a hint to probe now, never proof of recovery. */
  hint(serverId: string): Promise<void>;
  stop(): void;
}

interface OutageState {
  successes: number;
  interval: number;
  lastActivity: number;
  timer?: ReturnType<typeof setTimeout>;
  inFlight?: Promise<void>;
}

export function createRecoveryMonitor(deps: RecoveryMonitorDeps): RecoveryMonitor {
  const now = deps.now ?? (() => Date.now());
  const outages = new Map<string, OutageState>();

  function close(serverId: string): void {
    const state = outages.get(serverId);
    if (state?.timer) {
      clearTimeout(state.timer);
    }
    outages.delete(serverId);
  }

  function schedule(serverId: string, state: OutageState): void {
    if (state.timer) {
      clearTimeout(state.timer);
    }
    state.timer = setTimeout(() => {
      state.timer = undefined;
      void checkNow(serverId);
    }, state.interval);
  }

  async function runProbe(serverId: string, state: OutageState): Promise<void> {
    let ok = false;
    try {
      ok = await withTimeout(() => deps.probe(serverId), RECOVERY_PROBE_TIMEOUT_MS);
    } catch (error) {
      logger.debug("[OfflineQueue] Recovery probe failed", { serverId, error });
    }
    if (outages.get(serverId) !== state) {
      return;
    }

    if (ok) {
      state.successes += 1;
      state.interval = RECOVERY_PROBE_INITIAL_INTERVAL_MS;
      if (state.successes >= RECOVERY_SUCCESS_THRESHOLD) {
        close(serverId);
        logger.info(`[OfflineQueue] OpenCode server ${serverId} recovered`);
        try {
          await deps.onRecovered(serverId);
        } catch (error) {
          logger.error("[OfflineQueue] Recovery handler failed", { serverId }, error);
        }
        return;
      }
    } else {
      state.successes = 0;
      state.interval = Math.min(state.interval * 2, RECOVERY_PROBE_MAX_INTERVAL_MS);
    }

    if (!deps.hasPending(serverId) && now() - state.lastActivity >= RECOVERY_IDLE_OUTAGE_TTL_MS) {
      logger.info(`[OfflineQueue] Outage of ${serverId} closed: queue empty for the idle TTL`);
      close(serverId);
      deps.onIdleClosed?.(serverId);
      return;
    }
    schedule(serverId, state);
  }

  function checkNow(serverId: string): Promise<void> {
    const state = outages.get(serverId);
    if (!state) {
      return Promise.resolve();
    }
    if (!state.inFlight) {
      state.inFlight = runProbe(serverId, state).finally(() => {
        state.inFlight = undefined;
      });
    }
    return state.inFlight;
  }

  return {
    noteOutage(serverId) {
      const existing = outages.get(serverId);
      if (existing) {
        existing.successes = 0;
        existing.lastActivity = now();
        return;
      }
      const state: OutageState = {
        successes: 0,
        interval: RECOVERY_PROBE_INITIAL_INTERVAL_MS,
        lastActivity: now(),
      };
      outages.set(serverId, state);
      schedule(serverId, state);
    },
    isOutageOpen: (serverId) => outages.has(serverId),
    checkNow,
    hint: checkNow,
    stop() {
      for (const serverId of [...outages.keys()]) {
        close(serverId);
      }
    },
  };
}
