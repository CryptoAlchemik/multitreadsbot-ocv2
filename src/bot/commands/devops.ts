import type { Context } from "grammy";
import type { DevopsTopicManager } from "../../devops/topic-manager.js";
import type { DevopsCliClient } from "../../devops/client.js";
import type { DevopsScheduler } from "../../devops/scheduler.js";
import type { GithubSyncResult, WatchdogCheckResult } from "../../devops/types.js";
import {
  buildDevopsKeyboard,
  buildDevopsSyncConfirmKeyboard,
  DEVOPS_CALLBACKS,
} from "../../devops/keyboard.js";
import { esc, renderWatchdogFinding } from "../../devops/formatter.js";
import { logger } from "../../utils/logger.js";
import { t } from "../../i18n/index.js";
import { getDevopsSettings, findTopicSessionBindingByServerAndSessionId } from "../../settings/manager.js";
import { getClientForServer } from "../../server/client-scope.js";
import { applySessionSelection } from "../../opencode/session/selection.js";
import {
  handleTriageCallbackAction,
  parseTriageCallback,
  quotaContinuationText,
  TRIAGE_ACTOR_ENV,
  TriageActionStore,
  isTriageActorAllowed,
  isTriageCallbackScopeAllowed,
  isTriageCallbackDataWellFormed,
  triageCallbackNonce,
} from "../../devops/triage-actions.js";
import {
  handlePtyCallbackAction,
  parsePtyCallback,
  PTY_CALLBACK_PREFIX,
  ptyWakeText,
} from "../../devops/pty-actions.js";
import {
  MODEL_RESEARCH_CALLBACK_PREFIX,
  buildModelResearchPrompt,
  formatResearchReportHtml,
  parseModelResearchCallback,
  selectResearchModel,
  splitTextIntoChunks,
} from "../../devops/model-research-actions.js";
import { getClientForScope } from "../../server/client-scope.js";
import { listModels } from "../../opencode/models.js";
import { runOneShotPrompt } from "../../opencode/one-shot.js";

const MAX_LISTED_LINES = 10;
const MAX_REPLY_LENGTH = 4000;

export interface DevopsHandlerDeps {
  client: DevopsCliClient;
  topicManager: DevopsTopicManager;
  scheduler: DevopsScheduler;
  triageStore?: TriageActionStore;
}

function errorText(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return esc(message.split("\n").slice(-3).join(" ").slice(0, 300));
}

async function replyHtml(ctx: Context, text: string): Promise<void> {
  const safe =
    text.length > MAX_REPLY_LENGTH
      ? esc(text.slice(0, MAX_REPLY_LENGTH / 2)) + "\n" + t("devops.truncated")
      : text;
  await ctx.reply(safe, { parse_mode: "HTML" });
}

function listLines(items: string[]): string {
  const shown = items.slice(0, MAX_LISTED_LINES).map((item) => `• ${esc(item)}`);
  if (items.length > MAX_LISTED_LINES) {
    shown.push(t("devops.more", { count: items.length - MAX_LISTED_LINES }));
  }
  return shown.join("\n");
}

export async function handleDevopsCommand(
  ctx: Context,
  topicManager: DevopsTopicManager,
): Promise<void> {
  try {
    const threadId = await topicManager.ensureTopicExists();
    const keyboard = buildDevopsKeyboard();
    await ctx.reply(t("devops.command.topic_active", { threadId }), {
      parse_mode: "HTML",
      reply_markup: keyboard,
    });
  } catch (err) {
    logger.error("[DevopsCommand] Failed to open topic:", err);
    await ctx.reply(t("devops.command.topic_failed"));
  }
}

export async function handleDevopsGuideCommand(ctx: Context): Promise<void> {
  await ctx.reply(t("devops.guide"), { parse_mode: "HTML", reply_markup: buildDevopsKeyboard() });
}

