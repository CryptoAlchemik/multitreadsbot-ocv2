import {
  createTopicLedgerKey,
  TOPIC_LEDGER_EVENT,
  type TopicLedgerEntry,
} from "../settings/topic-ledger.js";

export interface LedgerScopedSession {
  id: string;
  serverId: string;
}

export interface TopicBindingReconcileDeps {
  getBinding: (key: string) => unknown;
  getScopedSessionId: (key: string) => LedgerScopedSession | undefined;
  /** Topic key that currently owns this session, if any. A session owned elsewhere is never restored here. */
  getSessionBindingKey: (serverId: string, sessionId: string) => string | undefined;
  /** true: alive. false: the server says the session does not exist. unknown: server unreachable or timed out. */
  isSessionAlive: (serverId: string, sessionId: string) => Promise<SessionLiveness>;
  restoreBinding: (entry: TopicLedgerEntry) => void;
}

export type SessionLiveness = boolean | "unknown";

export interface TopicBindingReconcileResult {
  restored: string[];
  lost: string[];
  /** Liveness could not be checked: neither restored nor lost; retried at the next start. */
  unknown: string[];
}

const BINDING_EVENTS: ReadonlySet<string> = new Set([
  TOPIC_LEDGER_EVENT.BOUND,
  TOPIC_LEDGER_EVENT.REBOUND,
  TOPIC_LEDGER_EVENT.MIGRATED,
  TOPIC_LEDGER_EVENT.RESTORED,
]);

/**
 * Compares the last ledger event per topic with the settings. A topic whose last event
 * says it was bound but whose binding is missing is either restored (same session alive)
 * or reported as lost. An explicit `unbound` with a reason is intentional and left alone.
 */
export async function reconcileTopicBindings(
  entries: readonly TopicLedgerEntry[],
  deps: TopicBindingReconcileDeps,
): Promise<TopicBindingReconcileResult> {
  const lastByKey = new Map<string, TopicLedgerEntry>();
  for (const entry of entries) {
    lastByKey.set(createTopicLedgerKey(entry.chatId, entry.threadId), entry);
  }

  const result: TopicBindingReconcileResult = { restored: [], lost: [], unknown: [] };
  for (const [key, last] of lastByKey) {
    if (!BINDING_EVENTS.has(last.event) || deps.getBinding(key) !== undefined) {
      continue;
    }
    if (last.sessionId === undefined || last.serverId === undefined) {
      result.lost.push(key);
      continue;
    }

    const scoped = deps.getScopedSessionId(key);
    const sameSession = scoped?.id === last.sessionId;
    const ownerKey = deps.getSessionBindingKey(last.serverId, last.sessionId);
    const ownedElsewhere = ownerKey !== undefined && ownerKey !== key;
    if (!sameSession || ownedElsewhere) {
      result.lost.push(key);
      continue;
    }
    const liveness = await deps.isSessionAlive(last.serverId, last.sessionId);
    if (liveness === "unknown") {
      result.unknown.push(key);
    } else if (liveness) {
      deps.restoreBinding(last);
      result.restored.push(key);
    } else {
      result.lost.push(key);
    }
  }
  return result;
}
