import type { Api } from "grammy";
import { config } from "../config.js";
import { getCliproxyClient } from "../bot/commands/quotas.js";
import {
  activatePromptResponseMode,
  getDefaultPromptResponseMode,
} from "../bot/handlers/prompt.js";
import {
  GLOBAL_SCOPE_KEY,
  SCOPE_CONTEXT,
  createScopeKeyFromParams,
  getThreadSendOptions,
} from "../bot/scope.js";
import { t } from "../i18n/index.js";
import { applySessionSelection } from "../opencode/session/selection.js";
import { createProjectInfoFromWorktree } from "../project/manager.js";
import { loadProviderQuotas } from "../quotas/provider-quotas.js";
import { parseWindow, readUsage } from "../quotas/usage.js";
import type { ProviderQuotasSection, UsageReport } from "../quotas/types.js";
import { DevopsCliClient } from "../devops/client.js";
import type { DevopsStatusResult } from "../devops/types.js";
import { getClientForServer } from "../server/client-scope.js";
import { loadServerRegistry } from "../server/registry.js";
import { setCurrentSession } from "../session/manager.js";
import { summaryAggregator } from "../summary/aggregator.js";
import {
  TOPIC_SESSION_STATUS,
  getOrchestratorSettings,
  setCurrentAgent,
  setCurrentModel,
  setCurrentProject,
  setOrchestratorPriority,
  setOrchestratorSettings,
} from "../settings/manager.js";
import { getStoredAgent, resolveProjectAgent } from "../agent/manager.js";
import { getStoredModel } from "../model/manager.js";
import { TOPIC_COLORS } from "../topic/colors.js";
import { registerTopicSessionBinding } from "../topic/manager.js";
import { keyboardManager } from "../keyboard/manager.js";
import { logger } from "../utils/logger.js";
import { safeBackgroundTask } from "../utils/safe-background-task.js";
import { buildDigest, type OrchestratorDigest } from "./digest.js";
import { buildOrchestratorKeyboard } from "./keyboard.js";
import { buildOrchestratorInstruction } from "./prompt.js";
import type { OrchestratorPriorityLevel, OrchestratorSettings } from "./types.js";
import { startAssistantRun, clearAssistantRun } from "../bot/assistant-run-dispatch.js";

export const ORCHESTRATOR_INSTRUCTION_KEY = "telegram-bot.orchestrator";
export const ORCHESTRATOR_DEFAULT_DIRECTORY = "/var/opt/multitreadsbot-ocv2";

const SESSION_CREATE_TIMEOUT_MS = 10_000;
const EVENT_SUBSCRIPTION_TIMEOUT_MS = 5_000;
const MAX_CARD_LENGTH = 3900;
const MISSING_MARKERS = ["message to edit not found", "message not found", "message_id_invalid"];
const MISSING_THREAD_MARKERS = ["thread not found", "topic_deleted", "topic_closed"];

export type OrchestratorTickReason = "timer" | "manual";

export interface OrchestratorDataSources {
  readUsage(): UsageReport;
  loadProviderQuotas(): Promise<ProviderQuotasSection | null>;
  loadDevopsStatus(): Promise<DevopsStatusResult | null>;
}

export interface OrchestratorDeps {
  ensureEventSubscription(serverId: string, directory: string): Promise<void>;
  sources?: OrchestratorDataSources;
  now?: () => number;
}

type OrchestratorApi = Pick<
  Api,
  "createForumTopic" | "sendMessage" | "editMessageText" | "pinChatMessage"
>;

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).toLowerCase();
}