function renderCheckResult(result: WatchdogCheckResult): string {
  if (result.healthy) {
    return t("devops.check.healthy_details", { checked: result.checked, targets: result.targets });
  }
  const findings = result.events.slice(0, MAX_LISTED_LINES).map(renderWatchdogFinding).join("\n");
  return t("devops.check.findings_details", { count: result.events.length, findings });
}

export async function handleDevopsCheckCommand(
  ctx: Context,
  scheduler: DevopsScheduler,
): Promise<void> {
  await ctx.reply(t("devops.check.running"));
  try {
    const result = await scheduler.triggerCheckNow();
    if (!result) {
      await ctx.reply(t("devops.check.in_progress"));
      return;
    }
    await replyHtml(ctx, renderCheckResult(result));
  } catch (err) {
    logger.error("[DevopsCheckCommand] Error running check:", err);
    await replyHtml(ctx, t("devops.check.failed", { error: errorText(err) }));
  }
}

export async function handleDevopsStatusCommand(
  ctx: Context,
  client: DevopsCliClient,
  topicManager: DevopsTopicManager,
): Promise<void> {
  try {
    const status = await client.status();
    await topicManager.updatePinnedDashboard(status);
    const hints: string[] = [];
    if (status.systemdUnits && !/^(\d+)\/\1$/.test(status.systemdUnits)) {
      hints.push(t("devops.status.hint_units"));
    }
    if (status.projects === 0) {
      hints.push(t("devops.status.hint_discover"));
    } else if (status.tasks === 0) {
      hints.push(t("devops.status.hint_tasks"));
    } else if (status.lastSync === "never") {
      hints.push(t("devops.status.hint_sync"));
    }
    await replyHtml(
      ctx,
      t("devops.status.summary", {
        projects: status.projects,
        tasks: status.tasks,
        active: status.activeTasks ?? "—",
        blocked: status.blocked,
        tracked: status.trackedIssues ?? "—",
        lastSync: esc(status.lastSync ?? "—"),
        units: esc(status.systemdUnits ?? "—"),
        boards: esc(status.boardsUrl ?? "—"),
        next: hints.length > 0 ? hints.join("\n") : t("devops.status.hint_ok"),
      }),
    );
  } catch (err) {
    logger.error("[DevopsStatusCommand] Error reading status:", err);
    await replyHtml(ctx, t("devops.status.failed", { error: errorText(err) }));
  }
}

export async function handleDevopsDiscoverCommand(
  ctx: Context,
  client: DevopsCliClient,
): Promise<void> {
  await ctx.reply(t("devops.discover.running"));
  try {
    const result = await client.discover();
    await replyHtml(
      ctx,
      t("devops.discover.done", {
        projects: result.projects,
        withRepo: result.withRepo,
        withoutRepo: result.withoutRepo,
      }),
    );
  } catch (err) {
    logger.error("[DevopsDiscoverCommand] Error discovering projects:", err);
    await replyHtml(ctx, t("devops.discover.failed", { error: errorText(err) }));
  }
}

export async function handleDevopsTasksCommand(
  ctx: Context,
  client: DevopsCliClient,
): Promise<void> {
  await ctx.reply(t("devops.tasks.running"));
  try {
    const result = await client.extractTasks();
    const byStatus =
      Object.entries(result.byStatus)
        .map(([status, count]) => `${status}=${count}`)
        .join(", ") || "—";
    await replyHtml(
      ctx,
      t("devops.tasks.done", {
        count: result.extractedTasks,
        byStatus: esc(byStatus),
        withoutRepo: result.withoutRepo,
      }),
    );
  } catch (err) {
    logger.error("[DevopsTasksCommand] Error extracting tasks:", err);
    await replyHtml(ctx, t("devops.tasks.failed", { error: errorText(err) }));
  }
}

