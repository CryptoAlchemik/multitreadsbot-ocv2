import path from "node:path";
import { InlineKeyboard, type Api, type Bot, type Context } from "grammy";
import { getDateLocale, t } from "../../i18n/index.js";
import { checkAvailability } from "../../opencode/availability.js";
import { getRuntimePaths } from "../../runtime/paths.js";
import { getClientForServer } from "../../server/client-scope.js";
import { getTopicBindingByScopeKey } from "../../topic/manager.js";
import {
  OFFLINE_QUEUE_FILE_NAME,
  OFFLINE_QUEUE_MAX_PER_THREAD,
  OFFLINE_QUEUE_MAX_TEXT_BYTES,
  OFFLINE_QUEUE_MAX_TOTAL,
  OfflinePromptQueue,
  type OfflineQueueEntry,
} from "../../topic/offline-queue.js";
import { createRecoveryMonitor, type RecoveryMonitor } from "../../topic/offline-recovery-monitor.js";
import { decideUnboundTopic, unboundReplyText } from "../../topic/unbound-gate.js";
import { logger } from "../../utils/logger.js";
import { processUserPrompt, type ProcessPromptDeps, type PromptSubmitOutcome } from "./prompt.js";

// L-31: preview entries in the recovery question and characters per entry. pending-user.
export const OFFLINE_QUESTION_PREVIEW_ENTRIES = 5;
export const OFFLINE_QUESTION_PREVIEW_CHARS = 120;
// L-32: wait for the submit outcome of one replayed entry; on timeout the entry stays queued. pending-user.
export const OFFLINE_REPLAY_OUTCOME_TIMEOUT_MS = 30_000;

const CALLBACK_PATTERN = /^oq:([sd]):(.*)$/;

export interface UnavailablePrompt {
  chatId: number;
  threadId: number;
  messageId: number;
  userId?: number;
  serverId: string;
  text: string;
  hasFiles: boolean;
}

export interface OfflineQueueInit {
  bot: Bot<Context>;
  promptDeps: ProcessPromptDeps;
  filePath?: string;
  probe?: (serverId: string) => Promise<boolean>;
}

interface Runtime {
  api: Api;
  promptDeps: ProcessPromptDeps;
  queue: OfflinePromptQueue;
  monitor: RecoveryMonitor;
  /** Thread alert message per `chatId:threadId`; edited with the queued count. */
  threadAlerts: Map<string, number>;
  replays: Set<Promise<void>>;
}

let runtime: Runtime | null = null;

const threadKey = (chatId: number, threadId: number): string => `${chatId}:${threadId}`;

async function sendToThread(api: Api, chatId: number, threadId: number, text: string): Promise<number | undefined> {
  try {
    const message = await api.sendMessage(chatId, text, { message_thread_id: threadId });
    return message.message_id;
  } catch (error) {
    logger.warn("[OfflineQueue] Failed to send a thread message", { chatId, threadId }, error);
    return undefined;
  }
}

export async function initOfflinePromptQueue(init: OfflineQueueInit): Promise<void> {
  const filePath =
    init.filePath ?? path.join(path.dirname(getRuntimePaths().settingsFilePath), OFFLINE_QUEUE_FILE_NAME);
  const queue = new OfflinePromptQueue(filePath);
  await queue.load();
  const probe =
    init.probe ?? (async (serverId: string) => checkAvailability((await getClientForServer(serverId)).client));
  const monitor = createRecoveryMonitor({
    probe,
    hasPending: (serverId) => queue.hasPending(serverId),
    onRecovered: handleOfflineQueueRecovered,
    // An idle-closed outage ends without recovery; drop its General-alert flag so the next outage alerts again.
    onIdleClosed: (serverId) => queue.clearGeneralAlert(serverId),
  });
  runtime = { api: init.bot.api, promptDeps: init.promptDeps, queue, monitor, threadAlerts: new Map(), replays: new Set() };
  for (const serverId of new Set(queue.list().map((entry) => entry.serverId))) {
    monitor.noteOutage(serverId);
  }
  logger.info(`[OfflineQueue] Loaded ${queue.list().length} queued prompt(s)`);
}

export function stopOfflinePromptQueue(): void {
  runtime?.monitor.stop();
}

export function getOfflinePromptQueue(): OfflinePromptQueue | null {
  return runtime?.queue ?? null;
}

/** SSE `server.connected`: probe now; never treated as recovery by itself. */
export function hintOfflineQueueServerConnected(serverId: string): void {
  void runtime?.monitor.hint(serverId);
}

/**
 * Takes over a prompt that could not reach OpenCode. Returns false when the queue is not running,
 * so the caller keeps its old error path.
 */
