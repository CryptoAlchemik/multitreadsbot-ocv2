import type { DevopsCliClient } from "./client.js";
import type { DevopsTopicManager } from "./topic-manager.js";
import type { DevopsSettings, WatchdogCheckResult } from "./types.js";
import { renderWatchdogFinding } from "./formatter.js";
import { logger } from "../utils/logger.js";
import { t } from "../i18n/index.js";
import {
  buildTriageModelKeyboard,
  buildQuotaTriageAlert,
  newTriageNonce,
  quotaTriageActionSignature,
  TriageActionStore,
  TRIAGE_ACTOR_ENV,
} from "./triage-actions.js";
import { buildPtyAlert, buildPtyKeyboard, ptyActionSignature, PTY_ACTION_TITLE } from "./pty-actions.js";
import { getDevopsSettings, findTopicSessionBindingBySessionId } from "../settings/manager.js";

function eventsSignature(result: WatchdogCheckResult): string {
  return result.events
    .map((event) => `${event.action}:${event.kind}:${event.pid}:${event.reasons.join(",")}`)
    .sort()
    .join("|");
}

export class DevopsScheduler {
  private timer: NodeJS.Timeout | null = null;
  private isRunningCheck = false;
  private lastAlertSignature = "";
  private readonly issuedTriageActions = new Set<string>();
  readonly triageStore: TriageActionStore;

  constructor(
    private readonly client: DevopsCliClient,
    private readonly topicManager: DevopsTopicManager,
    private readonly settings: Partial<DevopsSettings> = {},
  ) {
    this.triageStore = new TriageActionStore();
  }