function renderSyncResult(result: GithubSyncResult, extracted?: number): string {
  const parts = [
    t(result.dryRun ? "devops.sync.preview_title" : "devops.sync.live_title"),
    extracted !== undefined ? t("devops.sync.extracted", { extracted }) : "",
    t("devops.sync.counts", {
      created: result.created,
      updated: result.updated,
      unchanged: result.unchanged,
      skipped: result.skipped,
      errors: result.errors,
    }),
  ];
  if (result.changes.length > 0) {
    parts.push(listLines(result.changes));
  }
  if (result.boards) {
    parts.push(t("devops.sync.boards", { boards: esc(result.boards) }));
  }
  if (result.issuesDisabled.length > 0) {
    parts.push(t("devops.sync.issues_disabled", { repos: esc(result.issuesDisabled.join(", ")) }));
  }
  if (result.errorLines.length > 0) {
    parts.push(t("devops.sync.error_lines"), listLines(result.errorLines));
  }
  if (result.dryRun) {
    parts.push(
      result.created + result.updated > 0
        ? t("devops.sync.next_confirm")
        : t("devops.sync.next_nothing"),
    );
  } else {
    parts.push(t("devops.sync.next_live"));
  }
  return parts.filter(Boolean).join("\n");
}

export async function handleDevopsSyncCommand(ctx: Context, client: DevopsCliClient): Promise<void> {
  await ctx.reply(t("devops.sync.running"));
  try {
    // extract-tasks refreshes state/tasks.json, which the systemd sync timer also reads.
    const extracted = await client.extractTasks();
    const result = await client.syncGithubPreview();
    const msg = renderSyncResult(result, extracted.extractedTasks);
    const hasChanges = result.created + result.updated > 0;
    await ctx.reply(msg, {
      parse_mode: "HTML",
      ...(hasChanges ? { reply_markup: buildDevopsSyncConfirmKeyboard() } : {}),
    });
  } catch (err) {
    logger.error("[DevopsSyncCommand] Error previewing sync:", err);
    await replyHtml(ctx, t("devops.sync.failed", { error: errorText(err) }));
  }
}

export async function handleDevopsSyncLive(
  ctx: Context,
  client: DevopsCliClient,
  topicManager: DevopsTopicManager,
): Promise<void> {
  await ctx.reply(t("devops.sync.live_running"));
  try {
    const result = await client.syncGithubLive();
    const msg = renderSyncResult(result);
    await replyHtml(ctx, msg);
    if (result.created + result.updated + result.errors > 0) {
      await topicManager.sendAlert(`🔄 ${msg}`);
    }
  } catch (err) {
    logger.error("[DevopsSyncLive] Error syncing tasks to GitHub:", err);
    await replyHtml(ctx, t("devops.sync.failed", { error: errorText(err) }));
  }
}

export async function handleDevopsReportCommand(
  ctx: Context,
  client: DevopsCliClient,
): Promise<void> {
  await ctx.reply(t("devops.report.running"));
  try {
    const reportText = await client.generateReport();
    let text = reportText;
    if (text.length > MAX_REPLY_LENGTH) {
      text = text.slice(0, 3950) + "\n\n" + t("devops.truncated");
    }
    await ctx.reply(text);
    await ctx.reply(t("devops.report.next"), { parse_mode: "HTML" });
  } catch (err) {
    logger.error("[DevopsReportCommand] Error generating report:", err);
    await replyHtml(ctx, t("devops.report.failed", { error: errorText(err) }));
  }
}

