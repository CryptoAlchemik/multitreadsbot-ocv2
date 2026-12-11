import {
  TOPIC_SESSION_STATUS,
  TopicSessionBinding,
  TopicSessionStatus,
  clearTopicSessionBinding,
  getCurrentProject,
  getScopedSessions,
  findTopicSessionBindingByScopeKey,
  findTopicSessionBindingByServerAndSessionId,
  findTopicSessionBindingBySessionId,
  getTopicSessionBinding,
  getTopicSessionBindings,
  getTopicSessionBindingsByChat,
  setTopicSessionBinding,
  updateTopicSessionBindingStatus,
  getDeliveryOrigin,
  persistDeliveryOrigin,
  type DeliveryOrigin,
} from "../settings/manager.js";
import { getScopeForSession } from "../session/manager.js";
import { SCOPE_CONTEXT, getScopeFromKey } from "../bot/scope.js";
import { logger } from "../utils/logger.js";
import { recordTopicLedgerEvent, TOPIC_LEDGER_EVENT } from "../settings/topic-ledger.js";

const BINDING_KEY_SEPARATOR = ":";
let hydratedFromScopedSessions = false;

export interface TopicBindingInput {
  serverId: string;
  scopeKey: string;
  chatId: number;
  threadId: number;
  sessionId: string;
  projectId: string;
  projectWorktree?: string;
  topicName?: string;
  status?: TopicSessionStatus;
}

export interface SessionRouteTarget {
  scopeKey: string;
  chatId: number;
  threadId: number | null;
}

export function getSessionDeliveryOrigin(
  serverId: string,
  sessionId: string,
): DeliveryOrigin | undefined {
  return getDeliveryOrigin(serverId, sessionId);
}

export function persistSessionDeliveryOrigin(origin: DeliveryOrigin): Promise<void> {
  return persistDeliveryOrigin(origin);
}

function nowTimestamp(): number {
  return Date.now();
}

export function createTopicBindingKey(chatId: number, threadId: number): string {
  return `${chatId}${BINDING_KEY_SEPARATOR}${threadId}`;
}

function buildBinding(
  input: TopicBindingInput,
  existing?: TopicSessionBinding,
): TopicSessionBinding {
  const timestamp = nowTimestamp();

  return {
    serverId: input.serverId,
    scopeKey: input.scopeKey,
    chatId: input.chatId,
    threadId: input.threadId,
    sessionId: input.sessionId,
    projectId: input.projectId,
    projectWorktree: input.projectWorktree,
    topicName: input.topicName,
    status: input.status ?? TOPIC_SESSION_STATUS.ACTIVE,
    createdAt: existing?.createdAt ?? timestamp,
    updatedAt: timestamp,
    closedAt: existing?.closedAt,
  };
}