export async function queueUnavailablePrompt(api: Api, prompt: UnavailablePrompt): Promise<boolean> {
  const state = runtime;
  if (!state) {
    return false;
  }
  const { chatId, threadId } = prompt;
  if (prompt.hasFiles) {
    await sendToThread(api, chatId, threadId, t("offline_queue.media_not_saved"));
    return true;
  }

  const result = await state.queue.enqueue(prompt);
  if (result.status !== "queued" && result.status !== "duplicate") {
    const refusal = {
      too_long: t("offline_queue.not_saved_too_long", { limit: OFFLINE_QUEUE_MAX_TEXT_BYTES }),
      thread_full: t("offline_queue.not_saved_thread_full", { limit: OFFLINE_QUEUE_MAX_PER_THREAD }),
      queue_full: t("offline_queue.not_saved_queue_full", { limit: OFFLINE_QUEUE_MAX_TOTAL }),
      persist_failed: t("offline_queue.not_saved_persist_failed"),
    }[result.status];
    await sendToThread(api, chatId, threadId, refusal);
    return true;
  }

  state.monitor.noteOutage(prompt.serverId);
  if (result.status === "duplicate") {
    return true;
  }
  logger.warn(`[OfflineQueue] Prompt queued: OpenCode server ${prompt.serverId} unavailable`, { chatId, threadId });

  const count = state.queue.forThread(chatId, threadId).length;
  const key = threadKey(chatId, threadId);
  const alertId = state.threadAlerts.get(key);
  const alertText = t("offline_queue.alert_thread", { count });
  if (alertId === undefined) {
    const sentId = await sendToThread(api, chatId, threadId, alertText);
    if (sentId !== undefined) {
      state.threadAlerts.set(key, sentId);
    }
  } else {
    await api.editMessageText(chatId, alertId, alertText).catch((error: unknown) => {
      logger.debug("[OfflineQueue] Alert counter edit failed", error);
    });
  }

  if (!state.queue.isGeneralAlerted(prompt.serverId)) {
    state.queue.markGeneralAlerted(prompt.serverId);
    await api
      .sendMessage(chatId, t("offline_queue.alert_general", { server: prompt.serverId }))
      .catch((error: unknown) => logger.warn("[OfflineQueue] Failed to send the General alert", error));
  }
  return true;
}

function forgetEmptyThreadAlert(state: Runtime, chatId: number, threadId: number): void {
  if (state.queue.forThread(chatId, threadId).length === 0) {
    state.threadAlerts.delete(threadKey(chatId, threadId));
  }
}

function groupByThread(entries: readonly OfflineQueueEntry[]): OfflineQueueEntry[][] {
  const groups = new Map<string, OfflineQueueEntry[]>();
  for (const entry of entries) {
    const key = threadKey(entry.chatId, entry.threadId);
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  return [...groups.values()];
}

function renderQuestion(entries: readonly OfflineQueueEntry[], topic: string): string {
  const time = new Intl.DateTimeFormat(getDateLocale(), { hour: "2-digit", minute: "2-digit" });
  const lines = entries.slice(0, OFFLINE_QUESTION_PREVIEW_ENTRIES).map((entry) => {
    const text =
      entry.text.length > OFFLINE_QUESTION_PREVIEW_CHARS
        ? `${entry.text.slice(0, OFFLINE_QUESTION_PREVIEW_CHARS)}…`
        : entry.text;
    return t("offline_queue.question_item", { time: time.format(entry.ts), text });
  });
  const rest = entries.length - OFFLINE_QUESTION_PREVIEW_ENTRIES;
  if (rest > 0) {
    lines.push(t("offline_queue.question_more", { count: rest }));
  }
  return [t("offline_queue.recovered_question", { topic, count: entries.length }), ...lines].join("\n");
}

/** Recovery of a server: drops expired entries, re-runs the gate for lost threads and asks each thread once. */
export async function handleOfflineQueueRecovered(serverId: string): Promise<void> {
  const state = runtime;
  if (!state) {
    return;
  }
  const { api, queue } = state;
  queue.clearGeneralAlert(serverId);

  for (const group of groupByThread(queue.takeExpired(serverId))) {
    const { chatId, threadId } = group[0]!;
    await sendToThread(api, chatId, threadId, t("offline_queue.expired", { count: group.length }));
    forgetEmptyThreadAlert(state, chatId, threadId);
  }

  const pending = queue.list().filter((entry) => entry.serverId === serverId && entry.status === "queued");
  for (const group of groupByThread(pending)) {
    const { chatId, threadId } = group[0]!;
    let binding = getTopicBindingByScopeKey(threadKey(chatId, threadId));
    if (!binding) {
      const decision = await decideUnboundTopic(chatId, threadId);
      if (decision === "unavailable") {
        state.monitor.noteOutage(serverId);
        continue;
      }
      if (decision !== "restored") {
        queue.remove(group.map((entry) => entry.id));
        forgetEmptyThreadAlert(state, chatId, threadId);
        if (decision !== "silent") {
          await sendToThread(api, chatId, threadId, unboundReplyText(chatId, threadId));
        }
        continue;
      }
      binding = getTopicBindingByScopeKey(threadKey(chatId, threadId));
    }

    const ask = queue.beginAsk(chatId, threadId);
    if (!ask) {
      continue;
    }
    const keyboard = new InlineKeyboard()
      .text(t("offline_queue.btn_send"), `oq:s:${ask.askId}`)
      .text(t("offline_queue.btn_discard"), `oq:d:${ask.askId}`);
    const text = renderQuestion(ask.entries, binding?.topicName ?? `#${threadId}`);
    try {
      const message = await api.sendMessage(chatId, text, { message_thread_id: threadId, reply_markup: keyboard });
      queue.setAskMessageId(ask.askId, message.message_id);
    } catch (error) {
      logger.warn("[OfflineQueue] Failed to send the recovery question", { chatId, threadId }, error);
      queue.requeue(ask.entries.map((entry) => entry.id));
    }
  }
}

function waitForOutcome(
  ctx: Context,
  state: Runtime,
  entry: OfflineQueueEntry,
): Promise<PromptSubmitOutcome | "rejected" | "timeout"> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve("timeout"), OFFLINE_REPLAY_OUTCOME_TIMEOUT_MS);
    const settle = (outcome: PromptSubmitOutcome | "rejected" | "timeout"): void => {
      clearTimeout(timer);
      resolve(outcome);
    };
    processUserPrompt(ctx, entry.text, state.promptDeps, [], {
      replay: { messageId: entry.messageId },
      onSubmitOutcome: settle,
    }).then(
      (accepted) => {
        if (!accepted) {
          settle("rejected");
        }
      },
      (error: unknown) => {
        logger.error("[OfflineQueue] Replay failed", { id: entry.id }, error);
        settle("failed");
      },
    );
  });
}