export async function handleDevopsCallback(ctx: Context, deps: DevopsHandlerDeps): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data || !data.startsWith("devops:")) {
    return false;
  }

  if (data.startsWith("devops:triage:")) {
    return handleQuotaTriageCallback(ctx, data, deps);
  }

  if (data.startsWith(PTY_CALLBACK_PREFIX)) {
    return handlePtyWakeCallback(ctx, data, deps);
  }

  if (data.startsWith(MODEL_RESEARCH_CALLBACK_PREFIX)) {
    return handleModelResearchCallback(ctx, data, deps);
  }

  try {
    await ctx.answerCallbackQuery();
  } catch (err) {
    logger.debug("[DevopsCallback] answerCallbackQuery failed:", err);
  }

  switch (data) {
    case DEVOPS_CALLBACKS.CHECK:
      await handleDevopsCheckCommand(ctx, deps.scheduler);
      return true;
    case DEVOPS_CALLBACKS.STATUS:
      await handleDevopsStatusCommand(ctx, deps.client, deps.topicManager);
      return true;
    case DEVOPS_CALLBACKS.DISCOVER:
      await handleDevopsDiscoverCommand(ctx, deps.client);
      return true;
    case DEVOPS_CALLBACKS.TASKS:
      await handleDevopsTasksCommand(ctx, deps.client);
      return true;
    case DEVOPS_CALLBACKS.SYNC:
      await handleDevopsSyncCommand(ctx, deps.client);
      return true;
    case DEVOPS_CALLBACKS.SYNC_LIVE:
      try {
        await ctx.editMessageReplyMarkup({ reply_markup: undefined });
      } catch (err) {
        logger.debug("[DevopsCallback] Failed to remove sync confirm button:", err);
      }
      await handleDevopsSyncLive(ctx, deps.client, deps.topicManager);
      return true;
    case DEVOPS_CALLBACKS.REPORT:
      await handleDevopsReportCommand(ctx, deps.client);
      return true;
    case DEVOPS_CALLBACKS.GUIDE:
      await handleDevopsGuideCommand(ctx);
      return true;
    case DEVOPS_CALLBACKS.REFRESH:
      try {
        const status = await deps.client.status();
        await deps.topicManager.updatePinnedDashboard(status);
        await ctx.reply(t("devops.refresh.done"));
      } catch (err) {
        logger.error("[DevopsCallback] Error refreshing dashboard:", err);
        await ctx.reply(t("devops.refresh.failed"));
      }
      return true;
    default:
      return false;
  }
}

async function handleQuotaTriageCallback(
  ctx: Context,
  data: string,
  deps: DevopsHandlerDeps,
): Promise<boolean> {
  const callbackNonce = triageCallbackNonce(data);
  if (!callbackNonce) return true;
  const from = ctx.from?.id;
  const chatId = ctx.chat?.id;
  const threadId = ctx.callbackQuery?.message?.message_thread_id;
  const messageId = ctx.callbackQuery?.message?.message_id;
  const expected = getDevopsSettings();
  const configuredActor = process.env[TRIAGE_ACTOR_ENV];
  const authorized = from !== undefined && isTriageActorAllowed(configuredActor, from);
  if (!isTriageCallbackScopeAllowed({ authorized, chatId, threadId, messageId,
    expectedChatId: expected.chatId, expectedThreadId: expected.threadId, chatType: ctx.chat?.type })) {
    await ctx.answerCallbackQuery({ text: "This model-selection action is not authorized or is out of scope." });
    return true;
  }
  if (from === undefined || chatId === undefined || threadId === undefined || messageId === undefined) return true;
  if (!isTriageCallbackDataWellFormed(data)) return true;
  const callback = parseTriageCallback(data);
  if (!callback) {
    const pending = deps.triageStore ?? deps.scheduler.triageStore;
    const action = pending.getPending(callbackNonce);
    if (action) pending.setState(callbackNonce, "failed");
    await ctx.answerCallbackQuery({ text: "This model selection is not in the approved allowlist." });
    return true;
  }
  const store = deps.triageStore ?? deps.scheduler.triageStore;
  let outcome: "unmatched" | "rejected" | "applied" | "partial";
  try {
    outcome = await handleTriageCallbackAction({
    data,
      scope: { actorId: from, chatId, threadId, messageId, now: Date.now() },
    store,
    isBindingCurrent: (action) => {
      const binding = findTopicSessionBindingByServerAndSessionId(action.serverId, action.sessionId);
      return binding?.scopeKey === action.scopeKey && binding.chatId === chatId &&
        binding.threadId === threadId && binding.status === "active";
    },
    switchModel: async (action, model) => {
      const currentBinding = findTopicSessionBindingByServerAndSessionId(action.serverId, action.sessionId);
      if (!currentBinding || currentBinding.scopeKey !== action.scopeKey || currentBinding.chatId !== chatId ||
          currentBinding.threadId !== threadId || currentBinding.status !== "active") {
        throw new Error("The target session is no longer bound to this topic");
      }
      const { client } = await getClientForServer(action.serverId);
      await applySessionSelection(client, action.sessionId, { providerID: model.providerId, modelID: model.modelId });
    },
    continueSession: async (action, model) => {
      const binding = findTopicSessionBindingByServerAndSessionId(action.serverId, action.sessionId);
      if (!binding || binding.scopeKey !== action.scopeKey || binding.chatId !== chatId ||
          binding.threadId !== threadId || binding.status !== "active") {
        throw new Error("The target session is no longer bound to this topic");
      }
      const { client } = await getClientForServer(action.serverId);
      await client.session.prompt({ sessionID: action.sessionId, text: quotaContinuationText(model.modelId) });
    },
    });
  } catch (error) {
    logger.error("[DevopsTriage] Failed applying selected model", error);
    await ctx.answerCallbackQuery({ text: "Model switch failed; no continuation was queued." });
    return true;
  }
  const message = outcome === "applied"
    ? "Selected model applied; continuation queued."
    : outcome === "rejected"
      ? "This action expired, was already used, or does not match this message."
      : "The action could not be applied.";
  await ctx.answerCallbackQuery({ text: message });
  if (outcome === "partial") await ctx.reply("Model selection may be partially applied; inspect the session before retrying.");
  return true;
}

