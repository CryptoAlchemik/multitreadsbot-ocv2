import { logger } from "../utils/logger.js";
import { getProjectTag, TOPIC_SESSION_STATUS } from "../settings/manager.js";
import {
  getTopicBindingBySessionId,
  listAllTopicBindings,
  updateTopicBindingNameBySessionId,
} from "./manager.js";
import { formatTopicTitle, stripTopicTag } from "./title-format.js";
import { getTelegramRetryAfterMs } from "../bot/utils/send-with-markdown-fallback.js";
import { getClientForServer } from "../server/client-scope.js";

interface TopicEditApi {
  editForumTopic: (
    chatId: number,
    messageThreadId: number,
    payload: { name: string },
  ) => Promise<unknown>;
}

export interface RetagProjectTopicsResult {
  updated: number;
  failed: number;
}

const MAX_RATE_LIMIT_RETRIES = 3;
const MAX_RETRY_AFTER_MS = 30_000;
const SESSION_LOOKUP_TIMEOUT_MS = 5_000;

async function editTopicName(
  api: TopicEditApi,
  chatId: number,
  threadId: number,
  topicName: string,
  sessionId: string,
): Promise<boolean> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await api.editForumTopic(chatId, threadId, { name: topicName });
      return true;
    } catch (error) {
      if (error instanceof Error && error.message.includes("TOPIC_NOT_MODIFIED")) {
        return false;
      }

      const retryAfterMs = getTelegramRetryAfterMs(error);
      if (!retryAfterMs || attempt >= MAX_RATE_LIMIT_RETRIES || retryAfterMs > MAX_RETRY_AFTER_MS) {
        throw error;
      }

      logger.info(
        `[TopicTitle] Telegram rate limit; retrying topic title sync in ${retryAfterMs}ms`,
        {
          sessionId,
        },
      );
      await new Promise((resolve) => setTimeout(resolve, retryAfterMs + 100));
    }
  }
}

export async function syncTopicTitleForSession(
  api: TopicEditApi,
  serverId: string,
  sessionId: string,
  sessionTitle: string,
): Promise<boolean> {
  const binding = getTopicBindingBySessionId(serverId, sessionId);
  if (!binding) {
    return false;
  }

  const tag = binding.projectWorktree
    ? getProjectTag(binding.serverId ?? serverId, binding.projectWorktree)
    : undefined;
  const topicName = formatTopicTitle(sessionTitle, undefined, tag);
  if (!topicName || binding.topicName === topicName) {
    return false;
  }

  const edited = await editTopicName(api, binding.chatId, binding.threadId, topicName, sessionId);
  updateTopicBindingNameBySessionId(serverId, sessionId, topicName);
  if (!edited) {
    return false;
  }

  logger.info(
    `[TopicTitle] Synced topic title for session ${sessionId}: thread=${binding.threadId}, title=${topicName}`,
  );

  return true;
}

async function resolveSessionTitle(
  serverId: string,
  sessionId: string,
  fallbackTopicName: string | undefined,
  previousTag: string | undefined,
): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const lookup = (async () => {
      const { client } = await getClientForServer(serverId);
      return await client.session.get({ sessionID: sessionId });
    })();
    lookup.catch(() => {});
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("Session title lookup timed out")),
        SESSION_LOOKUP_TIMEOUT_MS,
      );
    });
    const session = await Promise.race([lookup, timeout]);
    if (session.title?.trim()) {
      return session.title;
    }
  } catch (error) {
    logger.debug(`[TopicTitle] Could not load session title for ${sessionId}`, error);
  } finally {
    clearTimeout(timer);
  }

  return stripTopicTag(fallbackTopicName ?? "", previousTag);
}

export async function retagProjectTopics(
  api: TopicEditApi,
  serverId: string,
  projectWorktree: string,
  previousTag: string | undefined,
  nextTag: string | undefined,
): Promise<RetagProjectTopicsResult> {
  const bindings = listAllTopicBindings().filter(
    (binding) =>
      binding.status === TOPIC_SESSION_STATUS.ACTIVE &&
      binding.projectWorktree === projectWorktree &&
      (binding.serverId ?? "default") === serverId,
  );
  const result: RetagProjectTopicsResult = { updated: 0, failed: 0 };

  for (const binding of bindings) {
    try {
      const sessionTitle = await resolveSessionTitle(
        serverId,
        binding.sessionId,
        binding.topicName,
        previousTag,
      );
      const topicName = formatTopicTitle(sessionTitle, undefined, nextTag);
      if (binding.topicName !== topicName) {
        await editTopicName(api, binding.chatId, binding.threadId, topicName, binding.sessionId);
        updateTopicBindingNameBySessionId(serverId, binding.sessionId, topicName);
        result.updated += 1;
      }
    } catch (error) {
      result.failed += 1;
      logger.warn(
        `[TopicTitle] Failed to retag topic: session=${binding.sessionId}, thread=${binding.threadId}`,
        error,
      );
    }
  }

  return result;
}
