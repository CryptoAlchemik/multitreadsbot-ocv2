import {
  appendTopicLedgerEntry,
  createTopicLedgerKey,
  flushTopicLedgerWrites,
  getTopicLedgerFilePath,
  getTopicLedgerLastEvent,
  loadTopicLedgerSnapshot,
  readTopicLedgerEntries,
  TOPIC_LEDGER_EVENT,
  type TopicLedgerEntry,
} from "../settings/topic-ledger.js";
import { isSessionNotFoundError } from "@opencode/client";
import { logger } from "../utils/logger.js";
import { withTimeout } from "../utils/with-timeout.js";
import {
  findTopicSessionBindingBySessionId,
  getScopedSessions,
  getTopicSessionBindings,
  setTopicSessionBinding,
  TOPIC_SESSION_STATUS,
  type TopicSessionBinding,
} from "../settings/manager.js";
import { createScopeKeyFromParams, SCOPE_CONTEXT } from "../bot/scope.js";
import { getClientForServer } from "../server/client-scope.js";
import {
  reconcileTopicBindings,
  type SessionLiveness,
  type TopicBindingReconcileResult,
} from "./ledger.js";
import { createTopicBindingKey } from "./manager.js";

export interface SeedDeps {
  listBindings: () => TopicSessionBinding[];
}

/**
 * Liveness check timeout. Reuses the value the permission recovery already applies to
 * session lookups (src/bot/permission-recovery.ts, REQUEST_TIMEOUT_MS). Registered in
 * safety-limits as pending-user: confirm or replace it.
 */
const SESSION_LIVENESS_TIMEOUT_MS = 5_000;

/**
 * Journals every live binding that has no ledger entry yet as `migrated` (source=settings).
 * Only journals: it never restores or changes a binding.
 */
export async function seedMissingTopicBindings(
  deps: SeedDeps,
  filePath: string = getTopicLedgerFilePath(),
): Promise<number> {
  const journaled = await journaledKeys(filePath);
  const missing = deps
    .listBindings()
    .filter((binding) => !journaled.has(createTopicLedgerKey(binding.chatId, binding.threadId)));
  for (const binding of missing) {
    await appendTopicLedgerEntry(
      {
        event: TOPIC_LEDGER_EVENT.MIGRATED,
        chatId: binding.chatId,
        threadId: binding.threadId,
        serverId: binding.serverId ?? "default",
        sessionId: binding.sessionId,
        projectId: binding.projectId,
        projectWorktree: binding.projectWorktree,
        source: "settings",
      },
      filePath,
    );
  }
  if (missing.length > 0) {
    logger.info(`[TopicLedger] Journaled ${missing.length} binding(s) without a ledger entry`);
  }
  return missing.length;
}

/**
 * Journals bindings found in a backup file as `historical`. That event is never restorable
 * (D-05), so a stale backup cannot bring a topic back or bind a session to two topics.
 */
export async function seedHistoricalTopicBindings(
  bindings: readonly TopicSessionBinding[],
  filePath: string,
  source: string,
): Promise<number> {
  const journaled = await journaledKeys(filePath);
  let written = 0;
  for (const binding of bindings) {
    if (journaled.has(createTopicLedgerKey(binding.chatId, binding.threadId))) {
      continue;
    }
    await appendTopicLedgerEntry(
      {
        event: TOPIC_LEDGER_EVENT.HISTORICAL,
        chatId: binding.chatId,
        threadId: binding.threadId,
        serverId: binding.serverId ?? "default",
        sessionId: binding.sessionId,
        projectId: binding.projectId,
        projectWorktree: binding.projectWorktree,
        source,
      },
      filePath,
    );
    written += 1;
  }
  return written;
}

async function journaledKeys(filePath: string): Promise<Set<string>> {
  return new Set(
    (await readTopicLedgerEntries(filePath)).map((entry) =>
      createTopicLedgerKey(entry.chatId, entry.threadId),
    ),
  );
}

/**
 * Startup reconcile. The snapshot is loaded first and always, so a failing seed or read cannot
 * leave the gate without data (D-04). A failed seed is logged as ERROR and startup continues.
 * Errors from the reconcile itself propagate to the caller, which logs them as WARN.
 */
export async function reconcileTopicBindingsOnStartup(): Promise<TopicBindingReconcileResult> {
  await flushTopicLedgerWrites();
  await runTopicLedgerReconcileForTest({
    seed: () =>
      seedMissingTopicBindings({ listBindings: () => Object.values(getTopicSessionBindings()) }),
    read: () => readTopicLedgerEntries(),
  });
  return reconcileLoadedSnapshot();
}