async function handlePtyWakeCallback(
  ctx: Context,
  data: string,
  deps: DevopsHandlerDeps,
): Promise<boolean> {
  const nonce = parsePtyCallback(data);
  if (!nonce) return true;
  const from = ctx.from?.id;
  const chatId = ctx.chat?.id;
  const threadId = ctx.callbackQuery?.message?.message_thread_id;
  const messageId = ctx.callbackQuery?.message?.message_id;
  const expected = getDevopsSettings();
  const authorized = from !== undefined && isTriageActorAllowed(process.env[TRIAGE_ACTOR_ENV], from);
  if (!isTriageCallbackScopeAllowed({ authorized, chatId, threadId, messageId,
    expectedChatId: expected.chatId, expectedThreadId: expected.threadId, chatType: ctx.chat?.type })) {
    await ctx.answerCallbackQuery({ text: "This wake action is not authorized or is out of scope." });
    return true;
  }
  if (from === undefined || chatId === undefined || threadId === undefined || messageId === undefined) return true;
  const store = deps.triageStore ?? deps.scheduler.triageStore;
  const isBound = (serverId: string, sessionId: string, scopeKey: string): boolean => {
    const binding = findTopicSessionBindingByServerAndSessionId(serverId, sessionId);
    return binding?.scopeKey === scopeKey && binding.chatId === chatId &&
      binding.threadId === threadId && binding.status === "active";
  };
  let outcome: "rejected" | "applied" | "failed";
  try {
    outcome = await handlePtyCallbackAction({
      nonce,
      scope: { actorId: from, chatId, threadId, messageId, now: Date.now() },
      store,
      isBindingCurrent: (action) => isBound(action.serverId, action.sessionId, action.scopeKey),
      wake: async (action) => {
        if (!isBound(action.serverId, action.sessionId, action.scopeKey)) {
          throw new Error("The target session is no longer bound to this topic");
        }
        const { client } = await getClientForServer(action.serverId);
        await client.session.prompt({ sessionID: action.sessionId, text: ptyWakeText(action.analysis) });
      },
    });
  } catch (error) {
    logger.error("[DevopsTriage] PTY wake handling failed", error);
    outcome = "failed";
  }
  const message = outcome === "applied"
    ? "Wake prompt queued."
    : outcome === "rejected"
      ? "This action expired, was already used, or does not match this message."
      : "The wake prompt could not be queued.";
  await ctx.answerCallbackQuery({ text: message });
  return true;
}