async function replay(ctx: Context, state: Runtime, entries: OfflineQueueEntry[]): Promise<void> {
  const ordered = [...entries].sort((a, b) => a.ts - b.ts);
  let sent = 0;
  for (const [index, entry] of ordered.entries()) {
    const outcome = await waitForOutcome(ctx, state, entry);
    if (outcome === "unavailable" || outcome === "timeout") {
      // Fail-closed: this entry and the rest stay queued for the next recovery.
      const left = ordered.slice(index);
      state.queue.requeue(left.map((item) => item.id));
      state.monitor.noteOutage(entry.serverId);
      await ctx
        .editMessageText(t("offline_queue.resend_interrupted", { sent, left: left.length }))
        .catch(() => undefined);
      return;
    }
    // accepted, failed (the user already got the error) or rejected by a check: never retried.
    state.queue.remove([entry.id]);
    if (outcome === "accepted") {
      sent += 1;
    }
  }
  forgetEmptyThreadAlert(state, ordered[0]!.chatId, ordered[0]!.threadId);
  await ctx.editMessageText(t("offline_queue.result_sent", { count: sent })).catch(() => undefined);
}

/** `oq:s:<askId>` / `oq:d:<askId>`. All checks and the claim run before the first await (D-10). */
export async function handleOfflineQueueCallback(ctx: Context): Promise<boolean> {
  const match = CALLBACK_PATTERN.exec(ctx.callbackQuery?.data ?? "");
  if (!match) {
    return false;
  }
  const state = runtime;
  const [, action, askId] = match;
  const entries = state?.queue.entriesForAsk(askId ?? "") ?? [];
  const first = entries[0];
  if (!state || !first) {
    await ctx.answerCallbackQuery({ text: t("offline_queue.already_handled") }).catch(() => undefined);
    return true;
  }
  const message = ctx.callbackQuery?.message as { message_thread_id?: number } | undefined;
  if (ctx.chat?.id !== first.chatId || message?.message_thread_id !== first.threadId) {
    logger.warn("[OfflineQueue] Callback from a foreign chat or thread refused", { chatId: ctx.chat?.id });
    await ctx.answerCallbackQuery({ text: t("offline_queue.wrong_chat") }).catch(() => undefined);
    return true;
  }
  const claimed = state.queue.claimAsk(askId!);
  if (!claimed) {
    await ctx.answerCallbackQuery({ text: t("offline_queue.already_handled") }).catch(() => undefined);
    return true;
  }

  await ctx.answerCallbackQuery().catch(() => undefined);
  if (action === "d") {
    state.queue.remove(claimed.map((entry) => entry.id));
    forgetEmptyThreadAlert(state, first.chatId, first.threadId);
    await ctx.editMessageText(t("offline_queue.result_discarded", { count: claimed.length })).catch(() => undefined);
    return true;
  }

  await ctx.editMessageReplyMarkup().catch(() => undefined);
  const run = replay(ctx, state, claimed).catch((error: unknown) => {
    logger.error("[OfflineQueue] Resend failed", error);
  });
  state.replays.add(run);
  void run.finally(() => state.replays.delete(run));
  return true;
}

export async function __waitForOfflineReplaysForTests(): Promise<void> {
  while (runtime && runtime.replays.size > 0) {
    await Promise.all([...runtime.replays]);
  }
}

export function __resetOfflineQueueForTests(): void {
  runtime?.monitor.stop();
  runtime = null;
}