/** Ordering seam used by tests: the snapshot is loaded even when seed throws. */
export async function runTopicLedgerReconcileForTest(steps: {
  seed: () => Promise<unknown>;
  read: () => Promise<TopicLedgerEntry[]>;
}): Promise<void> {
  try {
    await steps.seed();
  } catch (error) {
    logger.error("[TopicLedger] Seeding failed; the snapshot is still loaded", error);
  }
  const entries = await steps.read();
  loadTopicLedgerSnapshot(entries);
}

async function reconcileLoadedSnapshot(): Promise<TopicBindingReconcileResult> {
  const entries = await readTopicLedgerEntries();
  const result = await reconcileTopicBindings(entries, buildRuntimeDeps());
  for (const key of result.lost) {
    logger.warn(`[TopicLedger] Topic binding lost and not restored: ${key}`);
  }
  for (const key of result.unknown) {
    logger.warn(`[TopicLedger] Session liveness unknown, not restored and not lost; retried at next start: ${key}`);
  }
  return result;
}

/**
 * Gate-time restore for one topic whose last ledger event is a binding event.
 * Uses the same checks as startup reconcile. Returns true when the binding is back.
 */
export async function restoreLostTopicBinding(
  chatId: number,
  threadId: number,
): Promise<"restored" | "lost" | "unknown"> {
  const last = getTopicLedgerLastEvent(chatId, threadId);
  if (!last) {
    return "lost";
  }
  const result = await reconcileTopicBindings([last], buildRuntimeDeps());
  const key = createTopicLedgerKey(chatId, threadId);
  if (result.restored.length > 0) {
    return "restored";
  }
  if (result.unknown.length > 0) {
    logger.warn(`[TopicLedger] Session liveness unknown for ${key}; not restored, will retry on the next message`);
    return "unknown";
  }
  logger.warn(`[TopicLedger] Topic binding not restored: ${key}`);
  return "lost";
}

/** Distinguishes "session not found" (false) from an unreachable server or timeout ("unknown"). */
export async function checkSessionLiveness(
  serverId: string,
  sessionId: string,
): Promise<SessionLiveness> {
  try {
    const { client } = await withTimeout(
      () => getClientForServer(serverId),
      SESSION_LIVENESS_TIMEOUT_MS,
    );
    await withTimeout(
      (signal) => client.session.get({ sessionID: sessionId }, { signal }),
      SESSION_LIVENESS_TIMEOUT_MS,
    );
    return true;
  } catch (error) {
    if (isSessionNotFoundError(error)) {
      return false;
    }
    logger.warn(`[TopicLedger] Session liveness check unavailable for ${sessionId}`, error);
    return "unknown";
  }
}

function buildRuntimeDeps() {
  return {
    getBinding: (key: string) => getTopicSessionBindings()[key],
    getScopedSessionId: (key: string) => {
      const [chatId, threadId] = key.split(":").map(Number);
      const scopeKey = createScopeKeyFromParams({
        chatId,
        threadId,
        context: SCOPE_CONTEXT.GROUP_TOPIC,
      });
      const session = getScopedSessions()[scopeKey];
      return session ? { id: session.id, serverId: session.serverId ?? "default" } : undefined;
    },
    getSessionBindingKey: (serverId: string, sessionId: string) => {
      const owner = findTopicSessionBindingBySessionId(sessionId);
      if (!owner || (owner.serverId ?? "default") !== serverId) {
        return undefined;
      }
      return createTopicBindingKey(owner.chatId, owner.threadId);
    },
    isSessionAlive: checkSessionLiveness,
    restoreBinding: (entry: TopicLedgerEntry) => {
      const bindingKey = createTopicBindingKey(entry.chatId, entry.threadId);
      const timestamp = Date.now();
      setTopicSessionBinding(
        bindingKey,
        {
          serverId: entry.serverId ?? "default",
          scopeKey: createScopeKeyFromParams({
            chatId: entry.chatId,
            threadId: entry.threadId,
            context: SCOPE_CONTEXT.GROUP_TOPIC,
          }),
          chatId: entry.chatId,
          threadId: entry.threadId,
          sessionId: entry.sessionId ?? "",
          projectId: entry.projectId ?? "",
          projectWorktree: entry.projectWorktree,
          status: TOPIC_SESSION_STATUS.ACTIVE,
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        TOPIC_LEDGER_EVENT.RESTORED,
      );
      logger.warn(`[TopicLedger] Restored lost binding: topic=${bindingKey}, session=${entry.sessionId}`);
    },
  };
}