async function handleModelResearchCallback(
  ctx: Context,
  data: string,
  deps: DevopsHandlerDeps,
): Promise<boolean> {
  const nonce = parseModelResearchCallback(data);
  if (!nonce) return true;

  const from = ctx.from?.id;
  const chatId = ctx.chat?.id;
  const threadId = ctx.callbackQuery?.message?.message_thread_id;
  const messageId = ctx.callbackQuery?.message?.message_id;
  const expected = getDevopsSettings();

  const configuredActor = process.env[TRIAGE_ACTOR_ENV];
  const authorized = from !== undefined && (isTriageActorAllowed(configuredActor, from) || !configuredActor);

  if (
    !authorized ||
    chatId === undefined ||
    threadId === undefined ||
    messageId === undefined ||
    chatId !== expected.chatId ||
    threadId !== expected.threadId ||
    ctx.chat?.type !== "supergroup"
  ) {
    await ctx.answerCallbackQuery({ text: "Действие недоступно или вне области DevOps-топика.", show_alert: true });
    return true;
  }

  const store = deps.scheduler.modelResearchStore;
  const claimed = store.claim(nonce, { actorId: from, chatId, threadId, messageId, now: Date.now() });
  if (!claimed) {
    await ctx.answerCallbackQuery({ text: "Запрос устарел (TTL истёк) или уже выполняется.", show_alert: true });
    return true;
  }

  try {
    await ctx.answerCallbackQuery({ text: "🔍 Запускаю исследование лимитов моделей..." });
    await ctx.editMessageReplyMarkup({ reply_markup: undefined });
  } catch (err) {
    logger.debug("[DevopsCallback] Failed to acknowledge research callback or edit markup:", err);
  }

  const modelBullets = claimed.models.map((m) => `• <code>${m}</code>`).join("\n");
  await deps.topicManager.sendAlert(
    `🔍 <b>Запущено исследование лимитов для моделей:</b>\n${modelBullets}\n\n<i>Отчёт появится здесь по готовности...</i>`,
  );

  void (async () => {
    try {
      const scopeKey = `${claimed.chatId}:${claimed.threadId}`;
      const { client } = await getClientForScope(scopeKey);
      const available = await listModels(client).catch(() => []);
      const researchModel = selectResearchModel(available);
      const prompt = buildModelResearchPrompt(claimed.models);

      const rawReport = await runOneShotPrompt({
        scopeKey,
        directory: "/var/opt/opencode-devops",
        title: "CliProxy Model Limits Research",
        selection: { agent: "build", providerID: researchModel.providerID, modelID: researchModel.modelID },
        prompt,
      });

      store.setState(claimed.nonce, "completed");

      const header = "📊 <b>Результаты исследования лимитов моделей:</b>\n\n";
      const formatted = header + formatResearchReportHtml(rawReport);

      if (formatted.length <= 3900) {
        await deps.topicManager.sendAlert(formatted);
      } else {
        const chunks = splitTextIntoChunks(formatted, 3900);
        for (const chunk of chunks) {
          await deps.topicManager.sendAlert(chunk);
        }
      }
    } catch (err) {
      logger.error("[DevopsModelResearch] Failed to execute research prompt:", err);
      store.setState(claimed.nonce, "failed");
      const errText = err instanceof Error ? err.message : String(err);
      await deps.topicManager.sendAlert(
        `❌ <b>Ошибка при исследовании лимитов моделей:</b>\n<code>${esc(errText.slice(0, 500))}</code>`,
      );
    }
  })();

  return true;
}