function includesAny(text: string, markers: string[]): boolean {
  return markers.some((marker) => text.includes(marker));
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error(`${label} timed out after ${timeoutMs}ms`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function createDefaultSources(): OrchestratorDataSources {
  const devops = new DevopsCliClient({});
  return {
    readUsage: () => readUsage(config.quotas.opencodeDbPath, Date.now() - parseWindow("24h")),
    loadProviderQuotas: () => loadProviderQuotas(getCliproxyClient()),
    loadDevopsStatus: () => devops.status(),
  };
}

export class OrchestratorManager {
  private readonly sources: OrchestratorDataSources;
  private readonly now: () => number;
  private isRunning = false;
  private pendingTopic: Promise<number> | null = null;
  private pendingSession: Promise<{ sessionId: string; serverId: string } | null> | null = null;
  private lastDigest: OrchestratorDigest | null = null;

  constructor(
    private readonly api: OrchestratorApi,
    private readonly chatId: number,
    private readonly deps: OrchestratorDeps,
  ) {
    this.sources = deps.sources ?? createDefaultSources();
    this.now = deps.now ?? Date.now;
  }

  getLastDigest(): OrchestratorDigest | null {
    return this.lastDigest;
  }

  async ensureTopic(): Promise<number> {
    const stored = getOrchestratorSettings().threadId;
    if (stored !== undefined) {
      return stored;
    }
    this.pendingTopic ??= this.createTopic().finally(() => {
      this.pendingTopic = null;
    });
    return this.pendingTopic;
  }

  private async createTopic(): Promise<number> {
    const topic = await this.api.createForumTopic(this.chatId, t("orchestrator.topic_name"), {
      icon_color: TOPIC_COLORS.PURPLE,
    });
    await setOrchestratorSettings({
      chatId: this.chatId,
      threadId: topic.message_thread_id,
      pinnedMessageId: undefined,
      sessionId: undefined,
    });
    return topic.message_thread_id;
  }

  private async recoverTopic(): Promise<number> {
    await setOrchestratorSettings({
      threadId: undefined,
      pinnedMessageId: undefined,
      sessionId: undefined,
    });
    return this.createTopic();
  }

  async ensureSession(): Promise<{ sessionId: string; serverId: string } | null> {
    this.pendingSession ??= this.createSessionIfNeeded().finally(() => {
      this.pendingSession = null;
    });
    return this.pendingSession;
  }

  private async createSessionIfNeeded(): Promise<{ sessionId: string; serverId: string } | null> {
    try {
      const threadId = await this.ensureTopic();
      const settings = getOrchestratorSettings();
      if (settings.sessionId && settings.serverId) {
        return { sessionId: settings.sessionId, serverId: settings.serverId };
      }

      const serverId = settings.serverId ?? (await loadServerRegistry()).getDefaultServer().id;
      const directory =
        settings.directory || config.orchestrator.directory || ORCHESTRATOR_DEFAULT_DIRECTORY;
      const { client } = await getClientForServer(serverId);

      const session = await withTimeout(
        client.session.create({ location: { directory } }),
        SESSION_CREATE_TIMEOUT_MS,
        "orchestrator session create",
      );

      const scopeKey = createScopeKeyFromParams({
        chatId: this.chatId,
        threadId,
        context: SCOPE_CONTEXT.GROUP_TOPIC,
      });
      const project = { ...createProjectInfoFromWorktree(directory, serverId), serverId };
      const agent = await resolveProjectAgent(
        getStoredAgent(GLOBAL_SCOPE_KEY),
        GLOBAL_SCOPE_KEY,
      ).catch(() => getStoredAgent(GLOBAL_SCOPE_KEY));
      const model = getStoredModel(GLOBAL_SCOPE_KEY);

      setCurrentProject(project, scopeKey);
      setCurrentSession(
        { serverId, id: session.id, title: t("orchestrator.topic_name"), directory },
        scopeKey,
      );
      setCurrentAgent(agent, scopeKey);
      setCurrentModel(model, scopeKey);

      registerTopicSessionBinding({
        serverId,
        scopeKey,
        chatId: this.chatId,
        threadId,
        sessionId: session.id,
        projectId: project.id,
        projectWorktree: directory,
        topicName: t("orchestrator.topic_name"),
        status: TOPIC_SESSION_STATUS.ACTIVE,
      });

      await withTimeout(
        this.deps.ensureEventSubscription(serverId, directory),
        EVENT_SUBSCRIPTION_TIMEOUT_MS,
        "orchestrator event subscription",
      ).catch((error) => {
        logger.warn("[Orchestrator] Failed to ensure event subscription", error);
      });
      summaryAggregator.setSession({ serverId, sessionId: session.id });

      await applySessionSelection(client, session.id, {
        agent,
        providerID: model.providerID,
        modelID: model.modelID,
        variant: model.variant,
      }).catch((error) => {
        logger.warn("[Orchestrator] Failed to apply agent/model selection", error);
      });
      await client.session.instructions.entry.put({
        sessionID: session.id,
        key: ORCHESTRATOR_INSTRUCTION_KEY,
        value: buildOrchestratorInstruction(),
      });

      await setOrchestratorSettings({ sessionId: session.id, serverId, directory });
      keyboardManager.initialize(this.api as unknown as Api, this.chatId, scopeKey);
      await this.api.sendMessage(this.chatId, t("orchestrator.topic_ready"), {
        ...getThreadSendOptions(threadId),
        reply_markup: keyboardManager.getKeyboard(scopeKey),
      });
      logger.info(`[Orchestrator] Session ${session.id} bound to topic ${threadId}`);
      return { sessionId: session.id, serverId };
    } catch (error) {
      logger.error("[Orchestrator] Failed to ensure session", error);
      return null;
    }
  }

  private async collectDigest(): Promise<OrchestratorDigest | null> {
    const settings = getOrchestratorSettings();
    const safe = async <T>(label: string, run: () => Promise<T> | T): Promise<T | null> => {
      try {
        return await run();
      } catch (error) {
        logger.warn(`[Orchestrator] Data source failed: ${label}`, error);
        return null;
      }
    };

    const usage = await safe("usage", () => this.sources.readUsage());
    if (!usage) {
      return null;
    }
    const [providerQuotas, devops] = await Promise.all([
      safe("provider quotas", () => this.sources.loadProviderQuotas()),
      safe("devops status", () => this.sources.loadDevopsStatus()),
    ]);

    return buildDigest({
      usage,
      providerQuotas,
      devops,
      priorities: settings.priorities,
      nowMs: this.now(),
    });
  }

  private renderCard(digest: OrchestratorDigest, settings: OrchestratorSettings): string {
    const header = t("orchestrator.card.header", {
      mode: settings.mode,
      autonomy: settings.autonomy,
      interval: String(settings.checkIntervalMinutes),
      pressure: digest.pressure,
    });
    const body = escapeHtml(digest.text);
    const card = `<b>${escapeHtml(header)}</b>\n<pre>${body}</pre>`;
    return card.length > MAX_CARD_LENGTH ? `${card.slice(0, MAX_CARD_LENGTH - 20)}…</pre>` : card;
  }

  private async updateCard(digest: OrchestratorDigest): Promise<void> {
    const settings = getOrchestratorSettings();
    const text = this.renderCard(digest, settings);
    const keyboard = buildOrchestratorKeyboard();
    const options = { parse_mode: "HTML" as const, reply_markup: keyboard };

    if (settings.pinnedMessageId !== undefined) {
      try {
        await this.api.editMessageText(this.chatId, settings.pinnedMessageId, text, options);
        return;
      } catch (error) {
        const message = errorText(error);
        if (message.includes("message is not modified")) {
          return;
        }
        if (!includesAny(message, MISSING_MARKERS)) {
          logger.warn("[Orchestrator] Failed to edit pinned card", error);
          return;
        }
        await setOrchestratorSettings({ pinnedMessageId: undefined });
      }
    }

    await this.sendNewCard(text, options);
  }

  private async sendNewCard(
    text: string,
    options: { parse_mode: "HTML"; reply_markup: ReturnType<typeof buildOrchestratorKeyboard> },
  ): Promise<void> {
    let threadId = await this.ensureTopic();
    const send = (thread: number) =>
      this.api.sendMessage(this.chatId, text, { ...getThreadSendOptions(thread), ...options });

    let sent;
    try {
      sent = await send(threadId);
    } catch (error) {
      if (!includesAny(errorText(error), MISSING_THREAD_MARKERS)) {
        throw error;
      }
      threadId = await this.recoverTopic();
      sent = await send(threadId);
    }
    await this.api.pinChatMessage(this.chatId, sent.message_id).catch((error) => {
      logger.warn("[Orchestrator] Failed to pin dashboard card", error);
    });
    await setOrchestratorSettings({ pinnedMessageId: sent.message_id });
  }

  private async sendAlert(text: string): Promise<void> {
    const threadId = await this.ensureTopic();
    await this.api.sendMessage(this.chatId, text, getThreadSendOptions(threadId));
  }

  private async promptSession(digest: OrchestratorDigest): Promise<void> {
    const session = await this.ensureSession();
    if (!session) {
      return;
    }
    const settings = getOrchestratorSettings();
    const agent = await resolveProjectAgent(
      getStoredAgent(GLOBAL_SCOPE_KEY),
      GLOBAL_SCOPE_KEY,
    ).catch(() => getStoredAgent(GLOBAL_SCOPE_KEY));
    const model = getStoredModel(GLOBAL_SCOPE_KEY);
    const text = [
      `[DIGEST] mode=${settings.mode} autonomy=${settings.autonomy}`,
      digest.text,
      digest.recommendations.length > 0
        ? `Recommendations:\n${digest.recommendations.map((item) => `- ${item}`).join("\n")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");

    safeBackgroundTask({
      taskName: "orchestrator.digest.prompt",
      task: async () => {
        const { client } = await getClientForServer(session.serverId);
        activatePromptResponseMode(session.sessionId, getDefaultPromptResponseMode());
        const route = { serverId: session.serverId, sessionId: session.sessionId };
        startAssistantRun(route, { agent, model });
        try {
          return await client.session.prompt({ sessionID: session.sessionId, text });
        } catch (error) {
          clearAssistantRun(route, "orchestrator_prompt_dispatch_failed");
          throw error;
        }
      },
      onError: (error) => {
        logger.error("[Orchestrator] Failed to prompt orchestrator session", error);
      },
    });
  }

  async tick(reason: OrchestratorTickReason): Promise<void> {
    if (this.isRunning) {
      return;
    }
    this.isRunning = true;
    try {
      const digest = await this.collectDigest();
      if (!digest) {
        logger.warn("[Orchestrator] Usage source unavailable, skipping tick");
        return;
      }
      this.lastDigest = digest;
      const settings = getOrchestratorSettings();
      const changed = digest.signature !== settings.lastDigestSignature;

      await this.updateCard(digest);

      const shouldPrompt = reason === "manual" || (settings.mode === "auto" && changed);
      if (shouldPrompt) {
        await this.promptSession(digest);
      } else if (changed && digest.pressure === "critical") {
        await this.sendAlert(
          t("orchestrator.alert.critical", { alerts: digest.alerts.join("; ") }),
        );
      }

      if (changed) {
        await setOrchestratorSettings({ lastDigestSignature: digest.signature });
      }
    } catch (error) {
      logger.error(`[Orchestrator] Tick failed (${reason})`, error);
    } finally {
      this.isRunning = false;
    }
  }

  async handleOperatorPriority(
    project: string,
    level: OrchestratorPriorityLevel | null,
  ): Promise<void> {
    await setOrchestratorPriority(project, level);
  }
}
