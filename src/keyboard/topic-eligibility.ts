import { parseScopeKey, SCOPE_CONTEXT } from "../bot/scope.js";
import {
  findTopicSessionBindingByScopeKey,
  getDevopsSettings,
  getOrchestratorSettings,
  getScheduledTaskTopics,
  getTranscribeSettings,
  hasScopeSettings,
} from "../settings/manager.js";
import { getBookByThread } from "../book/progress.js";

export function isScopeEligibleForReplyKeyboard(scopeKey: string): boolean {
  const parsed = parseScopeKey(scopeKey);
  if (!parsed) {
    return false;
  }

  if (parsed.context === SCOPE_CONTEXT.DM || parsed.context === SCOPE_CONTEXT.GROUP_GENERAL) {
    return true;
  }

  if (parsed.context !== SCOPE_CONTEXT.GROUP_TOPIC || typeof parsed.threadId !== "number") {
    return false;
  }

  const threadId = parsed.threadId;
  const devops = getDevopsSettings();
  const transcribe = getTranscribeSettings();
  const scheduled = getScheduledTaskTopics();
  if (
    (devops.chatId === parsed.chatId && devops.threadId === threadId) ||
    (transcribe.chatId === parsed.chatId && transcribe.threadId === threadId) ||
    scheduled.some((topic) => topic.chatId === parsed.chatId && topic.threadId === threadId) ||
    getBookByThread(parsed.chatId, threadId)
  ) {
    return false;
  }

  const orchestrator = getOrchestratorSettings();
  return (
    (orchestrator.chatId === parsed.chatId && orchestrator.threadId === threadId) ||
    Boolean(findTopicSessionBindingByScopeKey(scopeKey) || hasScopeSettings(scopeKey))
  );
}
