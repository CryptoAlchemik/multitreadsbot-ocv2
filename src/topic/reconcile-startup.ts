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
import { logger } from "../utils/logger.js";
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
import { reconcileTopicBindings, type TopicBindingReconcileResult } from "./ledger.js";
import { createTopicBindingKey } from "./manager.js";

const lostBindingKeys = new Set<string>();

export interface SeedDeps {
  listBindings: () => TopicSessionBinding[];
}

/** True when the ledger says the topic was bound but neither settings nor reconcile restored it. */
export function isLostTopicBinding(chatId: number, threadId: number): boolean {
  return lostBindingKeys.has(createTopicLedgerKey(chatId, threadId));
}

/**
 * Journals every binding that has no ledger entry yet as `migrated` (source=settings).
 * Covers a missing ledger and bindings created before the ledger existed, so no topic
 * stays silent. It only journals: it never restores or changes a binding.
 */
export async function seedMissingTopicBindings(
  deps: SeedDeps,
  filePath: string = getTopicLedgerFilePath(),
): Promise<number> {
  const journaled = new Set(
    (await readTopicLedgerEntries(filePath)).map((entry) =>
      createTopicLedgerKey(entry.chatId, entry.threadId),
    ),
  );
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
 * Startup reconcile: seeds missing entries, loads the ledger snapshot and restores what
 * can be restored. Errors propagate to the caller, which logs them and keeps the bot running.
 */
export async function reconcileTopicBindingsOnStartup(): Promise<TopicBindingReconcileResult> {
  await flushTopicLedgerWrites();
  await seedMissingTopicBindings({
    listBindings: () => Object.values(getTopicSessionBindings()),
  });
  const entries: TopicLedgerEntry[] = await readTopicLedgerEntries();
  loadTopicLedgerSnapshot(entries);
  const result = await reconcileTopicBindings(entries, buildRuntimeDeps());
  lostBindingKeys.clear();
  for (const key of result.lost) {
    lostBindingKeys.add(key);
    logger.warn(`[TopicLedger] Topic binding lost and not restored: ${key}`);
  }
  return result;
}

/**
 * Gate-time restore for one topic whose last ledger event is a binding event.
 * Uses the same checks as startup reconcile. Returns true when the binding is back.
 */
export async function restoreLostTopicBinding(chatId: number, threadId: number): Promise<boolean> {
  const last = getTopicLedgerLastEvent(chatId, threadId);
  if (!last) {
    return false;
  }
  const result = await reconcileTopicBindings([last], buildRuntimeDeps());
  if (result.restored.length > 0) {
    return true;
  }
  const key = createTopicLedgerKey(chatId, threadId);
  lostBindingKeys.add(key);
  logger.warn(`[TopicLedger] Topic binding lost and not restored: ${key}`);
  return false;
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
    isSessionAlive: async (serverId: string, sessionId: string) => {
      try {
        const { client } = await getClientForServer(serverId);
        await client.session.get({ sessionID: sessionId });
        return true;
      } catch {
        return false;
      }
    },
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