  start(): void {
    if (this.timer) {
      return;
    }
    const configuredMinutes = this.settings.checkIntervalMinutes;
    const intervalMinutes =
      configuredMinutes !== undefined && Number.isFinite(configuredMinutes) && configuredMinutes >= 1
        ? configuredMinutes
        : 10;
    const intervalMs = intervalMinutes * 60 * 1000;

    this.timer = setInterval(() => {
      void this.triggerCheckNow().catch((err: unknown) => {
        logger.error("[DevopsScheduler] Periodic check failed:", err);
      });
    }, intervalMs);
    logger.info(`[DevopsScheduler] Started watchdog timer every ${intervalMinutes}m`);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      logger.info("[DevopsScheduler] Stopped watchdog timer");
    }
    this.triageStore.close();
  }

  async triggerCheckNow(): Promise<WatchdogCheckResult | undefined> {
    if (this.isRunningCheck) {
      return undefined;
    }
    this.isRunningCheck = true;

    try {
      const checkResult = await this.client.watchdogCheck();
      await this.createQuotaTriageActions(checkResult);
      await this.createPtyTriageActions();
      const status = await this.client.status();
      await this.topicManager.updatePinnedDashboard(status, checkResult);

      // Alert only when the set of findings changes, so persistent findings do not spam the topic.
      const signature = eventsSignature(checkResult);
      if (signature !== this.lastAlertSignature) {
        if (checkResult.events.length > 0) {
          const details = checkResult.events.map(renderWatchdogFinding).join("\n");
          await this.topicManager.sendAlert(t("devops.alert.findings_changed", { details }));
        } else if (this.lastAlertSignature) {
          await this.topicManager.sendAlert(t("devops.alert.recovered"));
        }
        this.lastAlertSignature = signature;
      }

      return checkResult;
    } finally {
      this.isRunningCheck = false;
    }
  }

  private async createPtyTriageActions(): Promise<void> {
    if (!this.client.triagePtyCandidates) return;
    let candidates: Awaited<ReturnType<DevopsCliClient["triagePtyCandidates"]>>;
    try {
      candidates = await this.client.triagePtyCandidates();
    } catch (error) {
      logger.warn("[DevopsScheduler] Failed loading PTY candidates", error);
      return;
    }
    const settings = getDevopsSettings();
    const targetChatId = settings.chatId;
    const targetThreadId = settings.threadId;
    const allowedActorId = process.env[TRIAGE_ACTOR_ENV];
    const actorId = allowedActorId && /^\d+$/.test(allowedActorId) ? Number(allowedActorId) : null;
    if (targetChatId === undefined || targetThreadId === undefined || actorId === null) return;
    const now = Date.now();
    const live = this.triageStore.listPending().filter((action) => action.expiresAt > now);
    for (const expired of this.triageStore.listPending().filter((action) => action.expiresAt <= now)) {
      this.triageStore.setState(expired.nonce, "failed");
    }
    const pending = new Set(live.map((action) => action.sessionId));
    for (const candidate of candidates) {
      const signature = ptyActionSignature(candidate.sessionId, candidate.ptyId);
      if (this.issuedTriageActions.has(signature)) continue;
      const binding = findTopicSessionBindingBySessionId(candidate.sessionId);
      if (!binding || binding.status !== "active" || binding.serverId === undefined ||
          binding.chatId !== targetChatId || binding.threadId !== targetThreadId || pending.has(candidate.sessionId)) continue;
      const nonce = newTriageNonce();
      this.triageStore.issue({ nonce, chatId: targetChatId, threadId: binding.threadId,
        sessionId: candidate.sessionId, modelIndex: -1, expiresAt: Date.now() + 15 * 60 * 1000,
        title: PTY_ACTION_TITLE, analysis: candidate.ptyId, serverId: binding.serverId, scopeKey: binding.scopeKey });
      try {
        this.issuedTriageActions.add(signature);
        await this.topicManager.sendAlert(buildPtyAlert(candidate), buildPtyKeyboard(nonce), async (message) => {
          this.triageStore.bindDeliveryAction(nonce, actorId, message.messageId, -1);
        });
      } catch (error) {
        logger.warn("[DevopsScheduler] PTY alert delivery failed", error);
        this.triageStore.setState(nonce, "failed");
        this.issuedTriageActions.delete(signature);
      }
    }
  }

  private async createQuotaTriageActions(_result: WatchdogCheckResult): Promise<void> {
    if (!this.client.triageCandidates) return;
    let detections: Awaited<ReturnType<NonNullable<DevopsCliClient["triageCandidates"]>>>;
    try {
      detections = await this.client.triageCandidates();
    } catch (error) {
      logger.warn("[DevopsScheduler] Failed loading quota candidates", error);
      return;
    }
    const settings = getDevopsSettings();
    const targetChatId = settings.chatId;
    const targetThreadId = settings.threadId;
    if (targetChatId === undefined || targetThreadId === undefined) return;
    const now = Date.now();
    const pending = new Set(this.triageStore.listPending()
      .filter((action) => action.expiresAt > now)
      .map((action) => action.sessionId));
    for (const expired of this.triageStore.listPending().filter((action) => action.expiresAt <= now)) {
      this.triageStore.setState(expired.nonce, "failed");
    }
    const allowedActorId = process.env[TRIAGE_ACTOR_ENV];
    const actorId = allowedActorId && /^\d+$/.test(allowedActorId) ? Number(allowedActorId) : null;
    if (actorId === null) return;
    for (const candidate of detections) {
      const signature = quotaTriageActionSignature(candidate.sessionId, candidate.sinceMs);
      if (this.issuedTriageActions.has(signature)) continue;
      const binding = findTopicSessionBindingBySessionId(candidate.sessionId);
      if (!binding || binding.status !== "active" || binding.serverId === undefined ||
          binding.chatId !== targetChatId || binding.threadId !== targetThreadId || pending.has(candidate.sessionId)) continue;
      const nonce = newTriageNonce();
      const expiry = Date.now() + 15 * 60 * 1000;
      let analysis = "Structured provider quota/rate-limit failure detected; human review required.";
      if (this.client.triageAnalyze) {
        try {
          analysis = await this.client.triageAnalyze(candidate.sessionId, "cliproxy/gpt-6-luna", candidate.model ?? "unknown");
        } catch (error) {
          logger.warn("[DevopsScheduler] Triage analysis failed; manual review required", error);
          analysis = "Triage analysis failed; manual review required.";
        }
      }
      this.triageStore.issue({ nonce, chatId: targetChatId, threadId: binding.threadId,
        sessionId: candidate.sessionId, modelIndex: -1, expiresAt: expiry, title: "Quota exhausted",
        analysis, serverId: binding.serverId, scopeKey: binding.scopeKey });
      const detail = buildQuotaTriageAlert(candidate, analysis);
      try {
        this.issuedTriageActions.add(signature);
        await this.topicManager.sendAlert(detail, buildTriageModelKeyboard(nonce), async (message) => {
          this.triageStore.bindDeliveryAction(nonce, actorId, message.messageId, -1);
        });
      } catch (error) {
        logger.warn("[DevopsScheduler] Quota alert delivery failed", error);
        this.triageStore.setState(nonce, "failed");
        this.issuedTriageActions.delete(signature);
        continue;
      }
    }
  }
}