function ensureTopicBindingsHydrated(): void {
  if (hydratedFromScopedSessions) {
    return;
  }

  hydratedFromScopedSessions = true;

  const scopedSessions = getScopedSessions();
  for (const [scopeKey, sessionInfo] of Object.entries(scopedSessions)) {
    const scope = getScopeFromKey(scopeKey);
    if (!scope || scope.context !== SCOPE_CONTEXT.GROUP_TOPIC || scope.threadId === null) {
      continue;
    }

    const bindingKey = createTopicBindingKey(scope.chatId, scope.threadId);
    const existingByTopic = getTopicSessionBinding(bindingKey);
    const project = getCurrentProject(scopeKey);
    if (!project) {
      continue;
    }

    const serverId = sessionInfo.serverId ?? project.serverId ?? "default";
    const existingBySession = findTopicSessionBindingByServerAndSessionId(serverId, sessionInfo.id);
    if (
      existingByTopic?.serverId === serverId &&
      existingByTopic.sessionId === sessionInfo.id &&
      existingByTopic.status !== TOPIC_SESSION_STATUS.ACTIVE
    ) {
      setTopicSessionBinding(bindingKey, {
        ...existingByTopic,
        status: TOPIC_SESSION_STATUS.ACTIVE,
        updatedAt: nowTimestamp(),
      });
      logger.info(
        `[TopicManager] Reactivated topic binding from scoped session: scope=${scopeKey}, session=${sessionInfo.id}`,
      );
      continue;
    }

    if (existingByTopic || existingBySession) {
      continue;
    }

    const timestamp = nowTimestamp();
    const hydratedBinding: TopicSessionBinding = {
      serverId,
      scopeKey,
      chatId: scope.chatId,
      threadId: scope.threadId,
      sessionId: sessionInfo.id,
      projectId: project.id,
      projectWorktree: project.worktree,
      topicName: undefined,
      status: TOPIC_SESSION_STATUS.ACTIVE,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    setTopicSessionBinding(bindingKey, hydratedBinding);
    logger.info(
      `[TopicManager] Hydrated binding from scoped session: scope=${scopeKey}, session=${sessionInfo.id}`,
    );
  }
}

export function registerTopicSessionBinding(input: TopicBindingInput): TopicSessionBinding {
  ensureTopicBindingsHydrated();

  const bindingKey = createTopicBindingKey(input.chatId, input.threadId);
  const existingByTopic = getTopicSessionBinding(bindingKey);

  if (existingByTopic && existingByTopic.sessionId !== input.sessionId) {
    throw new Error(
      `[TopicManager] Topic ${bindingKey} is already bound to session ${existingByTopic.sessionId}`,
    );
  }

  const existingBySession = findTopicSessionBindingByServerAndSessionId(
    input.serverId,
    input.sessionId,
  );
  if (existingBySession) {
    const existingBySessionKey = createTopicBindingKey(
      existingBySession.chatId,
      existingBySession.threadId,
    );
    if (existingBySessionKey !== bindingKey) {
      recordTopicLedgerEvent({
        event: TOPIC_LEDGER_EVENT.UNBOUND,
        chatId: existingBySession.chatId,
        threadId: existingBySession.threadId,
        serverId: input.serverId,
        sessionId: input.sessionId,
        projectId: existingBySession.projectId,
        projectWorktree: existingBySession.projectWorktree,
        source: "runtime",
        reason: "rebound_away",
        movedToChatId: input.chatId,
        movedToThreadId: input.threadId,
      });
      clearTopicSessionBinding(existingBySessionKey, "rebound_away");
      logger.warn(
        `[TopicManager] Rebinding session ${input.sessionId} from topic ${existingBySessionKey} to ${bindingKey}`,
      );
    }
  }

  const nextBinding = buildBinding(input, existingByTopic);
  setTopicSessionBinding(bindingKey, nextBinding);

  logger.info(
    `[TopicManager] Registered topic binding: scope=${nextBinding.scopeKey}, session=${nextBinding.sessionId}, status=${nextBinding.status}`,
  );

  return nextBinding;
}

export function getTopicBinding(chatId: number, threadId: number): TopicSessionBinding | undefined {
  ensureTopicBindingsHydrated();
  return getTopicSessionBinding(createTopicBindingKey(chatId, threadId));
}

export function getTopicBindingByScopeKey(scopeKey: string): TopicSessionBinding | undefined {
  ensureTopicBindingsHydrated();
  return findTopicSessionBindingByScopeKey(scopeKey);
}

export function getTopicBindingBySessionId(
  serverId: string,
  sessionId: string,
): TopicSessionBinding | undefined;
export function getTopicBindingBySessionId(sessionId: string): TopicSessionBinding | undefined;
export function getTopicBindingBySessionId(
  serverIdOrSessionId: string,
  sessionId?: string,
): TopicSessionBinding | undefined {
  ensureTopicBindingsHydrated();
  return sessionId
    ? findTopicSessionBindingByServerAndSessionId(serverIdOrSessionId, sessionId)
    : findTopicSessionBindingBySessionId(serverIdOrSessionId);
}

export function getTopicBindingsByChat(chatId: number): TopicSessionBinding[] {
  ensureTopicBindingsHydrated();
  return getTopicSessionBindingsByChat(chatId);
}

export function listAllTopicBindings(): TopicSessionBinding[] {
  ensureTopicBindingsHydrated();
  return Object.values(getTopicSessionBindings());
}

export function updateTopicBindingStatus(
  chatId: number,
  threadId: number,
  status: TopicSessionStatus,
): void {
  ensureTopicBindingsHydrated();
  const bindingKey = createTopicBindingKey(chatId, threadId);
  updateTopicSessionBindingStatus(bindingKey, status);
}

export function updateTopicBindingStatusBySessionId(
  serverId: string,
  sessionId: string,
  status: TopicSessionStatus,
): void {
  ensureTopicBindingsHydrated();
  const binding = findTopicSessionBindingByServerAndSessionId(serverId, sessionId);
  if (!binding) {
    return;
  }

  updateTopicSessionBindingStatus(createTopicBindingKey(binding.chatId, binding.threadId), status);
}

export function updateTopicBindingNameBySessionId(
  serverId: string,
  sessionId: string,
  topicName: string,
): void {
  ensureTopicBindingsHydrated();

  const binding = findTopicSessionBindingByServerAndSessionId(serverId, sessionId);
  if (!binding) {
    return;
  }

  const bindingKey = createTopicBindingKey(binding.chatId, binding.threadId);
  const nextBinding: TopicSessionBinding = {
    ...binding,
    topicName,
    updatedAt: nowTimestamp(),
  };

  setTopicSessionBinding(bindingKey, nextBinding);
}

export function updateTopicBindingProjectByScopeKey(
  scopeKey: string,
  projectId: string,
  projectWorktree: string,
): void {
  ensureTopicBindingsHydrated();

  const binding = findTopicSessionBindingByScopeKey(scopeKey);
  if (!binding) {
    return;
  }

  setTopicSessionBinding(createTopicBindingKey(binding.chatId, binding.threadId), {
    ...binding,
    projectId,
    projectWorktree,
    updatedAt: nowTimestamp(),
  });
}

export function removeTopicBinding(chatId: number, threadId: number, reason: string = "end_command"): void {
  ensureTopicBindingsHydrated();
  clearTopicSessionBinding(createTopicBindingKey(chatId, threadId), reason);
}

export function getSessionRouteTarget(sessionId: string): SessionRouteTarget | null;
export function getSessionRouteTarget(
  serverId: string,
  sessionId: string,
): SessionRouteTarget | null;
export function getSessionRouteTarget(
  serverIdOrSessionId: string,
  sessionId?: string,
): SessionRouteTarget | null {
  ensureTopicBindingsHydrated();
  const resolvedSessionId = sessionId ?? serverIdOrSessionId;
  const serverId = sessionId ? serverIdOrSessionId : undefined;
  const binding = sessionId
    ? findTopicSessionBindingByServerAndSessionId(serverIdOrSessionId, sessionId)
    : findTopicSessionBindingBySessionId(serverIdOrSessionId);
  return getSessionRouteTargetForBinding(binding, resolvedSessionId, serverId);
}

function getSessionRouteTargetForBinding(
  binding: TopicSessionBinding | undefined,
  sessionId: string,
  serverId?: string,
): SessionRouteTarget | null {
  if (serverId) {
    const origin = getDeliveryOrigin(serverId, sessionId);
    if (origin) {
      const scope = origin.scopeKey ? getScopeFromKey(origin.scopeKey) : undefined;
      if (origin.scopeKey && !scope) return null;
      return { scopeKey: scope?.key ?? "", chatId: origin.chatId, threadId: origin.threadId };
    }
  }

  if (binding) {
    return {
      scopeKey: binding.scopeKey,
      chatId: binding.chatId,
      threadId: binding.threadId,
    };
  }

  if (serverId) {
    return null;
  }

  const scopeKey = getScopeForSession(sessionId);
  if (!scopeKey) {
    return null;
  }

  const scope = getScopeFromKey(scopeKey);
  if (!scope) {
    return null;
  }

  return {
    scopeKey,
    chatId: scope.chatId,
    threadId: scope.threadId,
  };
}
